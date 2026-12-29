package chat

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func itoa(n int) string { return strconv.Itoa(n) }

type Team struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Icon       string `json:"icon"`
	Everyone   bool   `json:"everyone"`
	AutoRoleID *int64 `json:"auto_role_id"`
	AutoDeptID *int64 `json:"auto_dept_id"`
	AcceptAsk  bool   `json:"accept_ask"`
	LeadOnly   bool   `json:"lead_only"`
	Members    int    `json:"members"`
	Lead       bool   `json:"is_lead"`
}

var icons = map[string]bool{"users": true, "truck": true, "money": true, "people": true, "box": true, "admin": true, "tool": true, "shop": true}

// teams: danh sách đội để cài đặt. Quản trị (2102) thấy hết, trưởng đội thấy đội mình. Không kèm nội dung chat.
func (s *Service) teams(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	rows, err := s.DB.Query(r.Context(), `SELECT * FROM (SELECT t.id, t.name, t.icon, t.everyone, t.auto_role_id, t.auto_dept_id, t.accept_ask, t.lead_only,
		(SELECT count(*) FROM v_chat_team_member m WHERE m.team_id = t.id)::int,
		EXISTS (SELECT 1 FROM chat_team_member m WHERE m.team_id = t.id AND m.user_id = $1 AND m.is_lead) AS lead
		FROM chat_team t WHERE t.archived_at IS NULL ORDER BY t.sort, t.id) x WHERE $2 OR lead`, p.UserID, p.Can("2102", rbac.View))
	if err != nil {
		return err
	}
	ts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[Team])
	if err != nil {
		return err
	}
	type opt struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
	}
	opts := map[string][]opt{}
	for k, q := range map[string]string{"roles": `SELECT id, name FROM sys_role ORDER BY id`, "depts": `SELECT id, name FROM hr_department WHERE deleted_at IS NULL ORDER BY code`} {
		rows, err := s.DB.Query(r.Context(), q)
		if err != nil {
			return err
		}
		if opts[k], err = pgx.CollectRows(rows, pgx.RowToStructByPos[opt]); err != nil {
			return err
		}
	}
	platform.OK(w, map[string]any{"teams": ts, "roles": opts["roles"], "depts": opts["depts"]})
	return nil
}

// saveTeam: thêm / sửa đội. Đổi vai trò hay phòng ban tự lấy là đổi người đọc được tin, nên chỉ quyền 2102.
func (s *Service) saveTeam(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	isNew := r.Method == http.MethodPost
	op := byte(rbac.Edit)
	if isNew {
		op = rbac.Add
	}
	if err := p.Require("2102", op); err != nil {
		return err
	}
	var in Team
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.Name = strings.TrimSpace(in.Name); in.Name == "" || len([]rune(in.Name)) > 60 {
		return platform.BadRequest("Tên đội cần từ 1 đến 60 ký tự")
	}
	if !icons[in.Icon] {
		in.Icon = "users"
	}
	ctx := r.Context()
	var id int64
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if isNew {
			if err := tx.QueryRow(ctx, `INSERT INTO chat_team (name, icon, auto_role_id, auto_dept_id, accept_ask, lead_only, created_by)
				VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`, in.Name, in.Icon, in.AutoRoleID, in.AutoDeptID, in.AcceptAsk, in.LeadOnly, p.UserID).Scan(&id); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, `INSERT INTO chat_room (kind, team_id) VALUES ('TEAM',$1)`, id)
			return err
		}
		var err error
		if id, err = platform.PathInt(r, "id"); err != nil {
			return err
		}
		var old Team
		if err := tx.QueryRow(ctx, `SELECT name, auto_role_id, auto_dept_id, everyone FROM chat_team WHERE id = $1 AND archived_at IS NULL FOR UPDATE`, id).
			Scan(&old.Name, &old.AutoRoleID, &old.AutoDeptID, &old.Everyone); err != nil {
			return platform.NotFound("Đội không tồn tại")
		}
		if old.Everyone { // kênh toàn công ty: ai cũng là thành viên, không có hộp thư chung
			in.AcceptAsk, in.AutoRoleID, in.AutoDeptID = false, nil, nil
		}
		if _, err := tx.Exec(ctx, `UPDATE chat_team SET name = $2, icon = $3, auto_role_id = $4, auto_dept_id = $5, accept_ask = $6, lead_only = $7,
			updated_at = now(), updated_by = $8 WHERE id = $1`, id, in.Name, in.Icon, in.AutoRoleID, in.AutoDeptID, in.AcceptAsk, in.LeadOnly, p.UserID); err != nil {
			return err
		}
		if !same(old.AutoRoleID, in.AutoRoleID) || !same(old.AutoDeptID, in.AutoDeptID) {
			return s.teamNote(ctx, tx, id, displayName(p)+" đã đổi cách lấy thành viên của đội")
		}
		return nil
	})
	if err != nil {
		return err
	}
	in.ID = id
	platform.Audit(ctx, s.DB, p.UserID, "2102", map[bool]string{true: "CREATE", false: "UPDATE"}[isNew], "chat_team", id, nil, in, platform.ClientIP(r))
	s.teamChanged(ctx, id)
	platform.OK(w, map[string]any{"id": id})
	return nil
}

func same(a, b *int64) bool { return (a == nil && b == nil) || (a != nil && b != nil && *a == *b) }

