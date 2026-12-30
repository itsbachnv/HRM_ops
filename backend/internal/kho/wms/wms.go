// Package wms: phân hệ 17 — kho: mặt hàng, vị trí, nhập / xuất / chuyển, kiểm kê, tồn và sổ biến động.
//
// Nghiệp vụ theo đặc tả specs/WMS của nfactory-web, nhánh fix/wms-layout-stocktake. Tồn thật nằm ở wh_lot; chỉ post.go được sửa wh_lot, và lần nào cũng ghi wh_move.
package wms

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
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
	return module.Module{Codes: []string{"17"}, Routes: s.routes, Badges: s.badges}
}

func (s *Service) routes(r chi.Router) {
	h := platform.H
	r.Get("/wms/link", h(s.wmsLink))
	r.Get("/wh/config", h(s.config))
	r.Get("/wh/scan", h(s.scan))
	r.Get("/wh/items", h(s.items))
	r.Post("/wh/items", h(s.saveItem))
	r.Put("/wh/items/{id}", h(s.saveItem))
	r.Delete("/wh/items/{id}", h(s.deleteItem))
	r.Get("/wh/items/template", h(s.itemTemplate))
	r.Post("/wh/items/import", h(s.importItems))
	r.Get("/wh/sites", h(s.sites))
	r.Post("/wh/sites", h(s.saveSite))
	r.Put("/wh/sites/{id}", h(s.saveSite))
	r.Delete("/wh/sites/{id}", h(s.deleteSite))
	r.Get("/wh/sites/{id}/units", h(s.unitTree))
	r.Post("/wh/units", h(s.saveUnit))
	r.Put("/wh/units/{id}", h(s.saveUnit))
	r.Post("/wh/units/{id}/copy", h(s.copyRack))
	r.Delete("/wh/units/{id}", h(s.deleteUnit))
	r.Get("/wh/layouts/{id}", h(s.layout))
	r.Put("/wh/layouts/{id}", h(s.saveLayout))
	r.Delete("/wh/layouts/{id}", h(s.resetLayout))
	r.Get("/wh/stock", h(s.stock))
	r.Get("/wh/lots", h(s.lots))
	r.Get("/wh/moves", h(s.moves))
	r.Get("/wh/stock/template", h(s.stockTemplate))
	r.Post("/wh/stock/import", h(s.importStock))
	r.Get("/wh/docs", h(s.docs))
	r.Post("/wh/docs", h(s.saveDoc))
	r.Post("/wh/docs/step", h(s.stepDocs))
	r.Get("/wh/docs/{id}", h(s.doc))
	r.Put("/wh/docs/{id}", h(s.saveDoc))
	r.Delete("/wh/docs/{id}", h(s.deleteDoc))
	r.Get("/wh/counts", h(s.counts))
	r.Post("/wh/counts", h(s.saveCount))
	r.Post("/wh/counts/finish", h(s.finishCounts))
	r.Get("/wh/counts/{id}", h(s.count))
	r.Put("/wh/counts/{id}", h(s.saveCount))
	r.Delete("/wh/counts/{id}", h(s.deleteCount))
	r.Post("/wh/counts/{id}/places", h(s.countPlaces))
	r.Post("/wh/counts/{id}/marks", h(s.countMarks))
	r.Post("/wh/counts/{id}/lines", h(s.countExtra))
	r.Delete("/wh/counts/{id}/lines/{line}", h(s.dropExtra))
	r.Get("/wh/counts/{id}/diff", h(s.countDiff))
	r.Post("/wh/putaway", h(s.planPutaway))
	r.Post("/wh/allot", h(s.planAllot))
}

// codeOf: mã màn của từng loại phiếu.
var codeOf = map[string]string{"IN": "1712", "OUT": "1713", "MOVE": "1714"}

// need: số liệu kho là của toàn công ty, phạm vi hẹp hơn ALL thì không dùng được.
func need(r *http.Request, code string, op byte) (*rbac.Principal, error) {
	p := rbac.From(r.Context())
	if err := p.Require(code, op); err != nil {
		return nil, err
	}
	if p.Scope(code) != "ALL" {
		return nil, platform.Forbidden("Màn %s cần phạm vi ALL (màn 1002)", code)
	}
	return p, nil
}

// needAny: danh mục dùng chung, ai vào được một màn kho bất kỳ thì đọc được.
func needAny(r *http.Request, codes ...string) (*rbac.Principal, error) {
	if len(codes) == 0 {
		codes = []string{"1711", "1712", "1713", "1714", "1715", "1716", "1717", "1718", "1719"}
	}
	for _, c := range codes {
		if p, err := need(r, c, rbac.View); err == nil {
			return p, nil
		}
	}
	return nil, platform.Forbidden("Không có quyền xem kho")
}

