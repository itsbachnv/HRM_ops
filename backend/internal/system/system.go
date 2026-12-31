// Package system: danh mục tính năng (Ctrl+K), vai trò & phân quyền (1002), bật / tắt phân hệ (1008), khung trang chủ & badge.
package system

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct {
	DB      *pgxpool.Pool
	Modules []module.Module
	Replay  http.Handler // API các phân hệ, gọi trong máy chủ khi nạp sổ dự phòng (1010)
}

func (s *Service) Routes(r chi.Router) {
	r.Get("/features", platform.H(s.features))
	r.Get("/badges", platform.H(s.badges))
	r.Get("/dashboard", platform.H(s.dashboard))
	r.Get("/notifications", platform.H(s.notifications))
	r.Post("/notifications/{id}/read", platform.H(s.readNotification))
	r.Post("/notifications/read-all", platform.H(s.readAllNotifications))
	r.Get("/admin/modules", platform.H(s.modules))
	r.Put("/admin/modules", platform.H(s.saveModules))
	r.Get("/admin/roles", platform.H(s.roles))
	r.Post("/admin/roles", platform.H(s.createRole))
	r.Delete("/admin/roles/{id}", platform.H(s.deleteRole))
	r.Get("/admin/roles/{id}/perms", platform.H(s.rolePerms))
	r.Put("/admin/roles/{id}/perms", platform.H(s.saveRolePerms))
	r.Get("/admin/roles/{id}/members", platform.H(s.roleMembers))
	r.Put("/admin/roles/{id}/members", platform.H(s.saveRoleMembers))
	r.Get("/admin/book", platform.H(s.book))
	r.Get("/admin/book/jobs", platform.H(s.bookJobs))
	r.Post("/admin/book/jobs", platform.H(s.checkBook))
	r.Get("/admin/book/jobs/{id}", platform.H(s.bookJob))
	r.Post("/admin/book/jobs/{id}/run", platform.H(s.runBook))
	r.Get("/admin/perm-people", platform.H(s.permPeople))
	r.Get("/admin/users/{id}/perms", platform.H(s.userPerms))
	r.Put("/admin/users/{id}/perms", platform.H(s.saveUserPerms))
	r.Get("/employees/options", platform.H(s.employeeOptions))
	r.Get("/departments/options", platform.H(s.deptOptions))
}

// features: các tính năng người dùng có quyền xem, kèm phân hệ.
func (s *Service) features(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	rows, err := s.DB.Query(r.Context(), `SELECT f.code, f.module_code, g.code, g.name,
		CASE WHEN o.module_on THEN m.name ELSE 'Danh mục dùng chung' END, f.name, COALESCE(f.route,''), f.screen_type, f.sort
		FROM sys_feature f JOIN v_feature_on o ON o.code = f.code JOIN sys_module m ON m.code = f.module_code
		JOIN sys_module_group g ON g.code = CASE WHEN o.module_on THEN m.group_code ELSE 'SYS' END
		ORDER BY g.sort, m.sort, f.sort, f.code`)
	if err != nil {
		return err
	}
	defer rows.Close()
	type feat struct {
		Code       string `json:"code"`
		Module     string `json:"module_code"`
		Group      string `json:"group_code"`
		GroupName  string `json:"group_name"`
		ModuleName string `json:"module_name"`
		Name       string `json:"name"`
		Route      string `json:"route"`
		ScreenType string `json:"screen_type"`
		Sort       int    `json:"sort"`
		Ops        string `json:"ops"`
	}
	out := []feat{}
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	for rows.Next() {
		var f feat
		if err := rows.Scan(&f.Code, &f.Module, &f.Group, &f.GroupName, &f.ModuleName, &f.Name, &f.Route, &f.ScreenType, &f.Sort); err != nil {
			return err
		}
		if !p.Can(f.Code, rbac.View) {
			continue
		}
		if q != "" && !strings.Contains(f.Code, q) && !strings.Contains(platform.Unaccent(f.Name), platform.Unaccent(q)) {
			continue
		}
		f.Ops = p.Perms[f.Code].Ops()
		out = append(out, f)
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) roles(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.View); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT r.id, r.code, r.name, (SELECT count(*) FROM v_user_role ur WHERE ur.role_id = r.id) FROM sys_role r ORDER BY r.id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name string
		var n int
		if err := rows.Scan(&id, &code, &name, &n); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "code": code, "name": name, "user_count": n})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) createRole(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.Add); err != nil {
		return err
	}
	var in struct{ Code, Name string }
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Code = strings.ToUpper(strings.TrimSpace(in.Code))
	if in.Name = strings.TrimSpace(in.Name); in.Name == "" {
		return platform.BadRequest("Cần tên vai trò")
	}
	var id int64
	err := platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		if in.Code == "" {
			var err error
			if in.Code, err = meta.NextAutoCode(r.Context(), tx, "sys_role", "code", "VT", 2); err != nil {
				return err
			}
		}
		return tx.QueryRow(r.Context(), `INSERT INTO sys_role (code, name) VALUES ($1,$2) RETURNING id`, in.Code, in.Name).Scan(&id)
	})
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1002", "CREATE_ROLE", "sys_role", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"id": id})
	return nil
}

