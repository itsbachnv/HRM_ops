package chat

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/push"
	"hrm-ops/internal/rbac"
)

// Gọi thoại, gọi video hai người. Tiếng và hình đi thẳng giữa hai máy (WebRTC, mã hóa), máy chủ chỉ chuyển lời bắt tay
// và ghi lại kết quả thành một dòng trong cuộc trò chuyện. Cuộc gọi đang diễn ra nằm trong bộ nhớ, cùng giới hạn một tiến trình như Hub.
const (
	ringFor    = 45 * time.Second
	goneAfter  = 60 * time.Second // máy trong cuộc gọi báo còn sống mỗi 15 giây
	maxSignals = 400
	maxSignal  = 64 << 10
)

type signal struct {
	Seq  int64           `json:"seq"`
	Data json.RawMessage `json:"data"`
}

// side: 0 = người gọi, 1 = người nghe.
type side struct {
	id         int64
	name, dept string
	dev        string // máy đang dùng để gọi (mỗi lần mở app một mã)
	seen       time.Time
	in         []signal // lời bắt tay gửi tới phía này, giữ lại để máy mất kết nối lấy bù
	seq        int64
}

type call struct {
	id, room int64
	video    bool
	live     bool
	start    time.Time // lúc nhấc máy
	s        [2]side
	timer    *time.Timer
}

func (c *call) side(uid int64) int {
	if c.s[0].id == uid {
		return 0
	}
	return 1
}

type calls struct {
	mu   sync.Mutex
	last int64
	byID map[int64]*call
	user map[int64]*call
}

type peer struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Dept string `json:"dept"`
}

// CallView là cuộc gọi nhìn từ một phía.
type CallView struct {
	ID     int64  `json:"id"`
	Room   int64  `json:"room"`
	Video  bool   `json:"video"`
	State  string `json:"state"` // ring, live, end
	Mine   bool   `json:"mine"`  // mình là người gọi
	Dev    string `json:"dev"`   // máy của mình đang giữ cuộc gọi
	Peer   peer   `json:"peer"`
	Result string `json:"result,omitempty"`
}

func (c *call) view(i int, state, result string) *CallView {
	o := c.s[1-i]
	return &CallView{ID: c.id, Room: c.room, Video: c.video, State: state, Mine: i == 0, Dev: c.s[i].dev, Peer: peer{o.id, o.name, o.dept}, Result: result}
}

func (c *call) state() string {
	if c.live {
		return "live"
	}
	return "ring"
}

func (s *Service) tell(c *call, state, result string) {
	for i := range c.s {
		s.Hub.Send([]int64{c.s[i].id}, Event{T: "call", Call: c.view(i, state, result)})
	}
}

func (s *Service) callsOn(ctx context.Context) bool {
	return platform.Param(ctx, s.DB, "CHAT_CALL", "1") == "1"
}

func okDev(d string) bool { return len(d) >= 8 && len(d) <= 40 }

