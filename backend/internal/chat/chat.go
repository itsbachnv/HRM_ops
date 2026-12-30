// Package chat: phân hệ 21 Tin nhắn. Ba loại phòng: TEAM (nội bộ đội), ASK (một người hỏi một đội, cả đội cùng thấy), DM (hai người).
//
// Quyền đọc chỉ có một nguồn: view v_chat_room_user. Quản trị không có đường tắt để đọc phòng mình không thuộc về.
package chat

import (
	"context"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/push"
	"hrm-ops/internal/rbac"
	"hrm-ops/internal/rtc"
)

const (
	maxBody     = 4000
	maxFiles    = 10
	pageSize    = 40
	maxDelta    = 200
	maxJump     = 2000
	recallHours = 24
)

type Service struct {
	DB     *pgxpool.Pool
	Hub    *Hub
	Verify func(ctx context.Context, token string) (*rbac.Principal, error)
	Stop   <-chan struct{}
	Push   *push.Service
	// Cards: loại bản ghi gửi được thành thẻ, do các phân hệ khai báo.
	Cards map[string]module.CardFinder
	// ToTickets đưa ảnh vào soát phiếu cân (phân hệ 15).
	ToTickets func(ctx context.Context, p *rbac.Principal, fileIDs []int64) (created int, dup string, err error)
	FileDir   string
	RTC       *rtc.Service
	calls     calls
}

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"21"}, Routes: s.routes, Badges: func(ctx context.Context, p *rbac.Principal, out map[string]int) {
		if !p.Can("2101", rbac.View) {
			return
		}
		rs, err := s.listRooms(ctx, p.UserID)
		if err != nil {
			return
		}
		n := 0
		for _, r := range rs {
			if r.counts(p.UserID) {
				n += r.Unread
			}
		}
		if n > 0 {
			out["2101"] = n
		}
	}}
}

func (s *Service) routes(r chi.Router) {
	r.Get("/chat/rooms", s.h(rbac.View, s.rooms))
	r.Get("/chat/people", s.h(rbac.View, s.people))
	r.Post("/chat/open", s.h(rbac.Add, s.open))
	r.Get("/chat/search", s.h(rbac.View, s.search))
	r.Get("/chat/rooms/{id}", s.h(rbac.View, s.room))
	r.Get("/chat/rooms/{id}/messages", s.h(rbac.View, s.messages))
	r.Post("/chat/rooms/{id}/messages", s.h(rbac.Add, s.send))
	r.Get("/chat/rooms/{id}/files", s.h(rbac.View, s.files))
	r.Post("/chat/rooms/{id}/read", s.h(rbac.View, s.read))
	r.Post("/chat/rooms/{id}/mute", s.h(rbac.View, s.mute))
	r.Post("/chat/rooms/{id}/claim", s.h(rbac.Add, s.claim))
	r.Post("/chat/rooms/{id}/done", s.h(rbac.Add, s.done))
	r.Post("/chat/rooms/{id}/pin", s.h(rbac.Add, s.pin))
	r.Post("/chat/messages/{id}/react", s.h(rbac.View, s.react))
	r.Post("/chat/messages/{id}/recall", s.h(rbac.Add, s.recall))
	r.Get("/chat/teams", s.h(rbac.View, s.teams))
	r.Get("/chat/calls/now", s.h(rbac.View, s.callNow))
	r.Post("/chat/calls", s.h(rbac.Add, s.callStart))
	r.Post("/chat/calls/{id}/answer", s.h(rbac.View, s.callAnswer))
	r.Post("/chat/calls/{id}/hang", s.h(rbac.View, s.callHang))
	r.Post("/chat/calls/{id}/signal", s.h(rbac.View, s.callSignal))
	r.Get("/chat/cards", s.h(rbac.View, s.cards))
	r.Post("/chat/messages/{id}/forward", s.h(rbac.Add, s.forward))
	r.Post("/chat/messages/{id}/tickets", s.h(rbac.Add, s.tickets))
	r.Post("/chat/teams", s.h(rbac.View, s.saveTeam))
	r.Put("/chat/teams/{id}", s.h(rbac.View, s.saveTeam))
	r.Delete("/chat/teams/{id}", s.h(rbac.View, s.archiveTeam))
	r.Get("/chat/teams/{id}/members", s.h(rbac.View, s.members))
	r.Post("/chat/teams/{id}/members", s.h(rbac.View, s.setMember))
	r.Delete("/chat/teams/{id}/members/{uid}", s.h(rbac.View, s.removeMember))
}

