package task

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// cards: công việc gửi được vào tin nhắn, đúng những việc người gửi được xem.
func (s *Service) cards(ctx context.Context, p *rbac.Principal, q string, id int64) ([]module.Card, error) {
	if !p.Can("1302", rbac.View) && !p.Can("1303", rbac.View) {
		return nil, platform.Forbidden("Không có quyền xem công việc")
	}
	args := []any{id, q}
	rows, err := s.DB.Query(ctx, `SELECT t.id, t.task_no, t.title, to_char(t.due_date,'DD/MM/YYYY'),
		COALESCE((SELECT string_agg(e.full_name, ', ' ORDER BY e.full_name) FROM wk_task_assignee a JOIN hr_employee e ON e.id = a.employee_id WHERE a.task_id = t.id), '')
		FROM wk_task t WHERE t.deleted_at IS NULL AND `+s.visibleSQL(ctx, p, &args)+`
		  AND CASE WHEN $1::bigint > 0 THEN t.id = $1::bigint ELSE t.status IN ('NEW','DOING') AND f_unaccent(t.task_no || ' ' || t.title) LIKE '%' || f_unaccent($2::text) || '%' END
		ORDER BY t.id DESC LIMIT 20`, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (module.Card, error) {
		var no, due, who string
		c := module.Card{Kind: "TASK", Feature: "1303"}
		err := r.Scan(&c.ID, &no, &c.Title, &due, &who)
		c.Sub = module.Join("Việc "+no, "Hạn "+due, who)
		c.Name = c.Title
		c.Row("Mã", no)
		c.Row("Người làm", who)
		c.Row("Hạn", due)
		c.Link = fmt.Sprintf("/f/1303?task=%d", c.ID)
		return c, err
	})
}