// callStart: POST /chat/calls
func (s *Service) callStart(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	var in struct {
		Room  int64  `json:"room_id"`
		Video bool   `json:"video"`
		Dev   string `json:"dev"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if !okDev(in.Dev) {
		return platform.BadRequest("Thiếu mã máy")
	}
	ctx := r.Context()
	if !s.callsOn(ctx) {
		return platform.Forbidden("Quản trị đang tắt chức năng gọi")
	}
	a, err := getAccess(ctx, s.DB, in.Room, p.UserID, false)
	if err != nil {
		return err
	}
	if a.Kind != "DM" {
		return platform.BadRequest("Hiện chỉ gọi được trong tin nhắn riêng hai người")
	}
	if !a.canSend(p) {
		return platform.Forbidden("Người này không còn dùng ứng dụng")
	}
	c := &call{room: in.Room, video: in.Video}
	c.s[0] = side{id: p.UserID, name: displayName(p), dev: in.Dev, seen: time.Now()}
	var can bool
	if err := s.DB.QueryRow(ctx, `SELECT u.id, COALESCE(NULLIF(e.full_name,''), u.username), COALESCE(d.name,''),
		EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_role_feature f ON f.role_id = ur.role_id WHERE ur.user_id = u.id AND f.feature_code = '2101' AND f.can_view),
		COALESCE((SELECT md.name FROM sys_user mu JOIN hr_employee me ON me.id = mu.employee_id JOIN hr_department md ON md.id = me.dept_id WHERE mu.id = $2), '')
		FROM chat_room r JOIN sys_user u ON u.id = CASE WHEN r.dm_a = $2 THEN r.dm_b ELSE r.dm_a END
		LEFT JOIN hr_employee e ON e.id = u.employee_id LEFT JOIN hr_department d ON d.id = e.dept_id WHERE r.id = $1`, in.Room, p.UserID).
		Scan(&c.s[1].id, &c.s[1].name, &c.s[1].dept, &can, &c.s[0].dept); err != nil {
		return err
	}
	if !can {
		return platform.Forbidden("Người này không dùng tin nhắn nên không gọi được")
	}
	ice := s.RTC.Servers(ctx)

	b := &s.calls
	b.mu.Lock()
	if b.byID == nil {
		b.byID, b.user = map[int64]*call{}, map[int64]*call{}
	}
	var stale *call
	if old := b.user[p.UserID]; old != nil {
		i := old.side(p.UserID)
		if old.live && time.Since(old.s[i].seen) > 30*time.Second || (i == 0 && old.s[0].dev == in.Dev) {
			stale = old // máy cũ đã tắt giữa chừng, hoặc chính máy này gọi lại
		} else {
			b.mu.Unlock()
			if i == 1 && !old.live {
				return platform.Conflict("%s đang gọi cho bạn", old.s[0].name)
			}
			return platform.Conflict("Bạn đang trong một cuộc gọi khác")
		}
	}
	busy := b.user[c.s[1].id]
	if busy == stale {
		busy = nil
	}
	b.last = max(b.last+1, time.Now().UnixMicro()) // vẫn nằm trong khoảng số nguyên an toàn của JavaScript
	c.id = b.last
	if stale != nil {
		b.drop(stale)
	}
	if busy == nil {
		b.byID[c.id], b.user[c.s[0].id], b.user[c.s[1].id] = c, c, c
		c.timer = time.AfterFunc(ringFor, func() { s.callEnd(c.id, "MISSED", false) })
		s.tell(c, "ring", "")
	}
	b.mu.Unlock()
	if stale != nil {
		s.closed(stale, "OK")
	}
	if busy != nil {
		s.record(c, "BUSY", 0)
		platform.OK(w, map[string]any{"busy": true})
		return nil
	}
	go s.pushCall(c, true)
	platform.OK(w, map[string]any{"call": c.view(0, "ring", ""), "ice": ice})
	return nil
}

// drop gỡ cuộc gọi khỏi bộ nhớ; gọi khi đang giữ khóa.
func (b *calls) drop(c *call) {
	delete(b.byID, c.id)
	for _, x := range c.s {
		if b.user[x.id] == c {
			delete(b.user, x.id)
		}
	}
	if c.timer != nil {
		c.timer.Stop()
	}
}

// callEnd kết thúc một lần duy nhất. onlyRing: chỉ khi chưa ai nhấc máy.
func (s *Service) callEnd(id int64, result string, live bool) bool {
	s.calls.mu.Lock()
	c := s.calls.byID[id]
	if c == nil || c.live != live {
		s.calls.mu.Unlock()
		return false
	}
	s.calls.drop(c)
	s.calls.mu.Unlock()
	s.closed(c, result)
	return true
}

func (s *Service) closed(c *call, result string) {
	sec := 0
	if c.live {
		sec = int(time.Since(c.start).Seconds())
	} else if result == "OK" {
		result = "CANCEL"
	}
	s.tell(c, "end", result)
	s.record(c, result, sec)
	if !c.live {
		go s.pushCall(c, false)
	}
}

// record ghi một dòng cuộc gọi vào phòng. Kết quả: OK, MISSED, CANCEL, REJECT, BUSY, FAIL.
func (s *Service) record(c *call, result string, sec int) {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	title := "Cuộc gọi thoại"
	if c.video {
		title = "Cuộc gọi video"
	}
	card := &module.Card{Kind: "CALL", ID: c.id, Title: title, Sub: result, Rows: [][2]string{{"sec", itoa(sec)}}}
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT 1 FROM chat_room WHERE id = $1 FOR UPDATE`, c.room); err != nil {
			return err
		}
		id, err := insert(ctx, tx, c.room, draft{Card: card}, &c.s[0].id)
		if err != nil {
			return err
		}
		if result != "OK" && result != "REJECT" {
			return nil // người nghe chưa biết: để là tin chưa đọc
		}
		// Đã nghe hoặc đã từ chối thì không báo chưa đọc, trừ khi trước đó còn tin khác chưa đọc
		_, err = tx.Exec(ctx, `INSERT INTO chat_read (room_id, user_id, last_read_id) SELECT $1, $2, $3
			WHERE NOT EXISTS (SELECT 1 FROM chat_message m WHERE m.room_id = $1 AND m.id < $3 AND m.sender_id <> $2 AND m.recalled_at IS NULL
			  AND m.id > COALESCE((SELECT last_read_id FROM chat_read WHERE room_id = $1 AND user_id = $2), 0))
			ON CONFLICT (room_id, user_id) DO UPDATE SET last_read_id = GREATEST(chat_read.last_read_id, EXCLUDED.last_read_id)`, c.room, c.s[1].id, id)
		return err
	})
	if err != nil {
		slog.Error("chat: ghi cuộc gọi", "err", err)
		return
	}
	s.notify(ctx, c.room, Event{T: "room"})
}