// list trả kết quả một câu SQL thành mảng JSON (tên cột là tên trường).
func list(ctx context.Context, q platform.Querier, sql string, args ...any) (json.RawMessage, error) {
	var b []byte
	err := q.QueryRow(ctx, `SELECT COALESCE(jsonb_agg(to_jsonb(t)), '[]') FROM (`+sql+`) t`, args...).Scan(&b)
	return b, err
}

func one(ctx context.Context, q platform.Querier, sql string, args ...any) (json.RawMessage, error) {
	var b []byte
	err := q.QueryRow(ctx, `SELECT to_jsonb(t) FROM (`+sql+`) t`, args...).Scan(&b)
	return b, err
}

func (s *Service) reply(w http.ResponseWriter, r *http.Request, sql string, args ...any) error {
	b, err := list(r.Context(), s.DB, sql, args...)
	if err == nil {
		platform.OK(w, b)
	}
	return err
}

func clean(v *string, max int, label string) error {
	*v = strings.TrimSpace(*v)
	if len([]rune(*v)) > max {
		return platform.BadRequest("%s tối đa %d ký tự", label, max)
	}
	return nil
}

func in(v string, all ...string) bool {
	for _, x := range all {
		if v == x {
			return true
		}
	}
	return false
}

func (s *Service) audit(r *http.Request, q platform.Querier, p *rbac.Principal, code, action, entity string, id any, data any) {
	platform.Audit(r.Context(), q, p.UserID, code, action, entity, id, nil, data, platform.ClientIP(r))
}

func (s *Service) wmsLink(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1701", rbac.View); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"url": platform.Param(r.Context(), s.DB, "WMS_URL", s.WMSURL)})
	return nil
}

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	for kind, code := range codeOf {
		if p.Can(code, rbac.Approve) && p.Scope(code) == "ALL" {
			var n int
			if s.DB.QueryRow(ctx, `SELECT count(*) FROM wh_doc WHERE kind = $1 AND status IN ('PENDING','READY')`, kind).Scan(&n) == nil && n > 0 {
				out[code] = n
			}
		}
	}
}

// lock: mọi việc đổi tồn đi tuần tự, nên không thể xuất hai lần cùng một lô.
func lock(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(1717)`)
	return err
}

func readModes(ctx context.Context, q platform.Querier) modes {
	get := func(code, def string, all ...string) string {
		if v := strings.ToUpper(strings.TrimSpace(platform.Param(ctx, q, code, def))); in(v, all...) {
			return v
		}
		return def
	}
	return modes{get("WH_CAP_VOLUME", "BLOCK", "OFF", "WARN", "BLOCK"), get("WH_CAP_WEIGHT", "BLOCK", "OFF", "WARN", "BLOCK"), get("WH_CAP_SIZE", "BLOCK", "OFF", "WARN", "BLOCK"),
		get("WH_CAP_STRUCT", "BLOCK", "OFF", "WARN", "BLOCK"), get("WH_ISSUE_ORDER", "WARN", "OFF", "WARN", "BLOCK"), get("WH_CODE_SOURCE", "SUPPLIER", "SUPPLIER", "INTERNAL")}
}

// config: cấu hình và danh mục dùng chung cho các màn kho.
func (s *Service) config(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r); err != nil {
		return err
	}
	b, err := one(r.Context(), s.DB, `SELECT
		(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'name',full_name) ORDER BY full_name),'[]') FROM hr_employee WHERE deleted_at IS NULL AND status <> 'LEFT') AS people,
		(SELECT COALESCE(jsonb_agg(DISTINCT category),'[]') FROM wh_item WHERE category IS NOT NULL) AS categories,
		(SELECT COALESCE(jsonb_agg(DISTINCT unit),'[]') FROM wh_item) AS units,
		(SELECT COALESCE(jsonb_agg(partner),'[]') FROM (SELECT partner FROM wh_doc WHERE partner IS NOT NULL GROUP BY 1 ORDER BY max(id) DESC LIMIT 100) x) AS partners`)
	if err != nil {
		return err
	}
	m := readModes(r.Context(), s.DB)
	platform.OK(w, map[string]any{"lists": b, "volume": m.Volume, "weight": m.Weight, "size": m.Size, "order": m.Order, "source": m.Source})
	return nil
}
