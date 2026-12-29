package chat

import (
	"context"
	"fmt"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/push"
	"hrm-ops/internal/rbac"
)

// cards: tìm chuyến hàng / phiếu cân / công việc để gửi vào tin nhắn. Chỉ trả bản ghi người gửi được xem.
func (s *Service) cards(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	find := s.Cards[r.URL.Query().Get("kind")]
	if find == nil {
		return platform.BadRequest("Loại thẻ không hợp lệ")
	}
	l, err := find(r.Context(), p, likeEscape(strings.TrimSpace(r.URL.Query().Get("q"))), 0)
	if err != nil {
		return err
	}
	if l == nil {
		l = []module.Card{}
	}
	platform.OK(w, l)
	return nil
}

func (s *Service) loadCard(ctx context.Context, p *rbac.Principal, kind string, id int64) (*module.Card, error) {
	find := s.Cards[kind]
	if find == nil || id <= 0 {
		return nil, platform.BadRequest("Loại thẻ không hợp lệ")
	}
	l, err := find(ctx, p, "", id)
	if err != nil {
		return nil, err
	}
	if len(l) == 0 {
		return nil, platform.NotFound("Không tìm thấy bản ghi, hoặc bạn không có quyền xem")
	}
	return &l[0], nil
}

// source đọc tin gốc: người gọi phải ở trong phòng và tin chưa thu hồi.
func (s *Service) source(ctx context.Context, p *rbac.Principal, msg int64) (int64, error) {
	var room int64
	if err := s.DB.QueryRow(ctx, `SELECT m.room_id FROM chat_message m JOIN v_chat_room_user v ON v.room_id = m.room_id AND v.user_id = $2
		WHERE m.id = $1 AND m.sender_id IS NOT NULL AND m.recalled_at IS NULL`, msg, p.UserID).Scan(&room); err != nil {
		if err == pgx.ErrNoRows {
			return 0, platform.NotFound("Tin nhắn không còn")
		}
		return 0, err
	}
	return room, nil
}

// forward gửi nguyên nội dung một tin sang đội / người / phòng khác.
func (s *Service) forward(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		UserID    int64  `json:"user_id"`
		TeamID    int64  `json:"team_id"`
		ClientKey string `json:"client_key"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	ctx := r.Context()
	if _, err := s.source(ctx, p, id); err != nil {
		return err
	}
	room, err := s.openRoom(ctx, p, in.UserID, in.TeamID)
	if err != nil {
		return err
	}
	m, err := s.post(ctx, p, room, draft{ClientKey: in.ClientKey, Forward: id})
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"room_id": room, "message": m})
	return nil
}

var imageExt = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".webp": true, ".gif": true}

// tickets đưa ảnh trong tin vào soát phiếu cân (1502).
func (s *Service) tickets(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	if err := p.Require("1501", rbac.Add); err != nil {
		return err
	}
	var in struct {
		FileID int64 `json:"file_id"` // 0 = mọi ảnh trong tin
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	ctx := r.Context()
	room, err := s.source(ctx, p, id)
	if err != nil {
		return err
	}
	var n int
	var dup string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		// Khóa phòng: hai người cùng bấm thì người sau nhận báo trùng
		if _, err := getAccess(ctx, tx, room, p.UserID, true); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT f.id, f.path FROM chat_message_file mf JOIN sys_file f ON f.id = mf.file_id WHERE mf.message_id = $1 ORDER BY mf.sort`, id)
		if err != nil {
			return err
		}
		var ids []int64
		var fid int64
		var path string
		if _, err := pgx.ForEachRow(rows, []any{&fid, &path}, func() error {
			if imageExt[strings.ToLower(filepath.Ext(path))] && (in.FileID == 0 || in.FileID == fid) {
				ids = append(ids, fid)
			}
			return nil
		}); err != nil {
			return err
		}
		if len(ids) == 0 {
			return platform.BadRequest("Tin này không có ảnh")
		}
		if n, dup, err = s.ToTickets(ctx, p, ids); err != nil {
			return err
		}
		if n == 0 {
			return platform.Conflict("%s", dup)
		}
		_, err = insert(ctx, tx, room, draft{Body: fmt.Sprintf("%s đã đưa %d ảnh vào soát phiếu cân", displayName(p), n)}, nil)
		return err
	})
	if err != nil {
		return err
	}
	s.notify(ctx, room, Event{T: "room"})
	platform.Audit(ctx, s.DB, p.UserID, "1501", "UPLOAD", "vt_upload", "", nil, map[string]any{"count": n, "chat_message": id}, platform.ClientIP(r))
	platform.OK(w, map[string]any{"created": n, "duplicate": dup})
	return nil
}