type handler func(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error

func (s *Service) h(op byte, fn handler) http.HandlerFunc {
	return platform.H(func(w http.ResponseWriter, r *http.Request) error {
		p := rbac.From(r.Context())
		if err := p.Require("2101", op); err != nil {
			return err
		}
		return fn(w, r, p)
	})
}

// ===== Danh sách phòng =====

type Room struct {
	ID         int64      `json:"id"`
	Kind       string     `json:"kind"`
	TeamID     *int64     `json:"team_id"`
	TeamName   *string    `json:"team_name"`
	Icon       *string    `json:"icon"`
	PeerID     *int64     `json:"peer_id"` // DM: người kia; ASK: người hỏi
	PeerName   *string    `json:"peer_name"`
	PeerDept   *string    `json:"peer_dept"`
	Status     *string    `json:"status"`
	AssigneeID *int64     `json:"assignee_id"`
	Assignee   *string    `json:"assignee_name"`
	LastID     *int64     `json:"last_msg_id"`
	LastAt     *time.Time `json:"last_at"`
	LastBody   *string    `json:"last_body"`
	LastSender *int64     `json:"last_sender_id"`
	LastName   *string    `json:"last_sender_name"`
	LastGone   bool       `json:"last_recalled"`
	LastFiles  int        `json:"last_files"`
	Unread     int        `json:"unread"`
	Muted      bool       `json:"muted"`
	Online     bool       `json:"online"`
}

// counts: phòng này có tính vào số đỏ không. Câu hỏi đã có đồng đội nhận thì không nhắc cả đội nữa.
func (r Room) counts(me int64) bool {
	if r.Muted {
		return false
	}
	taken := r.Kind == "ASK" && r.AssigneeID != nil && *r.AssigneeID != me && r.PeerID != nil && *r.PeerID != me
	return !taken
}

const roomSQL = `SELECT r.id, r.kind, r.team_id, t.name, t.icon, pu.id, COALESCE(NULLIF(pe.full_name,''), pu.username), pd.name,
	r.status, r.assignee_id, COALESCE(NULLIF(ae.full_name,''), au.username),
	r.last_msg_id, r.last_at, COALESCE(NULLIF(lm.body,''), lm.card->>'title', ''), lm.sender_id, COALESCE(NULLIF(le.full_name,''), lu.username), lm.recalled_at IS NOT NULL,
	(SELECT count(*) FROM chat_message_file f WHERE f.message_id = lm.id),
	(SELECT count(*) FROM (SELECT 1 FROM chat_message m WHERE m.room_id = r.id AND m.sender_id <> $1 AND m.recalled_at IS NULL
	   AND m.id > COALESCE(rd.last_read_id, 0) AND (rd.last_read_id IS NOT NULL OR m.created_at > now() - interval '7 days') LIMIT 100) x),
	COALESCE(rd.muted, false), false
	FROM v_chat_room_user v JOIN chat_room r ON r.id = v.room_id
	LEFT JOIN chat_team t ON t.id = r.team_id
	LEFT JOIN sys_user pu ON pu.id = CASE r.kind WHEN 'ASK' THEN r.asker_id WHEN 'DM' THEN CASE WHEN r.dm_a = $1 THEN r.dm_b ELSE r.dm_a END END
	LEFT JOIN hr_employee pe ON pe.id = pu.employee_id LEFT JOIN hr_department pd ON pd.id = pe.dept_id
	LEFT JOIN sys_user au ON au.id = r.assignee_id LEFT JOIN hr_employee ae ON ae.id = au.employee_id
	LEFT JOIN chat_message lm ON lm.id = r.last_msg_id
	LEFT JOIN sys_user lu ON lu.id = lm.sender_id LEFT JOIN hr_employee le ON le.id = lu.employee_id
	LEFT JOIN chat_read rd ON rd.room_id = r.id AND rd.user_id = $1
	WHERE v.user_id = $1`

func (s *Service) queryRooms(ctx context.Context, uid int64, more string, args ...any) ([]Room, error) {
	rows, err := s.DB.Query(ctx, roomSQL+more, append([]any{uid}, args...)...)
	if err != nil {
		return nil, err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Room])
	for i := range out {
		if out[i].PeerID != nil {
			out[i].Online = s.Hub.Online(*out[i].PeerID)
		}
	}
	return out, err
}

func (s *Service) listRooms(ctx context.Context, uid int64) ([]Room, error) {
	return s.queryRooms(ctx, uid, ` AND (r.last_msg_id IS NOT NULL OR r.kind = 'TEAM') ORDER BY r.last_at DESC NULLS LAST, r.id LIMIT 300`)
}

func (s *Service) rooms(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	rs, err := s.listRooms(r.Context(), p.UserID)
	if err != nil {
		return err
	}
	// Ô "Nhắn cho đội": đội mình thuộc về, hoặc đội nhận tin từ ngoài
	rows, err := s.DB.Query(r.Context(), `SELECT t.id, t.name, t.icon, m.user_id IS NOT NULL
		FROM chat_team t LEFT JOIN v_chat_team_member m ON m.team_id = t.id AND m.user_id = $1
		WHERE t.archived_at IS NULL AND NOT t.everyone AND (t.accept_ask OR m.user_id IS NOT NULL) ORDER BY t.sort, t.id`, p.UserID)
	if err != nil {
		return err
	}
	type tile struct {
		ID     int64  `json:"id"`
		Name   string `json:"name"`
		Icon   string `json:"icon"`
		Member bool   `json:"member"`
	}
	ts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[tile])
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"rooms": rs, "teams": ts})
	return nil
}

// people: danh bạ để nhắn riêng / thêm vào đội. Chỉ tên và phòng ban, chỉ người đang dùng được tin nhắn.
func (s *Service) people(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	rows, err := s.DB.Query(r.Context(), `SELECT u.id, COALESCE(NULLIF(e.full_name,''), u.username), COALESCE(d.name,''), false
		FROM sys_user u LEFT JOIN hr_employee e ON e.id = u.employee_id LEFT JOIN hr_department d ON d.id = e.dept_id
		WHERE u.is_active AND EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_role_feature f ON f.role_id = ur.role_id
		  WHERE ur.user_id = u.id AND f.feature_code = '2101' AND f.can_view) ORDER BY 2`)
	if err != nil {
		return err
	}
	type person struct {
		ID     int64  `json:"id"`
		Name   string `json:"name"`
		Dept   string `json:"dept"`
		Online bool   `json:"online"`
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[person])
	if err != nil {
		return err
	}
	for i := range out {
		out[i].Online = s.Hub.Online(out[i].ID)
	}
	platform.OK(w, out)
	return nil
}

