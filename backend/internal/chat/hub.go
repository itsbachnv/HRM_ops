package chat

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/coder/websocket"

	"hrm-ops/internal/rbac"
)

// Event chỉ báo "có gì đó đổi ở phòng này"; nội dung máy khách lấy qua API nên luôn được kiểm tra quyền lại.
type Event struct {
	T    string    `json:"t"` // room: có tin / đổi tin; read: có người đọc; list: danh sách phòng đổi
	Room int64     `json:"room,omitempty"`
	Call *CallView `json:"call,omitempty"` // call: cuộc gọi đổi trạng thái
	Sig  *sigEvent `json:"sig,omitempty"`  // sig: lời bắt tay của cuộc gọi
}

type conn struct {
	ch      chan []byte
	visible bool      // app đang hiện trên màn hình
	sub     int64     // mã đăng ký thông báo đẩy của máy này
	active  time.Time // lần cuối có thao tác
}

// watching: những máy đang mở app của người này, và người này có vừa thao tác ở máy nào không.
func (h *Hub) watching(uid int64) (subs map[int64]bool, busy bool) {
	h.mu.Lock()
	defer h.mu.Unlock()
	subs = map[int64]bool{}
	for c := range h.users[uid] {
		if c.visible {
			subs[c.sub] = true
			busy = busy || time.Since(c.active) < activeFor
		}
	}
	return
}

const activeFor = time.Minute

// state: máy khách tự báo khi hiện / ẩn app và mỗi 30 giây khi đang hiện.
func (h *Hub) state(c *conn, b []byte) {
	var in struct {
		Visible bool  `json:"v"`
		Sub     int64 `json:"s"`
		Active  bool  `json:"a"`
	}
	if json.Unmarshal(b, &in) != nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	c.visible, c.sub = in.Visible, in.Sub
	if in.Active {
		c.active = time.Now()
	}
}

// Hub giữ các kết nối đang mở theo người dùng (một tiến trình; chạy nhiều máy chủ thì cần thêm kênh chung).
type Hub struct {
	mu    sync.Mutex
	users map[int64]map[*conn]bool
}

func NewHub() *Hub { return &Hub{users: map[int64]map[*conn]bool{}} }

func (h *Hub) add(uid int64) *conn {
	c := &conn{ch: make(chan []byte, 64)}
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.users[uid] == nil {
		h.users[uid] = map[*conn]bool{}
	}
	h.users[uid][c] = true
	return c
}

func (h *Hub) remove(uid int64, c *conn) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.users[uid][c] {
		delete(h.users[uid], c)
		close(c.ch)
	}
	if len(h.users[uid]) == 0 {
		delete(h.users, uid)
	}
}

func (h *Hub) Online(uid int64) bool {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.users[uid]) > 0
}

// Send không bao giờ chặn: kết nối quá chậm thì bị ngắt, máy khách nối lại và tự lấy phần thiếu.
func (h *Hub) Send(uids []int64, e Event) {
	b, _ := json.Marshal(e)
	h.mu.Lock()
	defer h.mu.Unlock()
	for _, u := range uids {
		for c := range h.users[u] {
			select {
			case c.ch <- b:
			default:
				delete(h.users[u], c)
				close(c.ch)
			}
		}
	}
}

// WS: GET /api/chat/ws. Tin đầu tiên máy khách gửi là access token (không để trên URL cho khỏi lọt vào nhật ký).
func (s *Service) WS(w http.ResponseWriter, r *http.Request) {
	// Xác thực bằng token gửi trong kết nối, không dùng cookie, nên không cần chặn theo Origin
	ws, err := websocket.Accept(w, r, &websocket.AcceptOptions{InsecureSkipVerify: true})
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ws.SetReadLimit(4096)
	ctx, cancel := context.WithCancel(context.WithoutCancel(r.Context()))
	defer cancel()

	first, stop := context.WithTimeout(ctx, 10*time.Second)
	_, tok, err := ws.Read(first)
	stop()
	if err != nil {
		return
	}
	p, err := s.Verify(ctx, string(tok))
	if err != nil || !allowed(p) {
		ws.Close(4401, "unauthorized")
		return
	}
	uid, ver := p.UserID, p.TokenVersion
	c := s.Hub.add(uid)
	defer s.Hub.remove(uid, c)
	go func() {
		defer cancel()
		for {
			_, b, err := ws.Read(ctx)
			if err != nil {
				return
			}
			s.Hub.state(c, b)
		}
	}()
	if ws.Write(ctx, websocket.MessageText, []byte(`{"t":"ready"}`)) != nil {
		return
	}
	tick := time.NewTicker(25 * time.Second)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.Stop:
			ws.Close(websocket.StatusGoingAway, "restart")
			return
		case b, ok := <-c.ch:
			if !ok {
				return
			}
			wc, done := context.WithTimeout(ctx, 10*time.Second)
			err := ws.Write(wc, websocket.MessageText, b)
			done()
			if err != nil {
				return
			}
		case <-tick.C:
			// Khóa tài khoản, đổi mật khẩu, tắt phân hệ → ngắt kết nối
			p, err := rbac.Load(ctx, s.DB, uid)
			if err != nil || p.TokenVersion != ver || !allowed(p) {
				ws.Close(4401, "revoked")
				return
			}
			pc, done := context.WithTimeout(ctx, 10*time.Second)
			err = ws.Ping(pc)
			done()
			if err != nil {
				return
			}
		}
	}
}

func allowed(p *rbac.Principal) bool {
	return !p.MustChangePW && p.ModuleOn("21") && p.Can("2101", rbac.View)
}
