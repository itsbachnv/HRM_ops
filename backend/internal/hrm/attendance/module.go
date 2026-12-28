package attendance

import (
	"context"

	"hrm-ops/internal/module"
	"hrm-ops/internal/rbac"
)

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"11"}, Routes: s.Routes, Badges: s.badges, Dashboard: s.dashboard}
}

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	if !p.Can("1103", rbac.Approve) {
		return
	}
	args := []any{p.UserID}
	cond := p.ScopeSQL(ctx, s.DB, "1103", "a.employee_id", "e.dept_id", &args)
	var n int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM att_adjust_request a JOIN hr_employee e ON e.id = a.employee_id
		WHERE a.status = 'PENDING' AND a.created_by <> $1 AND `+cond, args...).Scan(&n)
	out["1103"] = n
}

func (s *Service) dashboard(ctx context.Context, p *rbac.Principal, out map[string]any) {
	if p.EmployeeID != nil {
		var st, ci, co *string
		_ = s.DB.QueryRow(ctx, `SELECT status, to_char(check_in,'HH24:MI'), to_char(check_out,'HH24:MI') FROM att_record WHERE employee_id = $1 AND work_date = current_date`,
			*p.EmployeeID).Scan(&st, &ci, &co)
		out["today_att"] = map[string]any{"status": st, "check_in": ci, "check_out": co}
	}
	if p.Can("1101", rbac.View) && p.Scope("1101") != "SELF" {
		args := []any{}
		cond := p.ScopeSQL(ctx, s.DB, "1101", "e.id", "e.dept_id", &args)
		var total, present, absent, notyet int
		_ = s.DB.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE a.status IN ('PRESENT','HALF')),
			count(*) FILTER (WHERE a.status IN ('ABSENT','LEAVE')), count(*) FILTER (WHERE a.id IS NULL)
			FROM hr_employee e LEFT JOIN att_record a ON a.employee_id = e.id AND a.work_date = current_date
			WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND `+cond, args...).Scan(&total, &present, &absent, &notyet)
		out["att_today"] = map[string]int{"total": total, "present": present, "absent": absent, "not_yet": notyet}
	}
}