// open mở (hoặc tạo) phòng với một người, hoặc với một đội: thuộc đội thì vào phòng nội bộ, không thì hộp thư chung.
func (s *Service) open(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	var in struct {
		UserID int64 `json:"user_id"`
		TeamID int64 `json:"team_id"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	id, err := s.openRoom(r.Context(), p, in.UserID, in.TeamID)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"id": id})
	return nil
}

func (s *Service) openRoom(ctx context.Context, p *rbac.Principal, user, team int64) (int64, error) {
	var id int64
	switch {
	case team > 0:
		var ask, member bool
		if err := s.DB.QueryRow(ctx, `SELECT accept_ask, EXISTS (SELECT 1 FROM v_chat_team_member m WHERE m.team_id = t.id AND m.user_id = $2)
			FROM chat_team t WHERE id = $1 AND archived_at IS NULL`, team, p.UserID).Scan(&ask, &member); err != nil {
			return 0, platform.NotFound("Đội không tồn tại")
		}
		if member {
			if err := s.DB.QueryRow(ctx, `SELECT id FROM chat_room WHERE kind = 'TEAM' AND team_id = $1`, team).Scan(&id); err != nil {
				return 0, err
			}
			break
		}
		if !ask {
			return 0, platform.Forbidden("Đội này không nhận tin từ ngoài đội")
		}
		if err := s.DB.QueryRow(ctx, `INSERT INTO chat_room (kind, team_id, asker_id, status) VALUES ('ASK',$1,$2,'NEW')
			ON CONFLICT (team_id, asker_id) WHERE kind = 'ASK' DO UPDATE SET team_id = EXCLUDED.team_id RETURNING id`, team, p.UserID).Scan(&id); err != nil {
			return 0, err
		}
	case user > 0 && user != p.UserID:
		if err := s.DB.QueryRow(ctx, `INSERT INTO chat_room (kind, dm_a, dm_b)
			SELECT 'DM', LEAST(id, $2), GREATEST(id, $2) FROM sys_user WHERE id = $1 AND is_active
			ON CONFLICT (dm_a, dm_b) WHERE kind = 'DM' DO UPDATE SET dm_a = EXCLUDED.dm_a RETURNING id`, user, p.UserID).Scan(&id); err != nil {
			return 0, platform.NotFound("Người này không còn dùng ứng dụng")
		}
	default:
		return 0, platform.BadRequest("Chọn người hoặc đội để nhắn")
	}
	return id, nil
}

// ===== Một phòng =====

// access khóa / đọc phòng và chắc chắn người dùng thuộc phòng; không thuộc thì trả như không tồn tại.
type access struct {
	ID              int64
	Kind            string
	Team            *int64
	Asker, Assignee *int64
	Status          *string
	LeadOnly, Lead  bool
	Closed          bool // đội đã giải tán, hoặc người kia đã khóa tài khoản
	TeamName        *string
}

func (a *access) canSend(p *rbac.Principal) bool {
	if a.Closed || !p.Can("2101", rbac.Add) {
		return false
	}
	return a.Kind != "TEAM" || !a.LeadOnly || a.Lead || p.Can("2102", rbac.Edit)
}

// inTeam: đang ở phía đội trong một phòng ASK.
func (a *access) inTeam(me int64) bool { return a.Kind == "ASK" && a.Asker != nil && *a.Asker != me }

func getAccess(ctx context.Context, q platform.Querier, room, uid int64, lock bool) (*access, error) {
	if lock {
		// Khóa trước rồi mới đọc trạng thái: tin trong một phòng nhận số tăng dần đúng thứ tự ghi
		if _, err := q.Exec(ctx, `SELECT 1 FROM chat_room WHERE id = $1 FOR UPDATE`, room); err != nil {
			return nil, err
		}
	}
	a := &access{ID: room}
	err := q.QueryRow(ctx, `SELECT r.kind, r.team_id, r.asker_id, r.assignee_id, r.status, COALESCE(t.lead_only,false),
		EXISTS (SELECT 1 FROM chat_team_member m WHERE m.team_id = r.team_id AND m.user_id = $2 AND m.is_lead),
		CASE WHEN r.kind = 'DM' THEN EXISTS (SELECT 1 FROM sys_user u WHERE u.id IN (r.dm_a, r.dm_b) AND NOT u.is_active) ELSE t.archived_at IS NOT NULL END, t.name
		FROM chat_room r LEFT JOIN chat_team t ON t.id = r.team_id
		WHERE r.id = $1 AND EXISTS (SELECT 1 FROM v_chat_room_user v WHERE v.room_id = r.id AND v.user_id = $2)`, room, uid).
		Scan(&a.Kind, &a.Team, &a.Asker, &a.Assignee, &a.Status, &a.LeadOnly, &a.Lead, &a.Closed, &a.TeamName)
	if err == pgx.ErrNoRows {
		return nil, platform.NotFound("Cuộc trò chuyện không tồn tại")
	}
	return a, err
}

func (s *Service) notify(ctx context.Context, room int64, e Event) {
	rows, err := s.DB.Query(ctx, `SELECT user_id FROM v_chat_room_user WHERE room_id = $1`, room)
	if err != nil {
		return
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err == nil {
		e.Room = room
		s.Hub.Send(ids, e)
	}
}

func (s *Service) room(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	a, err := getAccess(ctx, s.DB, id, p.UserID, false)
	if err != nil {
		return err
	}
	rs, err := s.queryRooms(ctx, p.UserID, ` AND r.id = $2`, id)
	if err != nil {
		return err
	}
	if len(rs) == 0 {
		return platform.NotFound("Cuộc trò chuyện không tồn tại")
	}
	rows, err := s.DB.Query(ctx, `SELECT v.user_id, COALESCE(NULLIF(e.full_name,''), u.username), COALESCE(d.name,''),
		COALESCE(rd.last_read_id, 0), COALESCE(m.is_lead, false), false
		FROM v_chat_room_user v JOIN sys_user u ON u.id = v.user_id LEFT JOIN hr_employee e ON e.id = u.employee_id
		LEFT JOIN hr_department d ON d.id = e.dept_id
		LEFT JOIN chat_read rd ON rd.room_id = v.room_id AND rd.user_id = v.user_id
		LEFT JOIN chat_room r ON r.id = v.room_id LEFT JOIN chat_team_member m ON m.team_id = r.team_id AND m.user_id = v.user_id
		WHERE v.room_id = $1 ORDER BY COALESCE(m.is_lead,false) DESC, 2`, id)
	if err != nil {
		return err
	}
	type member struct {
		ID       int64  `json:"id"`
		Name     string `json:"name"`
		Dept     string `json:"dept"`
		LastRead int64  `json:"last_read_id"`
		Lead     bool   `json:"is_lead"`
		Online   bool   `json:"online"`
	}
	ms, err := pgx.CollectRows(rows, pgx.RowToStructByPos[member])
	if err != nil {
		return err
	}
	for i := range ms {
		ms[i].Online = s.Hub.Online(ms[i].ID)
	}
	var pinned *Message
	var pid *int64
	if err := s.DB.QueryRow(ctx, `SELECT pinned_id FROM chat_room WHERE id = $1`, id).Scan(&pid); err != nil {
		return err
	}
	if pid != nil {
		l, err := s.queryMessages(ctx, p.UserID, `m.room_id = $2 AND m.id = $3`, "m.id", 1, id, *pid)
		if err != nil {
			return err
		}
		if len(l) > 0 {
			pinned = &l[0]
		}
	}
	platform.OK(w, map[string]any{"room": rs[0], "members": ms, "pinned": pinned, "can_send": a.canSend(p), "can_call": a.Kind == "DM" && a.canSend(p) && s.callsOn(ctx), "closed": a.Closed,
		"in_team": a.inTeam(p.UserID), "can_manage": a.Kind == "TEAM" && !a.Closed && (a.Lead || p.Can("2102", rbac.Edit))})
	return nil
}

type FileRef struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

type Message struct {
	ID         int64          `json:"id"`
	SenderID   *int64         `json:"sender_id"`
	SenderName *string        `json:"sender_name"`
	Body       string         `json:"body"`
	CreatedAt  time.Time      `json:"created_at"`
	Recalled   bool           `json:"recalled"`
	Rev        int64          `json:"rev"`
	ClientKey  *string        `json:"client_key"` // chỉ trả cho chính người gửi
	ReplyID    *int64         `json:"reply_to"`
	ReplyName  *string        `json:"reply_name"`
	ReplyBody  *string        `json:"reply_body"`
	Files      []FileRef      `json:"files"`
	Reactions  map[string]int `json:"reactions"`
	Mine       *string        `json:"my_reaction"`
	Card       *module.Card   `json:"card"`
	Forwarded  *string        `json:"fwd_name"` // tên người gửi tin gốc
	FilesGone  int            `json:"files_gone"`
}

// queryMessages: $1 luôn là người đang xem; where dùng $2 trở đi.
func (s *Service) queryMessages(ctx context.Context, uid int64, where, order string, limit int, args ...any) ([]Message, error) {
	rows, err := s.DB.Query(ctx, `SELECT m.id, m.sender_id, COALESCE(NULLIF(e.full_name,''), u.username), m.body, m.created_at, m.recalled_at IS NOT NULL, m.rev,
		CASE WHEN m.sender_id = $1 THEN m.client_key END,
		q.id, COALESCE(NULLIF(qe.full_name,''), qu.username), CASE WHEN q.recalled_at IS NOT NULL THEN 'Tin đã thu hồi'
		  WHEN q.body = '' THEN COALESCE(q.card->>'title', '[Tệp đính kèm]') ELSE left(q.body, 160) END,
		COALESCE((SELECT jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'mime', f.mime, 'size', f.size_bytes) ORDER BY mf.sort)
		  FROM chat_message_file mf JOIN sys_file f ON f.id = mf.file_id WHERE mf.message_id = m.id), '[]'),
		COALESCE((SELECT jsonb_object_agg(kind, n) FROM (SELECT kind, count(*) n FROM chat_reaction c WHERE c.message_id = m.id GROUP BY kind) x), '{}'),
		(SELECT kind FROM chat_reaction c WHERE c.message_id = m.id AND c.user_id = $1), m.card, m.fwd_name, m.files_gone
		FROM chat_message m LEFT JOIN sys_user u ON u.id = m.sender_id LEFT JOIN hr_employee e ON e.id = u.employee_id
		LEFT JOIN chat_message q ON q.id = m.reply_to LEFT JOIN sys_user qu ON qu.id = q.sender_id LEFT JOIN hr_employee qe ON qe.id = qu.employee_id
		WHERE `+where+` ORDER BY `+order+` LIMIT `+itoa(limit), append([]any{uid}, args...)...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[Message])
}

// messages: mặc định trang mới nhất; before = trang cũ hơn; after_rev = phần đổi từ lần trước; from = nhảy tới một tin (kết quả tìm kiếm).
func (s *Service) messages(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	if _, err := getAccess(ctx, s.DB, id, p.UserID, false); err != nil {
		return err
	}
	// Đọc mốc trước, đọc tin sau: tin chen giữa sẽ được trả lặp ở lần sau chứ không bị sót
	var rev int64
	if err := s.DB.QueryRow(ctx, `SELECT rev FROM chat_room WHERE id = $1`, id).Scan(&rev); err != nil {
		return err
	}
	out := map[string]any{"rev": rev}
	if after := platform.QInt(r, "after_rev", -1); after >= 0 {
		l, err := s.queryMessages(ctx, p.UserID, `m.room_id = $2 AND m.rev > $3`, "m.rev", maxDelta+1, id, after)
		if err != nil {
			return err
		}
		if len(l) <= maxDelta {
			out["messages"], out["delta"] = l, true
			platform.OK(w, out)
			return nil
		}
		// Thiếu quá nhiều: trả trang mới nhất, máy khách thay cả danh sách
	}
	where, limit, args := `m.room_id = $2`, pageSize, []any{id}
	if b := platform.QInt(r, "before", 0); b > 0 {
		where, args = where+` AND m.id < $3`, append(args, b)
	} else if f := platform.QInt(r, "from", 0); f > 0 {
		where, limit, args = where+` AND m.id >= COALESCE((SELECT min(id) FROM (SELECT id FROM chat_message WHERE room_id = $2 AND id < $3 ORDER BY id DESC LIMIT 15) x), $3)`, maxJump, append(args, f)
	}
	l, err := s.queryMessages(ctx, p.UserID, where, "m.id DESC", limit, args...)
	if err != nil {
		return err
	}
	for i, j := 0, len(l)-1; i < j; i, j = i+1, j-1 {
		l[i], l[j] = l[j], l[i]
	}
	more := false
	if len(l) > 0 {
		if err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM chat_message WHERE room_id = $1 AND id < $2)`, id, l[0].ID).Scan(&more); err != nil {
			return err
		}
	}
	// Mốc đã đọc trước khi mở phòng, để kẻ vạch "Tin chưa đọc"
	var read int64
	if err := s.DB.QueryRow(ctx, `SELECT COALESCE((SELECT last_read_id FROM chat_read WHERE room_id = $1 AND user_id = $2), 0)`, id, p.UserID).Scan(&read); err != nil {
		return err
	}
	out["messages"], out["more"], out["delta"], out["read_id"] = l, more, false, read
	platform.OK(w, out)
	return nil
}