func (s *Service) deleteRole(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var code string
	if err := s.DB.QueryRow(r.Context(), `SELECT code FROM sys_role WHERE id = $1`, id).Scan(&code); err != nil {
		return err
	}
	if code == "ADMIN" {
		return platform.BadRequest("Không xóa được vai trò ADMIN")
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM sys_role WHERE id = $1`, id); err != nil {
		return err
	}
	rbac.Invalidate()
	platform.Audit(r.Context(), s.DB, p.UserID, "1002", "DELETE_ROLE", "sys_role", id, code, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

type permRow struct {
	FeatureCode string `json:"feature_code"`
	ModuleCode  string `json:"module_code"`
	ModuleName  string `json:"module_name"`
	Off         bool   `json:"off"` // phân hệ đang tắt: quyền vẫn giữ, chưa có hiệu lực
	Name        string `json:"name"`
	ScreenType  string `json:"screen_type"`
	V           bool   `json:"V"`
	A           bool   `json:"A"`
	E           bool   `json:"E"`
	D           bool   `json:"D"`
	P           bool   `json:"P"`
	X           bool   `json:"X"`
	Scope       string `json:"scope"`
}

func (s *Service) rolePerms(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	out, err := s.permRows(r.Context(), `(SELECT * FROM sys_role_feature WHERE role_id = $1)`, id)
	if err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

// permRows: mọi màn kèm quyền lấy từ src (bảng con có feature_code, can_*, data_scope).
func (s *Service) permRows(ctx context.Context, src string, id int64) ([]permRow, error) {
	rows, err := s.DB.Query(ctx, `SELECT f.code, f.module_code, m.name, f.name, f.screen_type,
		COALESCE(rf.can_view,false), COALESCE(rf.can_add,false), COALESCE(rf.can_edit,false), COALESCE(rf.can_delete,false),
		COALESCE(rf.can_approve,false), COALESCE(rf.can_export,false), COALESCE(rf.data_scope,'SELF'),
		NOT EXISTS (SELECT 1 FROM v_feature_on o WHERE o.code = f.code)
		FROM sys_feature f JOIN sys_module m ON m.code = f.module_code
		LEFT JOIN `+src+` rf ON rf.feature_code = f.code
		WHERE f.is_active ORDER BY m.sort, f.sort, f.code`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []permRow{}
	for rows.Next() {
		var x permRow
		if err := rows.Scan(&x.FeatureCode, &x.ModuleCode, &x.ModuleName, &x.Name, &x.ScreenType, &x.V, &x.A, &x.E, &x.D, &x.P, &x.X, &x.Scope, &x.Off); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

func (s *Service) saveRolePerms(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	code, err := s.guardRole(r.Context(), p, id)
	if err != nil {
		return err
	}
	if code == "ADMIN" {
		return platform.BadRequest("Nhóm ADMIN luôn có toàn quyền, không chỉnh được")
	}
	var in []permRow
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	err = platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(r.Context(), `DELETE FROM sys_role_feature WHERE role_id = $1`, id); err != nil {
			return err
		}
		for _, x := range in {
			if !(x.V || x.A || x.E || x.D || x.P || x.X) {
				continue
			}
			if x.Scope != "SELF" && x.Scope != "DEPT" && x.Scope != "ALL" {
				x.Scope = "SELF"
			}
			// Có bất kỳ thao tác nào thì phải xem được
			if _, err := tx.Exec(r.Context(), `INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
				VALUES ($1,$2,true,$3,$4,$5,$6,$7,$8)`, id, x.FeatureCode, x.A, x.E, x.D, x.P, x.X, x.Scope); err != nil {
				return err
			}
		}
		platform.Audit(r.Context(), tx, p.UserID, "1002", "SAVE_PERMS", "sys_role", id, nil, in, platform.ClientIP(r))
		return nil
	})
	if err != nil {
		return err
	}
	rbac.Invalidate()
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// notifications: thông báo cá nhân, không dùng quyền dữ liệu từ feature nguồn.
func (s *Service) notifications(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	rows, err := s.DB.Query(r.Context(), `SELECT id, type, severity, title, COALESCE(body,''), COALESCE(link,''),
		COALESCE(source_feature,''), COALESCE(source_type,''), source_id, is_read,
		to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM-DD HH24:MI')
		FROM sys_notification
		WHERE recipient_user_id=$1 AND is_read=false
		  AND (expires_at IS NULL OR expires_at > now())
		ORDER BY created_at DESC LIMIT 100`, p.UserID)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var sourceID *int64
		var typ, severity, title, body, link, feature, sourceType, created string
		var read bool
		if err := rows.Scan(&id, &typ, &severity, &title, &body, &link, &feature, &sourceType, &sourceID, &read, &created); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "type": typ, "severity": severity, "title": title, "body": body,
			"link": link, "source_feature": feature, "source_type": sourceType, "source_id": sourceID,
			"is_read": read, "created_at": created})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) readNotification(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE sys_notification SET is_read=true, read_at=now()
		WHERE id=$1 AND recipient_user_id=$2 AND is_read=false`, id, p.UserID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.NotFound("Thông báo không tồn tại")
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) readAllNotifications(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	_, err := s.DB.Exec(r.Context(), `UPDATE sys_notification SET is_read=true, read_at=now()
		WHERE recipient_user_id=$1 AND is_read=false`, p.UserID)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// employeeOptions: danh sách nhân viên trong phạm vi của tính năng (vd ?feature=1302&type=LOADER).
func (s *Service) employeeOptions(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	feature := r.URL.Query().Get("feature")
	if feature == "" || !p.Can(feature, rbac.View) {
		return platform.Forbidden("Không có quyền")
	}
	args := []any{}
	cond := p.ScopeSQL(r.Context(), s.DB, feature, "e.id", "e.dept_id", &args)
	sql := `SELECT e.id, e.emp_code, e.full_name, e.emp_type, e.dept_id, COALESCE(d.name,'') FROM hr_employee e
		LEFT JOIN hr_department d ON d.id = e.dept_id
		WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND ` + cond
	if t := r.URL.Query().Get("type"); t != "" {
		args = append(args, t)
		sql += " AND e.emp_type = $" + itoa(len(args))
	}
	if d := r.URL.Query().Get("dept_id"); d != "" {
		args = append(args, d)
		sql += ` AND e.dept_id IN (WITH RECURSIVE t AS (SELECT id FROM hr_department WHERE id = $` + itoa(len(args)) + `::bigint
			UNION SELECT c.id FROM hr_department c JOIN t ON c.parent_id = t.id) SELECT id FROM t)`
	}
	sql += " ORDER BY e.emp_code"
	rows, err := s.DB.Query(r.Context(), sql, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, typ, dname string
		var dept *int64
		if err := rows.Scan(&id, &code, &name, &typ, &dept, &dname); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "emp_code": code, "full_name": name, "emp_type": typ, "dept_id": dept, "dept_name": dname,
			"label": code + " – " + name})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) deptOptions(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	feature := r.URL.Query().Get("feature")
	if feature == "" || !p.Can(feature, rbac.View) {
		return platform.Forbidden("Không có quyền")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id, code, name, parent_id FROM hr_department WHERE deleted_at IS NULL ORDER BY code`)
	if err != nil {
		return err
	}
	defer rows.Close()
	allowed := map[int64]bool{}
	scope := p.Scope(feature)
	if scope == "DEPT" {
		for _, d := range p.DeptIDs(r.Context(), s.DB) {
			allowed[d] = true
		}
	}
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name string
		var parent *int64
		if err := rows.Scan(&id, &code, &name, &parent); err != nil {
			return err
		}
		if scope == "ALL" || allowed[id] || (scope == "SELF" && p.DeptID != nil && *p.DeptID == id) {
			out = append(out, map[string]any{"id": id, "code": code, "name": name, "parent_id": parent})
		}
	}
	platform.OK(w, out)
	return nil
}

func itoa(n int) string { return strconv.Itoa(n) }
