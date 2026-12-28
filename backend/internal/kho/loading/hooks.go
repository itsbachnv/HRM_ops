package loading

import (
	"context"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func registerHooks() {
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
}