// draft là nội dung một tin sắp ghi.
type draft struct {
	Body      string
	ReplyTo   *int64
	ClientKey string
	FileIDs   []int64
	Card      *module.Card
	Forward   int64 // chép nội dung từ tin này
	fwdName   *string
}

// insert ghi một tin (sender nil = dòng hệ thống). Gọi khi đã khóa phòng.
func insert(ctx context.Context, tx pgx.Tx, room int64, d draft, sender *int64) (int64, error) {
	var id, rev int64
	var key *string
	if d.ClientKey != "" {
		key = &d.ClientKey
	}
	if err := tx.QueryRow(ctx, `INSERT INTO chat_message (room_id, sender_id, body, reply_to, client_key, card, fwd_name, created_at, rev)
		VALUES ($1,$2,$3,$4,$5,$6,$7,clock_timestamp(),nextval('chat_rev_seq')) RETURNING id, rev`, room, sender, d.Body, d.ReplyTo, key, d.Card, d.fwdName).Scan(&id, &rev); err != nil {
		return 0, err
	}
	_, err := tx.Exec(ctx, `UPDATE chat_room SET last_msg_id = $2, last_at = clock_timestamp(), rev = $3 WHERE id = $1`, room, id, rev)
	return id, err
}

func displayName(p *rbac.Principal) string {
	if p.EmpName != "" {
		return p.EmpName
	}
	return p.Username
}

