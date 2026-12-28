package crm

import (
	"context"

	"hrm-ops/internal/module"
	"hrm-ops/internal/rbac"
)

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"18"}, Routes: s.Routes, Badges: s.badges}
}

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	if !p.Can("1802", rbac.View) {
		return
	}
	visible, args := visibility(ctx, p, s.DB, "1802", "o")
	var count int
	if s.DB.QueryRow(ctx, `SELECT count(*) FROM crm_activity a JOIN crm_opportunity o ON o.id=a.opportunity_id
		WHERE a.completed_at IS NULL AND a.due_at < now() + interval '24 hours' AND o.deleted_at IS NULL
		  AND o.stage NOT IN ('WON','LOST') AND `+visible,
		args...).Scan(&count) == nil && count > 0 {
		out["1802"] = count
	}
}