// teamNote ghi một dòng hệ thống vào phòng nội bộ, để thành viên thấy ai vừa được đọc tin của đội.
func (s *Service) teamNote(ctx context.Context, tx pgx.Tx, team int64, text string) error {
	var room int64
	if err := tx.QueryRow(ctx, `SELECT id FROM chat_room WHERE kind = 'TEAM' AND team_id = $1 FOR UPDATE`, team).Scan(&room); err != nil {
		return err
	}
	_, err := insert(ctx, tx, room, draft{Body: text}, nil)
	return err
}

func (s *Service) teamChanged(ctx context.Context, team int64) {
	var room int64
	if s.DB.QueryRow(ctx, `SELECT id FROM chat_room WHERE kind = 'TEAM' AND team_id = $1`, team).Scan(&room) == nil {
		s.notify(ctx, room, Event{T: "room"})
	}
}

// archiveTeam giải tán đội: phòng nội bộ ẩn đi, người từng hỏi vẫn xem lại được. Không xóa tin.
func (s *Service) archiveTeam(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	if err := p.Require("2102", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE chat_team SET archived_at = now(), updated_by = $2 WHERE id = $1 AND archived_at IS NULL AND NOT everyone`, id, p.UserID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.BadRequest("Không giải tán được đội này")
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "2102", "ARCHIVE", "chat_team", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// manage: quyền 2102 Sửa, hoặc trưởng của chính đội đó.
func (s *Service) manage(r *http.Request, p *rbac.Principal) (int64, error) {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return 0, err
	}
	var name string
	var lead bool
	if err := s.DB.QueryRow(r.Context(), `SELECT name, EXISTS (SELECT 1 FROM chat_team_member m WHERE m.team_id = t.id AND m.user_id = $2 AND m.is_lead)
		FROM chat_team t WHERE id = $1 AND archived_at IS NULL`, id, p.UserID).Scan(&name, &lead); err != nil {
		return 0, platform.NotFound("Đội không tồn tại")
	}
	if !lead && !p.Can("2102", rbac.Edit) {
		return 0, platform.Forbidden("Chỉ trưởng đội và quản trị sửa được thành viên")
	}
	return id, nil
}

func (s *Service) members(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := s.manage(r, p)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT m.user_id, COALESCE(NULLIF(e.full_name,''), u.username), COALESCE(d.name,''), m.is_lead, m.auto
		FROM v_chat_team_member m JOIN sys_user u ON u.id = m.user_id LEFT JOIN hr_employee e ON e.id = u.employee_id
		LEFT JOIN hr_department d ON d.id = e.dept_id WHERE m.team_id = $1 ORDER BY m.is_lead DESC, 2`, id)
	if err != nil {
		return err
	}
	type member struct {
		ID   int64  `json:"id"`
		Name string `json:"name"`
		Dept string `json:"dept"`
		Lead bool   `json:"is_lead"`
		Auto bool   `json:"auto"` // tự lấy theo vai trò / phòng ban, không gỡ tay được
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[member])
	if err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) setMember(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := s.manage(r, p)
	if err != nil {
		return err
	}
	var in struct {
		UserID int64 `json:"user_id"`
		Lead   bool  `json:"is_lead"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	ctx := r.Context()
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var name string
		var was bool
		if err := tx.QueryRow(ctx, `SELECT COALESCE(NULLIF(e.full_name,''), u.username), EXISTS (SELECT 1 FROM v_chat_team_member m WHERE m.team_id = $2 AND m.user_id = u.id)
			FROM sys_user u LEFT JOIN hr_employee e ON e.id = u.employee_id WHERE u.id = $1 AND u.is_active`, in.UserID, id).Scan(&name, &was); err != nil {
			return platform.NotFound("Tài khoản không còn hoạt động")
		}
		if _, err := tx.Exec(ctx, `INSERT INTO chat_team_member (team_id, user_id, is_lead, added_by) VALUES ($1,$2,$3,$4)
			ON CONFLICT (team_id, user_id) DO UPDATE SET is_lead = EXCLUDED.is_lead`, id, in.UserID, in.Lead, p.UserID); err != nil {
			return err
		}
		if was {
			return nil
		}
		return s.teamNote(ctx, tx, id, displayName(p)+" đã thêm "+name+" vào đội")
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2102", "SET_MEMBER", "chat_team", id, nil, in, platform.ClientIP(r))
	s.teamChanged(ctx, id)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) removeMember(w http.ResponseWriter, r *http.Request, p *rbac.Principal) error {
	id, err := s.manage(r, p)
	if err != nil {
		return err
	}
	uid, err := platform.PathInt(r, "uid")
	if err != nil {
		return err
	}
	ctx := r.Context()
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `DELETE FROM chat_team_member WHERE team_id = $1 AND user_id = $2`, id, uid)
		if err != nil {
			return err
		}
		var still bool
		var name string
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM v_chat_team_member WHERE team_id = $1 AND user_id = $2),
			(SELECT COALESCE(NULLIF(e.full_name,''), u.username) FROM sys_user u LEFT JOIN hr_employee e ON e.id = u.employee_id WHERE u.id = $2)`, id, uid).Scan(&still, &name); err != nil {
			return err
		}
		if still {
			return platform.BadRequest("%s thuộc đội theo vai trò hoặc phòng ban, muốn gỡ thì đổi ở hồ sơ hoặc cài đặt đội", name)
		}
		if tag.RowsAffected() == 0 {
			return nil
		}
		return s.teamNote(ctx, tx, id, displayName(p)+" đã đưa "+name+" ra khỏi đội")
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2102", "REMOVE_MEMBER", "chat_team", id, nil, map[string]any{"user_id": uid}, platform.ClientIP(r))
	s.teamChanged(ctx, id)
	s.Hub.Send([]int64{uid}, Event{T: "list"})
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