func markRead(ctx context.Context, q platform.Querier, room, uid, msg int64) error {
	_, err := q.Exec(ctx, `INSERT INTO chat_read (room_id, user_id, last_read_id) VALUES ($1,$2,$3)
		ON CONFLICT (room_id, user_id) DO UPDATE SET last_read_id = GREATEST(chat_read.last_read_id, EXCLUDED.last_read_id)`, room, uid, msg)
	return err
}

func (s *Service) send(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Body      string  `json:"body"`
		ReplyTo   *int64  `json:"reply_to"`
		ClientKey string  `json:"client_key"`
		FileIDs   []int64 `json:"file_ids"`
		Card      *struct {
			Kind string `json:"kind"`
			ID   int64  `json:"id"`
		} `json:"card"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	d := draft{Body: in.Body, ReplyTo: in.ReplyTo, ClientKey: in.ClientKey, FileIDs: in.FileIDs}
	if in.Card != nil {
		if d.Card, err = s.loadCard(r.Context(), p, in.Card.Kind, in.Card.ID); err != nil {
			return err
		}
	}
	m, err := s.post(r.Context(), p, id, d)
	if err != nil {
		return err
	}
	platform.OK(w, m)
	return nil
}

// post kiểm tra quyền, ghi tin rồi báo cho mọi người. Mọi đường gửi tin của người dùng đều qua đây.
func (s *Service) post(ctx context.Context, p *rbac.Principal, id int64, in draft) (*Message, error) {
	in.Body = strings.TrimSpace(strings.ReplaceAll(in.Body, "\x00", ""))
	switch {
	case in.Body == "" && len(in.FileIDs) == 0 && in.Card == nil && in.Forward == 0:
		return nil, platform.BadRequest("Tin nhắn đang trống")
	case utf8.RuneCountInString(in.Body) > maxBody:
		return nil, platform.BadRequest("Tin nhắn dài quá %d ký tự", maxBody)
	case len(in.FileIDs) > maxFiles:
		return nil, platform.BadRequest("Mỗi tin gửi tối đa %d tệp", maxFiles)
	case len(in.ClientKey) < 8 || len(in.ClientKey) > 40:
		return nil, platform.BadRequest("Thiếu mã chống gửi trùng")
	}
	var msg int64
	dup := false
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		a, err := getAccess(ctx, tx, id, p.UserID, true)
		if err != nil {
			return err
		}
		// Mạng chập chờn, máy khách gửi lại đúng tin cũ
		var oldRoom int64
		if err := tx.QueryRow(ctx, `SELECT id, room_id FROM chat_message WHERE sender_id = $1 AND client_key = $2`, p.UserID, in.ClientKey).Scan(&msg, &oldRoom); err == nil {
			if oldRoom != id {
				return platform.BadRequest("Mã chống gửi trùng đã dùng ở cuộc trò chuyện khác")
			}
			dup = true
			return nil
		} else if err != pgx.ErrNoRows {
			return err
		}
		if !a.canSend(p) {
			if a.Closed {
				return platform.Forbidden("Cuộc trò chuyện đã đóng, chỉ xem lại được")
			}
			return platform.Forbidden("Kênh này chỉ trưởng đội và quản trị được gửi")
		}
		if in.Forward > 0 {
			var files int
			if err := tx.QueryRow(ctx, `SELECT m.body, m.card, COALESCE(m.fwd_name, NULLIF(e.full_name,''), u.username), (SELECT count(*) FROM chat_message_file f WHERE f.message_id = m.id)
				FROM chat_message m JOIN sys_user u ON u.id = m.sender_id LEFT JOIN hr_employee e ON e.id = u.employee_id
				WHERE m.id = $1 AND m.recalled_at IS NULL FOR SHARE OF m`, in.Forward).Scan(&in.Body, &in.Card, &in.fwdName, &files); err != nil {
				return platform.NotFound("Tin nhắn không còn")
			}
			if in.Card != nil && in.Card.Kind == "CALL" {
				return platform.BadRequest("Không chuyển tiếp được dòng cuộc gọi")
			}
			if in.Body == "" && in.Card == nil && files == 0 {
				return platform.BadRequest("Tệp trong tin này đã hết hạn lưu")
			}
		}
		if in.ReplyTo != nil {
			var ok bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM chat_message WHERE id = $1 AND room_id = $2 AND sender_id IS NOT NULL)`, *in.ReplyTo, id).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return platform.BadRequest("Tin được trả lời không còn trong cuộc trò chuyện này")
			}
		}
		if a.Kind == "ASK" {
			if a.inTeam(p.UserID) {
				if a.Assignee == nil || *a.Status == "DONE" {
					if err := assign(ctx, tx, a, p); err != nil {
						return err
					}
				}
			} else if *a.Status == "DONE" { // hỏi tiếp sau khi đã xong: quay lại hàng chờ của đội
				if _, err := tx.Exec(ctx, `UPDATE chat_room SET status = 'NEW', assignee_id = NULL WHERE id = $1`, id); err != nil {
					return err
				}
			}
		}
		if msg, err = insert(ctx, tx, id, in, &p.UserID); err != nil {
			return err
		}
		if in.Forward > 0 {
			if _, err := tx.Exec(ctx, `INSERT INTO chat_message_file (message_id, file_id, sort) SELECT $1, file_id, sort FROM chat_message_file WHERE message_id = $2`, msg, in.Forward); err != nil {
				return err
			}
		}
		if len(in.FileIDs) > 0 {
			// Chỉ gắn được tệp do chính mình tải lên, nếu không sẽ đọc trộm được tệp bất kỳ bằng cách đoán số
			tag, err := tx.Exec(ctx, `INSERT INTO chat_message_file (message_id, file_id, sort)
				SELECT $1, f.id, min(x.n) FROM unnest($2::bigint[]) WITH ORDINALITY x(id, n) JOIN sys_file f ON f.id = x.id AND f.uploaded_by = $3 GROUP BY f.id`,
				msg, in.FileIDs, p.UserID)
			if err != nil {
				return err
			}
			if int(tag.RowsAffected()) != len(in.FileIDs) {
				return platform.BadRequest("Tệp đính kèm không hợp lệ")
			}
		}
		return markRead(ctx, tx, id, p.UserID, msg)
	})
	if err != nil {
		return nil, err
	}
	l, err := s.queryMessages(ctx, p.UserID, `m.id = $2`, "m.id", 1, msg)
	if err != nil {
		return nil, err
	}
	if len(l) == 0 {
		return nil, platform.NotFound("Tin nhắn không còn")
	}
	if !dup {
		s.notify(ctx, id, Event{T: "room"})
		go s.pushNew(context.WithoutCancel(ctx), p, id, &l[0])
	}
	return &l[0], nil
}

