package procurement

import (
	"context"

	"hrm-ops/internal/module"
	"hrm-ops/internal/rbac"
)

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"19"}, Routes: s.Routes, Badges: s.badges}
}

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	if !p.Can("1901", rbac.Approve) {
		return
	}
	args := []any{}
	where := "status='SUBMITTED' AND deleted_at IS NULL"
	if p.Scope("1901") == "DEPT" {
		args = append(args, p.DeptIDs(ctx, s.DB))
		where += " AND department_id=ANY($1::bigint[])"
	} else if p.Scope("1901") == "SELF" {
		if p.EmpID() != 0 {
			args = append(args, p.UserID, p.EmpID())
			where += " AND (created_by=$1 OR requester_employee_id=$2)"
		} else {
			args = append(args, p.UserID)
			where += " AND created_by=$1"
		}
	}
	var count int
	if s.DB.QueryRow(ctx, `SELECT count(*) FROM erp_purchase_request WHERE `+where, args...).Scan(&count) == nil {
		out["1901"] = count
	}
}
