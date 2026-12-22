// Package hr: hook nghiệp vụ cho các màn Meta CRUD 10xx/12xx/14xx.
package hr

import (
	"context"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/auth"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func Register() {
	// 1201 – Hồ sơ nhân sự: tự sinh mã NV0001, kiểm tra quản lý, ngày nghỉ việc.
	meta.RegisterHook("1201", meta.Hook{
		BeforeSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, row meta.Row, in map[string]any, isNew bool) error {
			if isNew && row.String("emp_code") == "" {
				var n int
				if err := tx.QueryRow(ctx, `SELECT COALESCE(max(substring(emp_code from 3)::int), 0) + 1
					FROM hr_employee WHERE emp_code ~ '^NV\d{4}$'`).Scan(&n); err != nil {
					return err
				}
				row.Set("emp_code", fmt.Sprintf("NV%04d", n))
			}
			if row.String("status") == "LEFT" && row.String("leave_date") == "" {
				if _, sent := in["leave_date"]; sent || isNew {
					row.Set("leave_date", platform.Today().Format("2006-01-02"))
				}
			}
			if t := row.String("emp_type"); t == "DAILY" || t == "SEASONAL" || t == "LOADER" {
				if _, sent := in["salary_type"]; !sent && isNew {
					row.Set("salary_type", "DAY")
				}
			}
			return nil
		},
		AfterSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string, in map[string]any, isNew bool) error {
			var bad bool
			if err := tx.QueryRow(ctx, `SELECT manager_id IS NOT NULL AND manager_id = id FROM hr_employee WHERE id = $1::bigint`, id).Scan(&bad); err != nil {
				return err
			}
			if bad {
				return platform.BadRequest("Nhân viên không thể là quản lý trực tiếp của chính mình")
			}
			return nil
		},
	})

	// 1203 – Phòng ban: chống vòng lặp cha–con.
	meta.RegisterHook("1203", meta.Hook{
		AfterSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string, in map[string]any, isNew bool) error {
			var cyc bool
			err := tx.QueryRow(ctx, `WITH RECURSIVE up AS (
				SELECT parent_id, 1 AS lvl FROM hr_department WHERE id = $1::bigint
				UNION ALL SELECT d.parent_id, up.lvl + 1 FROM hr_department d JOIN up ON d.id = up.parent_id WHERE up.lvl < 50
			) SELECT EXISTS (SELECT 1 FROM up WHERE parent_id = $1::bigint)`, id).Scan(&cyc)
			if err != nil {
				return err
			}
			if cyc {
				return platform.BadRequest("Phòng ban cha không hợp lệ (tạo vòng lặp)")
			}
			return nil
		},
		BeforeDelete: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string) error {
			var n int
			_ = tx.QueryRow(ctx, `SELECT count(*) FROM hr_employee WHERE dept_id = $1::bigint AND deleted_at IS NULL AND status = 'ACTIVE'`, id).Scan(&n)
			if n > 0 {
				return platform.BadRequest("Phòng ban còn %d nhân viên đang làm, không xóa được", n)
			}
			return nil
		},
	})

	// 1402 – Đơn giá: không chồng khoảng hiệu lực.
	meta.RegisterHook("1402", meta.Hook{
		AfterSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string, in map[string]any, isNew bool) error {
			var n int
			err := tx.QueryRow(ctx, `SELECT count(*) FROM ld_rate a JOIN ld_rate b
				ON a.cargo_type_id = b.cargo_type_id AND a.direction = b.direction AND a.unit = b.unit AND a.id <> b.id
				WHERE a.id = $1::bigint AND b.deleted_at IS NULL
				  AND daterange(a.effective_from, a.effective_to, '[]') && daterange(b.effective_from, b.effective_to, '[]')`, id).Scan(&n)
			if err != nil {
				return err
			}
			if n > 0 {
				return platform.Conflict("Khoảng hiệu lực bị chồng với đơn giá khác cùng loại hàng / chiều / đơn vị")
			}
			return nil
		},
	})

	// 1001 – Người dùng: băm mật khẩu, gán vai trò.
	meta.RegisterHook("1001", meta.Hook{
		BeforeSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, row meta.Row, in map[string]any, isNew bool) error {
			pw, _ := in["password"].(string)
			if isNew && strings.TrimSpace(pw) == "" {
				return platform.BadRequest("Cần nhập mật khẩu cho tài khoản mới")
			}
			if pw != "" {
				if len(pw) < 6 {
					return platform.BadRequest("Mật khẩu tối thiểu 6 ký tự")
				}
				h, err := auth.HashPassword(pw)
				if err != nil {
					return err
				}
				row.Set("password_hash", h)
			}
			return nil
		},
		AfterSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string, in map[string]any, isNew bool) error {
			if pw, _ := in["password"].(string); pw != "" && !isNew {
				if _, err := tx.Exec(ctx, `UPDATE sys_user SET token_version = token_version + 1 WHERE id = $1::bigint`, id); err != nil {
					return err
				}
			}
			if raw, ok := in["role_codes"]; ok {
				var codes []string
				switch v := raw.(type) {
				case string:
					for _, c := range strings.Split(v, ",") {
						if c = strings.TrimSpace(c); c != "" {
							codes = append(codes, c)
						}
					}
				case []any:
					for _, c := range v {
						if s, ok := c.(string); ok && s != "" {
							codes = append(codes, s)
						}
					}
				}
				if !p.Can("1002", rbac.Edit) && !p.Can("1001", rbac.Edit) {
					return platform.Forbidden("Không có quyền gán vai trò")
				}
				if _, err := tx.Exec(ctx, `DELETE FROM sys_user_role WHERE user_id = $1::bigint`, id); err != nil {
					return err
				}
				if _, err := tx.Exec(ctx, `INSERT INTO sys_user_role (user_id, role_id) SELECT $1::bigint, id FROM sys_role WHERE code = ANY($2)`, id, codes); err != nil {
					return err
				}
			}
			rbac.Invalidate()
			return nil
		},
	})
}
