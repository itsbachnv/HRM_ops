package vehicle

import (
	"context"

	"hrm-ops/internal/module"
	"hrm-ops/internal/rbac"
)

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"15"}, Routes: s.Routes, Badges: s.badges, Dashboard: s.dashboard, Cards: map[string]module.CardFinder{"TICKET": s.cards}}
}

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	if !p.Can("1502", rbac.View) {
		return
	}
	var n int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM vt_ticket WHERE status = 'REVIEW' AND deleted_at IS NULL`).Scan(&n)
	out["1502"] = n
	if p.Can("1505", rbac.Approve) {
		out["1505"] = n
	}
}

func (s *Service) dashboard(ctx context.Context, p *rbac.Principal, out map[string]any) {
	if !p.Can("1504", rbac.View) {
		return
	}
	var cnt int
	var tons, amount float64
	_ = s.DB.QueryRow(ctx, `SELECT count(*), COALESCE(sum(net_kg),0)/1000, COALESCE(sum(amount),0) FROM vt_ticket
		WHERE status = 'CONFIRMED' AND deleted_at IS NULL AND weigh_time::date = current_date`).Scan(&cnt, &tons, &amount)
	out["vehicles_today"] = map[string]any{"count": cnt, "tons": tons, "amount": amount}
}