// pushCall: đổ chuông trên máy đang đóng app; hết chuông thì thay bằng "cuộc gọi nhỡ".
func (s *Service) pushCall(c *call, ring bool) {
	if s.Push == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	to := c.s[1].id
	var muted bool
	_ = s.DB.QueryRow(ctx, `SELECT muted FROM chat_read WHERE room_id = $1 AND user_id = $2`, c.room, to).Scan(&muted)
	if muted {
		return
	}
	skip, _ := s.Hub.watching(to)
	n := push.Note{Title: c.s[0].name, Body: "Đang gọi thoại cho bạn, bấm để nghe", URL: fmt.Sprintf("/f/2101?r=%d", c.room), Tag: fmt.Sprintf("room-%d", c.room), Call: ring, TTL: int(ringFor.Seconds())}
	if c.video {
		n.Body = "Đang gọi video cho bạn, bấm để nghe"
	}
	if !ring {
		n.Body, n.TTL = "Cuộc gọi đã kết thúc", 0
		if c.live {
			n.Body = "Đã nghe ở máy khác"
		} else if c.s[1].dev == "" {
			n.Body = "Bạn có một cuộc gọi nhỡ"
		}
	}
	s.Push.Send(to, skip, n)
}

// mine lấy cuộc gọi của người dùng; giữ khóa khi chạy fn.
func (s *Service) mine(r *http.Request, p *rbac.Principal, fn func(c *call, i int) error) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	s.calls.mu.Lock()
	defer s.calls.mu.Unlock()
	c := s.calls.byID[id]
	if c == nil || (c.s[0].id != p.UserID && c.s[1].id != p.UserID) {
		return platform.NotFound("Cuộc gọi đã kết thúc")
	}
	return fn(c, c.side(p.UserID))
}