func (s *Service) read(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		LastID int64 `json:"last_id"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	ctx := r.Context()
	if _, err := getAccess(ctx, s.DB, id, p.UserID, false); err != nil {
		return err
	}
	var old int64
	_ = s.DB.QueryRow(ctx, `SELECT last_read_id FROM chat_read WHERE room_id = $1 AND user_id = $2`, id, p.UserID).Scan(&old)
	// Không vượt quá tin cuối có thật của phòng
	var last int64
	if err := s.DB.QueryRow(ctx, `SELECT COALESCE(max(id),0) FROM chat_message WHERE room_id = $1 AND id <= $2`, id, in.LastID).Scan(&last); err != nil {
		return err
	}
	if last > old {
		if err := markRead(ctx, s.DB, id, p.UserID, last); err != nil {
			return err
		}
		// Chỉ báo "đã xem" cho người vừa gửi, và cho các máy khác của chính mình
		rows, err := s.DB.Query(ctx, `SELECT DISTINCT sender_id FROM chat_message WHERE room_id = $1 AND id > $2 AND id <= $3 AND sender_id IS NOT NULL
			UNION SELECT $4`, id, old, last, p.UserID)
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			return err
		}
		s.Hub.Send(ids, Event{T: "read", Room: id})
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) mute(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct{ Muted bool }
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if _, err := getAccess(r.Context(), s.DB, id, p.UserID, false); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `INSERT INTO chat_read (room_id, user_id, muted) VALUES ($1,$2,$3)
		ON CONFLICT (room_id, user_id) DO UPDATE SET muted = EXCLUDED.muted`, id, p.UserID, in.Muted); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// ===== Hộp thư chung của đội =====

func assign(ctx context.Context, tx pgx.Tx, a *access, p *rbac.Principal) error {
	if _, err := tx.Exec(ctx, `UPDATE chat_room SET status = 'DOING', assignee_id = $2 WHERE id = $1`, a.ID, p.UserID); err != nil {
		return err
	}
	_, err := insert(ctx, tx, a.ID, draft{Body: displayName(p) + " đã nhận trả lời"}, nil)
	return err
}

// change khóa phòng, chạy fn rồi báo cho mọi người trong phòng.
func (s *Service) change(w http.ResponseWriter, r *http.Request, p *rbac.Principal, fn func(ctx context.Context, tx pgx.Tx, a *access) error) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	err = platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		a, err := getAccess(r.Context(), tx, id, p.UserID, true)
		if err != nil {
			return err
		}
		return fn(r.Context(), tx, a)
	})
	if err != nil {
		return err
	}
	s.notify(r.Context(), id, Event{T: "room"})
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) claim(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	var in struct {
		Take bool `json:"take"` // nhận thay người đang giữ
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	return s.change(w, r, p, func(ctx context.Context, tx pgx.Tx, a *access) error {
		if !a.inTeam(p.UserID) || a.Closed {
			return platform.Forbidden("Chỉ thành viên đội nhận trả lời được")
		}
		if *a.Status == "DOING" && a.Assignee != nil {
			if *a.Assignee == p.UserID {
				return nil
			}
			if !in.Take {
				return platform.Conflict("Đã có người trong đội nhận trả lời")
			}
		}
		return assign(ctx, tx, a, p)
	})
}

func (s *Service) done(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	return s.change(w, r, p, func(ctx context.Context, tx pgx.Tx, a *access) error {
		if !a.inTeam(p.UserID) {
			return platform.Forbidden("Chỉ thành viên đội đánh dấu xong được")
		}
		if *a.Status == "DONE" {
			return nil
		}
		if _, err := tx.Exec(ctx, `UPDATE chat_room SET status = 'DONE', assignee_id = COALESCE(assignee_id, $2) WHERE id = $1`, a.ID, p.UserID); err != nil {
			return err
		}
		_, err := insert(ctx, tx, a.ID, draft{Body: displayName(p) + " đánh dấu đã xong"}, nil)
		return err
	})
}

func (s *Service) pin(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	var in struct {
		MessageID *int64 `json:"message_id"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	return s.change(w, r, p, func(ctx context.Context, tx pgx.Tx, a *access) error {
		if !a.canSend(p) {
			return platform.Forbidden("Bạn không ghim được tin ở đây")
		}
		if in.MessageID != nil {
			var ok bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM chat_message WHERE id = $1 AND room_id = $2 AND sender_id IS NOT NULL AND recalled_at IS NULL)`, *in.MessageID, a.ID).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return platform.NotFound("Tin nhắn không còn")
			}
		}
		_, err := tx.Exec(ctx, `UPDATE chat_room SET pinned_id = $2 WHERE id = $1`, a.ID, in.MessageID)
		return err
	})
}

// ===== Trên từng tin =====

// touch khóa phòng chứa tin, chạy fn, tăng rev của tin để mọi máy cập nhật lại nó.
func (s *Service) touch(w http.ResponseWriter, r *http.Request, p *rbac.Principal, fn func(ctx context.Context, tx pgx.Tx, id int64) error) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var room int64
	if err := s.DB.QueryRow(ctx, `SELECT room_id FROM chat_message WHERE id = $1 AND sender_id IS NOT NULL`, id).Scan(&room); err != nil {
		return platform.NotFound("Tin nhắn không tồn tại")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := getAccess(ctx, tx, room, p.UserID, true); err != nil {
			if ae, ok := err.(*platform.AppError); ok && ae.Status == 404 {
				return platform.NotFound("Tin nhắn không tồn tại")
			}
			return err
		}
		if err := fn(ctx, tx, id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `WITH m AS (UPDATE chat_message SET rev = nextval('chat_rev_seq') WHERE id = $1 RETURNING rev)
			UPDATE chat_room SET rev = m.rev FROM m WHERE chat_room.id = $2`, id, room)
		return err
	})
	if err != nil {
		return err
	}
	s.notify(ctx, room, Event{T: "room"})
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) react(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	var in struct{ Kind string }
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	return s.touch(w, r, p, func(ctx context.Context, tx pgx.Tx, id int64) error {
		if in.Kind == "" {
			_, err := tx.Exec(ctx, `DELETE FROM chat_reaction WHERE message_id = $1 AND user_id = $2`, id, p.UserID)
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO chat_reaction (message_id, user_id, kind) SELECT id, $2, $3 FROM chat_message WHERE id = $1 AND recalled_at IS NULL
			ON CONFLICT (message_id, user_id) DO UPDATE SET kind = EXCLUDED.kind`, id, p.UserID, in.Kind)
		if err == nil && tag.RowsAffected() == 0 {
			return platform.BadRequest("Tin đã thu hồi")
		}
		return err
	})
}

