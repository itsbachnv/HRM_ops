package system

import (
	"context"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/auth"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// RegisterHooks: hook Meta CRUD của phân hệ Hệ thống.
func RegisterHooks() {
	registerParamHook()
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
				var was bool
				if err := tx.QueryRow(ctx, `SELECT `+sqlIsAdmin, id).Scan(&was); err != nil {
					return err
				}
				if will := slices.Contains(codes, "ADMIN"); will != was && !isAdmin(p) {
					return platform.Forbidden("Chỉ quản trị hệ thống thêm hoặc bớt được vai trò ADMIN")
				}
				if _, err := tx.Exec(ctx, `DELETE FROM sys_user_role WHERE user_id = $1::bigint`, id); err != nil {
					return err
				}
				if _, err := tx.Exec(ctx, `INSERT INTO sys_user_role (user_id, role_id) SELECT $1::bigint, id FROM sys_role WHERE code = ANY($2)`, id, codes); err != nil {
					return err
				}
				if was {
					if err := keepAdmin(ctx, tx); err != nil {
						return err
					}
				}
			}
			rbac.Invalidate()
			return nil
		},
	})
}
