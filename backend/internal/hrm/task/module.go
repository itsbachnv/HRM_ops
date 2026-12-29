package task

import (
	"context"

	"hrm-ops/internal/module"
	"hrm-ops/internal/rbac"
)

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"13"}, Routes: s.Routes, Badges: s.badges, Dashboard: s.dashboard, Cards: map[string]module.CardFinder{"TASK": s.cards}}
}

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	if p.EmployeeID == nil {
		return
	}
	var n int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM wk_task t JOIN wk_task_assignee a ON a.task_id = t.id
		WHERE a.employee_id = $1 AND t.deleted_at IS NULL AND t.status NOT IN ('DONE','CANCEL') AND a.status NOT IN ('DONE','CANCEL')
		  AND t.start_date <= current_date`, *p.EmployeeID).Scan(&n)
	out["1303"] = n
}

func (s *Service) dashboard(ctx context.Context, p *rbac.Principal, out map[string]any) {
	if p.EmployeeID == nil {
		return
	}
	var today, overdue int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FILTER (WHERE t.start_date <= current_date AND t.due_date >= current_date),
		count(*) FILTER (WHERE t.due_date < current_date)
		FROM wk_task t JOIN wk_task_assignee a ON a.task_id = t.id
		WHERE a.employee_id = $1 AND t.deleted_at IS NULL AND t.status NOT IN ('DONE','CANCEL') AND a.status NOT IN ('DONE','CANCEL')`, *p.EmployeeID).Scan(&today, &overdue)
	out["tasks_today"] = today
	out["tasks_overdue"] = overdue
}