// recall xóa hẳn nội dung và liên kết tệp, chỉ để lại dấu "đã thu hồi".
func (s *Service) recall(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	return s.touch(w, r, p, func(ctx context.Context, tx pgx.Tx, id int64) error {
		var mine, fresh, call bool
		if err := tx.QueryRow(ctx, `SELECT sender_id = $2, created_at > now() - make_interval(hours => $3), COALESCE(card->>'kind' = 'CALL', false) FROM chat_message WHERE id = $1`, id, p.UserID, recallHours).Scan(&mine, &fresh, &call); err != nil {
			return err
		}
		if !mine {
			return platform.Forbidden("Chỉ thu hồi được tin của mình")
		}
		if call {
			return platform.BadRequest("Không thu hồi được dòng cuộc gọi")
		}
		if !fresh {
			return platform.BadRequest("Chỉ thu hồi được tin trong %d giờ", recallHours)
		}
		for _, q := range []string{
			`UPDATE chat_message SET body = '', card = NULL, fwd_name = NULL, files_gone = 0, recalled_at = COALESCE(recalled_at, now()) WHERE id = $1`,
			`DELETE FROM chat_message_file WHERE message_id = $1`, `DELETE FROM chat_reaction WHERE message_id = $1`,
			// Các tin trích dẫn nó cũng phải hiện "đã thu hồi" ở máy đang mở
			`UPDATE chat_message SET rev = nextval('chat_rev_seq') WHERE reply_to = $1`,
			`UPDATE chat_room SET pinned_id = NULL WHERE pinned_id = $1`} {
			if _, err := tx.Exec(ctx, q, id); err != nil {
				return err
			}
		}
		return nil
	})
}

