// Package people: phân hệ 12 Nhân sự — hook Meta CRUD 12xx và cảnh báo nhân sự.
package people

import (
	"context"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func registerHooks() {
	// 1201 – Hồ sơ nhân sự: kiểm tra quản lý, ngày nghỉ việc; tự tạo tài khoản khi thêm, khóa khi nghỉ.
	meta.RegisterHook("1201", meta.Hook{
		BeforeSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, row meta.Row, in map[string]any, isNew bool) error {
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
			var empID int64
			var empType, status string
			if err := tx.QueryRow(ctx, `SELECT id, COALESCE(emp_type, ''), status FROM hr_employee WHERE id = $1::bigint`, id).Scan(&empID, &empType, &status); err != nil {
				return err
			}
			if status == "LEFT" {
				return lockAccounts(ctx, tx, id)
			}
			// Thời vụ thường không dùng app: tạo sau bằng nút "Tạo tài khoản" nếu cần
			if x := meta.ExtrasFrom(ctx); isNew && empType != "SEASONAL" && !x.Preview {
				a, err := createAccount(ctx, tx, p.UserID, empID)
				if err != nil {
					return err
				}
				if a != nil {
					x.Add("accounts", a)
				}
			}
			return nil
		},
		BeforeDelete: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string) error {
			return lockAccounts(ctx, tx, id)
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
}
