// Package wms: phân hệ 17 — liên kết hệ thống kho hiện có.
package wms

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct {
	DB     *pgxpool.Pool
	WMSURL string
}

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"17"}, Routes: func(r chi.Router) { r.Get("/wms/link", platform.H(s.wmsLink)) }}
}

func (s *Service) wmsLink(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1701", rbac.View); err != nil {
		return err
	}
	u := platform.Param(r.Context(), s.DB, "WMS_URL", s.WMSURL)
	platform.OK(w, map[string]any{"url": u})
	return nil
}
