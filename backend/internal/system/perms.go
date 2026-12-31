package system

import (
	"context"
	"net/http"
	"slices"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// 1002 – thành viên của nhóm quyền và quyền riêng từng người.

func isAdmin(p *rbac.Principal) bool { return slices.Contains(p.Roles, "ADMIN") }

const sqlIsAdmin = `EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id WHERE ur.user_id = $1::bigint AND r.code = 'ADMIN')`

// guardRole: người không phải ADMIN không đụng được vào nhóm ADMIN và nhóm mình đang ở (tự nâng quyền).
func (s *Service) guardRole(ctx context.Context, p *rbac.Principal, id int64) (string, error) {
	var code string
	if err := s.DB.QueryRow(ctx, `SELECT code FROM sys_role WHERE id = $1`, id).Scan(&code); err != nil {
		return "", err
	}
	if !isAdmin(p) && (code == "ADMIN" || slices.Contains(p.Roles, code)) {
		return "", platform.Forbidden("Chỉ quản trị hệ thống sửa được nhóm ADMIN và nhóm của chính bạn")
	}
	return code, nil
}

// keepAdmin: hệ thống luôn còn ít nhất một tài khoản ADMIN đang dùng.
func keepAdmin(ctx context.Context, tx pgx.Tx) error {
	var n int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM sys_user u JOIN sys_user_role ur ON ur.user_id = u.id JOIN sys_role r ON r.id = ur.role_id WHERE r.code = 'ADMIN' AND u.is_active`).Scan(&n); err != nil {
		return err
	}
	if n == 0 {
		return platform.BadRequest("Phải còn ít nhất một tài khoản quản trị đang dùng")
	}
	return nil
}

type members struct {
	Users []int64 `json:"users"`
	Depts []int64 `json:"depts"`
}

func roleMembers(ctx context.Context, q platform.Querier, id int64) (members, error) {
	m := members{}
	err := q.QueryRow(ctx, `SELECT COALESCE((SELECT array_agg(user_id ORDER BY user_id) FROM sys_user_role WHERE role_id = $1), '{}'),
		COALESCE((SELECT array_agg(dept_id ORDER BY dept_id) FROM sys_dept_role WHERE role_id = $1), '{}')`, id).Scan(&m.Users, &m.Depts)
	return m, err
}

func (s *Service) roleMembers(w http.ResponseWriter, r *http.Request) error {
	if err := rbac.From(r.Context()).Require("1002", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	m, err := roleMembers(r.Context(), s.DB, id)
	if err != nil {
		return err
	}
	platform.OK(w, m)
	return nil
}

func (s *Service) saveRoleMembers(w http.ResponseWriter, r *http.Request) error {
	ctx, p := r.Context(), rbac.From(r.Context())
	if err := p.Require("1002", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in members
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	code, err := s.guardRole(ctx, p, id)
	if err != nil {
		return err
	}
	if code == "ADMIN" && len(in.Depts) > 0 {
		return platform.BadRequest("Nhóm ADMIN chỉ gán cho từng người, không gán cho cả phòng ban")
	}
	if !isAdmin(p) && slices.Contains(in.Users, p.UserID) {
		return platform.Forbidden("Không tự thêm mình vào nhóm quyền được")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		old, err := roleMembers(ctx, tx, id)
		if err != nil {
			return err
		}
		if !isAdmin(p) && p.DeptID != nil {
			var mine bool // phòng ban vừa thêm có chứa chính người sửa
			if err := tx.QueryRow(ctx, `WITH RECURSIVE t AS (SELECT id, parent_id FROM hr_department WHERE id = $1 UNION SELECT h.id, h.parent_id FROM hr_department h JOIN t ON h.id = t.parent_id)
				SELECT EXISTS (SELECT 1 FROM t WHERE id = ANY($2) AND id <> ALL($3))`, *p.DeptID, in.Depts, old.Depts).Scan(&mine); err != nil {
				return err
			}
			if mine {
				return platform.Forbidden("Không tự thêm phòng ban của mình vào nhóm quyền được")
			}
		}
		for _, q := range []struct {
			sql string
			ids []int64
		}{
			{`DELETE FROM sys_user_role WHERE role_id = $1 AND user_id <> ALL($2)`, in.Users},
			{`INSERT INTO sys_user_role (user_id, role_id) SELECT id, $1 FROM sys_user WHERE id = ANY($2) ON CONFLICT DO NOTHING`, in.Users},
			{`DELETE FROM sys_dept_role WHERE role_id = $1 AND dept_id <> ALL($2)`, in.Depts},
			{`INSERT INTO sys_dept_role (dept_id, role_id) SELECT id, $1 FROM hr_department WHERE id = ANY($2) AND deleted_at IS NULL ON CONFLICT DO NOTHING`, in.Depts},
		} {
			if q.ids == nil {
				q.ids = []int64{}
			}
			if _, err := tx.Exec(ctx, q.sql, id, q.ids); err != nil {
				return err
			}
		}
		if code == "ADMIN" {
			if err := keepAdmin(ctx, tx); err != nil {
				return err
			}
		}
		platform.Audit(ctx, tx, p.UserID, "1002", "SAVE_MEMBERS", "sys_role", id, old, in, platform.ClientIP(r))
		return nil
	})
	if err != nil {
		return err
	}
	rbac.Invalidate()
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// permPeople: mọi tài khoản để chọn ở 1002, kèm nhóm đang ở (cả nhóm nhờ phòng ban) và số màn có quyền riêng.
func (s *Service) permPeople(w http.ResponseWriter, r *http.Request) error {
	if err := rbac.From(r.Context()).Require("1002", rbac.View); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id, u.username, COALESCE(e.full_name, ''), COALESCE(d.name, ''), u.is_active,
		COALESCE((SELECT array_agg(r.name || CASE WHEN EXISTS (SELECT 1 FROM sys_user_role x WHERE x.user_id = u.id AND x.role_id = r.id) THEN '' ELSE ' (theo phòng ban)' END ORDER BY r.id)
		  FROM v_user_role ur JOIN sys_role r ON r.id = ur.role_id WHERE ur.user_id = u.id), '{}'),
		EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = 'ADMIN'),
		(SELECT count(*) FROM sys_user_feature f WHERE f.user_id = u.id)::int
		FROM sys_user u LEFT JOIN hr_employee e ON e.id = u.employee_id LEFT JOIN hr_department d ON d.id = e.dept_id
		ORDER BY u.is_active DESC, COALESCE(NULLIF(e.full_name, ''), u.username)`)
	if err != nil {
		return err
	}
	type person struct {
		ID       int64    `json:"id"`
		Username string   `json:"username"`
		Name     string   `json:"name"`
		Dept     string   `json:"dept"`
		Active   bool     `json:"active"`
		Groups   []string `json:"groups"`
		Admin    bool     `json:"admin"`
		Own      int      `json:"own"`
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[person])
	if err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

// ownPerm: quyền riêng một màn. null = theo nhóm, true = cấp thêm, false = chặn.
type ownPerm struct {
	FeatureCode string  `json:"feature_code"`
	V           *bool   `json:"V"`
	A           *bool   `json:"A"`
	E           *bool   `json:"E"`
	D           *bool   `json:"D"`
	P           *bool   `json:"P"`
	X           *bool   `json:"X"`
	Scope       *string `json:"scope"`
}

func (o ownPerm) ops() []*bool { return []*bool{o.V, o.A, o.E, o.D, o.P, o.X} }

func (o ownPerm) empty() bool {
	return o.Scope == nil && !slices.ContainsFunc(o.ops(), func(b *bool) bool { return b != nil })
}

func ownPerms(ctx context.Context, q platform.Querier, uid int64) ([]ownPerm, error) {
	rows, err := q.Query(ctx, `SELECT feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope FROM sys_user_feature WHERE user_id = $1 ORDER BY 1`, uid)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[ownPerm])
}