func (s *Service) callAnswer(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	var in struct {
		Dev string `json:"dev"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if !okDev(in.Dev) {
		return platform.BadRequest("Thiếu mã máy")
	}
	ice := s.RTC.Servers(r.Context())
	var c *call
	if err := s.mine(r, p, func(x *call, i int) error {
		if i != 1 {
			return platform.BadRequest("Đây là cuộc gọi của bạn")
		}
		if x.live {
			return platform.Conflict("Bạn đã nghe ở máy khác")
		}
		x.timer.Stop()
		x.live, x.start = true, time.Now()
		x.s[1].dev, x.s[1].seen = in.Dev, time.Now()
		s.tell(x, "live", "")
		c = x
		return nil
	}); err != nil {
		return err
	}
	time.AfterFunc(2*time.Second, func() { s.pushCall(c, false) }) // tắt chuông ở các máy khác
	platform.OK(w, map[string]any{"call": c.view(1, "live", ""), "ice": ice})
	return nil
}

func (s *Service) callHang(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	var in struct {
		Dev  string `json:"dev"`
		Fail bool   `json:"fail"` // chưa lần nào nối được hai máy
		Why  string `json:"why"`  // số đếm loại đường nối, để tìm nguyên nhân
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	var id int64
	var live bool
	var result string
	if err := s.mine(r, p, func(c *call, i int) error {
		id, live, result = c.id, c.live, "OK"
		switch {
		case live && c.s[i].dev != in.Dev:
			return platform.Conflict("Cuộc gọi đang ở máy khác")
		case live && in.Fail:
			result = "FAIL"
			slog.Warn("chat: gọi không nối được", "call", id, "nguoi_goi", i == 0, "co_turn", s.RTC.HasRelay(), "chi_tiet", in.Why[:min(len(in.Why), 300)])
		case !live && i == 0:
			result = "CANCEL"
		case !live:
			result = "REJECT"
			c.s[1].dev = in.Dev
		}
		return nil
	}); err != nil {
		return err
	}
	s.callEnd(id, result, live)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// callSignal chuyển lời bắt tay sang máy bên kia, kiêm báo mình còn trong cuộc gọi (data trống).
func (s *Service) callSignal(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxSignal)
	var in struct {
		Dev  string          `json:"dev"`
		Data json.RawMessage `json:"data"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	return s.mine(r, p, func(c *call, i int) error {
		if c.s[i].dev != in.Dev {
			return platform.Conflict("Cuộc gọi đang ở máy khác")
		}
		c.s[i].seen = time.Now()
		if len(in.Data) > 0 && string(in.Data) != "null" {
			o := &c.s[1-i]
			o.seq++
			m := signal{o.seq, in.Data}
			if o.in = append(o.in, m); len(o.in) > maxSignals {
				o.in = o.in[1:]
			}
			s.Hub.Send([]int64{o.id}, Event{T: "sig", Sig: &sigEvent{c.id, o.dev, m}})
		}
		platform.OK(w, map[string]any{"ok": true})
		return nil
	})
}

type sigEvent struct {
	Call int64  `json:"call"`
	Dev  string `json:"dev"`
	signal
}

// callNow: mở app hoặc nối lại thì hỏi có cuộc gọi nào không, và lấy lời bắt tay bị lỡ.
func (s *Service) callNow(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	dev, after := r.URL.Query().Get("dev"), platform.QInt(r, "after", 0)
	s.calls.mu.Lock()
	defer s.calls.mu.Unlock()
	c := s.calls.user[p.UserID]
	if c == nil {
		platform.OK(w, map[string]any{"call": nil})
		return nil
	}
	i := c.side(p.UserID)
	sigs := []signal{}
	if c.s[i].dev == dev {
		c.s[i].seen = time.Now()
		for _, m := range c.s[i].in {
			if m.Seq > after {
				sigs = append(sigs, m)
			}
		}
	}
	platform.OK(w, map[string]any{"call": c.view(i, c.state(), ""), "signals": sigs})
	return nil
}

// sweep kết thúc cuộc gọi mà cả hai máy đều đã tắt.
func (s *Service) sweep() {
	var gone []int64
	s.calls.mu.Lock()
	for id, c := range s.calls.byID {
		if c.live && time.Since(c.s[0].seen) > goneAfter && time.Since(c.s[1].seen) > goneAfter {
			gone = append(gone, id)
		}
	}
	s.calls.mu.Unlock()
	for _, id := range gone {
		s.callEnd(id, "OK", true)
	}
}