// search tìm không dấu trong các phòng của mình.
func (s *Service) search(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	type hit struct {
		ID     int64     `json:"id"`
		RoomID int64     `json:"room_id"`
		By     int64     `json:"sender_id"`
		Sender string    `json:"sender_name"`
		Body   string    `json:"body"`
		At     time.Time `json:"created_at"`
		Where  string    `json:"room_name"`
	}
	if utf8.RuneCountInString(q) < 2 {
		platform.OK(w, []hit{})
		return nil
	}
	rows, err := s.DB.Query(r.Context(), `SELECT m.id, m.room_id, m.sender_id, COALESCE(NULLIF(e.full_name,''), u.username), left(m.body, 300), m.created_at,
		CASE r.kind WHEN 'DM' THEN 'Nhắn riêng' WHEN 'ASK' THEN 'Hộp thư ' || t.name ELSE t.name END
		FROM chat_message m JOIN chat_room r ON r.id = m.room_id LEFT JOIN chat_team t ON t.id = r.team_id
		JOIN sys_user u ON u.id = m.sender_id LEFT JOIN hr_employee e ON e.id = u.employee_id
		WHERE m.room_id IN (SELECT room_id FROM v_chat_room_user WHERE user_id = $1) AND ($3 = 0 OR m.room_id = $3)
		  AND m.recalled_at IS NULL AND f_unaccent(m.body) LIKE '%' || f_unaccent($2) || '%'
		ORDER BY m.id DESC LIMIT 50`, p.UserID, likeEscape(q), platform.QInt(r, "room", 0))
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[hit])
	if err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func likeEscape(s string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(s)
}