// userPerms: quyền theo nhóm (group) và quyền riêng (own) của một người trên mọi màn.
func (s *Service) userPerms(w http.ResponseWriter, r *http.Request) error {
	if err := rbac.From(r.Context()).Require("1002", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	group, err := s.permRows(r.Context(), `(SELECT * FROM v_user_role_perm WHERE user_id = $1)`, id)
	if err != nil {
		return err
	}
	own, err := ownPerms(r.Context(), s.DB, id)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"group": group, "own": own})
	return nil
}

func (s *Service) saveUserPerms(w http.ResponseWriter, r *http.Request) error {
	ctx, p := r.Context(), rbac.From(r.Context())
	if err := p.Require("1002", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in []ownPerm
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if id == p.UserID {
		return platform.Forbidden("Không tự sửa quyền riêng của mình được")
	}
	var admin bool
	if err := s.DB.QueryRow(ctx, `SELECT `+sqlIsAdmin, id).Scan(&admin); err != nil {
		return err
	}
	if admin {
		return platform.BadRequest("Người thuộc nhóm ADMIN luôn có toàn quyền, không đặt quyền riêng")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		old, err := ownPerms(ctx, tx, id)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM sys_user_feature WHERE user_id = $1`, id); err != nil {
			return err
		}
		for _, x := range in {
			if x.empty() {
				continue
			}
			if x.Scope != nil && !slices.Contains([]string{"SELF", "DEPT", "ALL"}, *x.Scope) {
				return platform.BadRequest("Phạm vi không hợp lệ ở màn %s", x.FeatureCode)
			}
			// Người không phải ADMIN chỉ cấp thêm được thao tác mà mình đang có
			if !isAdmin(p) {
				for i, op := range []byte{rbac.View, rbac.Add, rbac.Edit, rbac.Delete, rbac.Approve, rbac.Export} {
					if b := x.ops()[i]; b != nil && *b && !p.Can(x.FeatureCode, op) && !had(old, x.FeatureCode, i) {
						return platform.Forbidden("Bạn chỉ cấp được quyền mà mình đang có (màn %s)", x.FeatureCode)
					}
				}
			}
			if _, err := tx.Exec(ctx, `INSERT INTO sys_user_feature (user_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, id, x.FeatureCode, x.V, x.A, x.E, x.D, x.P, x.X, x.Scope); err != nil {
				return err
			}
		}
		platform.Audit(ctx, tx, p.UserID, "1002", "SAVE_USER_PERMS", "sys_user", id, old, in, platform.ClientIP(r))
		return nil
	})
	if err != nil {
		return err
	}
	rbac.Invalidate()
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// had: quyền riêng này đã được cấp từ trước, lưu lại không tính là cấp mới.
func had(old []ownPerm, code string, i int) bool {
	return slices.ContainsFunc(old, func(o ownPerm) bool {
		b := o.ops()[i]
		return o.FeatureCode == code && b != nil && *b
	})
}