// pushNew báo cho người trong phòng, trừ người gửi, người tắt báo, máy đang mở app và người vừa thao tác ở máy khác.
func (s *Service) pushNew(ctx context.Context, p *rbac.Principal, room int64, m *Message) {
	if s.Push == nil {
		return
	}
	rows, err := s.DB.Query(ctx, `SELECT v.user_id, r.kind, COALESCE(t.name,''), COALESCE(v.user_id = r.asker_id, false)
		FROM v_chat_room_user v JOIN chat_room r ON r.id = v.room_id LEFT JOIN chat_team t ON t.id = r.team_id
		LEFT JOIN chat_read rd ON rd.room_id = r.id AND rd.user_id = v.user_id
		WHERE v.room_id = $1 AND v.user_id <> $2 AND NOT COALESCE(rd.muted, false)
		  AND (r.kind <> 'ASK' OR r.assignee_id IS NULL OR v.user_id IN (r.assignee_id, r.asker_id))
		  AND EXISTS (SELECT 1 FROM sys_push_sub s WHERE s.user_id = v.user_id)
		  AND EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_role_feature f ON f.role_id = ur.role_id WHERE ur.user_id = v.user_id AND f.feature_code = '2101' AND f.can_view)`, room, p.UserID)
	if err != nil {
		return
	}
	type to struct {
		User       int64
		Kind, Team string
		Asker      bool
	}
	l, err := pgx.CollectRows(rows, pgx.RowToStructByPos[to])
	if err != nil || len(l) == 0 {
		return
	}
	body := "Có tin nhắn mới"
	if platform.Param(ctx, s.DB, "CHAT_PUSH_TEXT", "0") == "1" {
		body = summary(m)
	}
	for _, x := range l {
		skip, busy := s.Hub.watching(x.User)
		if busy {
			continue
		}
		title := displayName(p)
		if x.Asker { // người hỏi chỉ cần biết đội nào trả lời
			title = x.Team
		} else if x.Kind != "DM" {
			title = x.Team + " · " + title
		}
		s.Push.Send(x.User, skip, push.Note{Title: title, Body: body, URL: fmt.Sprintf("/f/2101?r=%d", room), Tag: fmt.Sprintf("room-%d", room)})
	}
}

// boldMark: dấu *…* người dùng gõ để in đậm; cùng quy tắc với richText ở giao diện.
var boldMark = regexp.MustCompile(`(^|[\s(])\*([^\s*](?:[^*\n]*[^\s*])?)\*`)

// files: ảnh hoặc tệp đã gửi trong phòng, mới nhất trước; tin đã thu hồi thì không còn.
func (s *Service) files(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	if _, err := getAccess(ctx, s.DB, id, p.UserID, false); err != nil {
		return err
	}
	const page = 30
	rows, err := s.DB.Query(ctx, `SELECT f.id, f.name, f.mime, f.size_bytes, m.id, m.created_at, COALESCE(NULLIF(e.full_name,''), u.username)
		FROM chat_message m JOIN chat_message_file mf ON mf.message_id = m.id JOIN sys_file f ON f.id = mf.file_id
		JOIN sys_user u ON u.id = m.sender_id LEFT JOIN hr_employee e ON e.id = u.employee_id
		WHERE m.room_id = $1 AND m.recalled_at IS NULL AND (f.name ~* '\.(jpe?g|png|webp|gif)$') = $2
		ORDER BY m.id DESC, mf.sort LIMIT $3 OFFSET $4`, id, r.URL.Query().Get("kind") != "file", page+1, max(0, platform.QInt(r, "offset", 0)))
	if err != nil {
		return err
	}
	type item struct {
		FileRef
		MessageID int64     `json:"message_id"`
		At        time.Time `json:"created_at"`
		Sender    string    `json:"sender_name"`
	}
	l, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (x item, err error) {
		err = r.Scan(&x.ID, &x.Name, &x.Mime, &x.Size, &x.MessageID, &x.At, &x.Sender)
		return
	})
	if err != nil {
		return err
	}
	more := len(l) > page
	if more {
		l = l[:page]
	}
	platform.OK(w, map[string]any{"files": l, "more": more})
	return nil
}

// summary: một dòng tóm tắt tin, không quá 140 ký tự.
func summary(m *Message) string {
	s := strings.Join(strings.Fields(boldMark.ReplaceAllString(m.Body, "$1$2")), " ")
	switch {
	case s != "":
	case m.Card != nil:
		s = m.Card.Title
	case len(m.Files) > 0:
		s = "[Tệp đính kèm]"
	}
	if r := []rune(s); len(r) > 140 {
		s = string(r[:139]) + "…"
	}
	return s
}
