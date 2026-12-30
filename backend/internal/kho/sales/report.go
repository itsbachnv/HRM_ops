package sales

import (
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/kho/wms"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// ===== 2011 Bảo hành =====

func (s *Service) warranty(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	if err := rbac.From(ctx).Require("2011", rbac.View); err != nil {
		return err
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if len([]rune(q)) < 3 {
		return platform.BadRequest("Gõ ít nhất 3 ký tự")
	}
	like := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q) + "%"
	b, err := wms.List(ctx, s.DB, `WITH x AS (
			SELECT l.id AS line_id, l.name, l.warranty_months, s.sale_date AS sold_on, unnest(l.serials) AS serial, s.id AS sale_id, s.kind, s.code, c.name AS customer, c.phone FROM sl_sale_line l JOIN sl_sale s ON s.id = l.sale_id LEFT JOIN crm_customer c ON c.id = s.customer_id WHERE s.kind = 'POS' AND s.status = 'DONE'
			UNION ALL SELECT l.id, l.name, l.warranty_months, d.deliver_on, unnest(g.serials), s.id, s.kind, s.code, c.name, c.phone FROM sl_delivery_line g JOIN sl_delivery d ON d.id = g.delivery_id JOIN sl_sale_line l ON l.id = g.line_id JOIN sl_sale s ON s.id = l.sale_id LEFT JOIN crm_customer c ON c.id = s.customer_id)
		SELECT x.*, (x.sold_on + make_interval(months => x.warranty_months))::date AS until, EXISTS (SELECT 1 FROM sl_return_line r WHERE r.line_id = x.line_id AND x.serial = ANY(r.serials)) AS returned
		FROM x WHERE serial ILIKE $1 OR code ILIKE $1 OR phone ILIKE $1 OR customer ILIKE $1 ORDER BY sold_on DESC, serial LIMIT 200`, like)
	if err == nil {
		platform.OK(w, b)
	}
	return err
}

// ===== 2008 Báo cáo =====

// facts: mỗi dòng là một lần hàng ra (hoặc trả lại, số âm). rev đã trừ giảm giá, gồm VAT, chia theo tỷ lệ tiền hàng.
const facts = `WITH f AS (
	SELECT s.sale_date AS d, s.id AS sale_id, s.shop_id, s.created_by, l.sku_id, l.qty*l.factor AS qty, l.amount*s.total/NULLIF(s.gross,0) AS rev FROM sl_sale s JOIN sl_sale_line l ON l.sale_id = s.id WHERE s.kind = 'POS' AND s.status = 'DONE'
	UNION ALL SELECT d.deliver_on, s.id, s.shop_id, s.created_by, l.sku_id, g.qty*l.factor, g.qty*l.price*s.total/NULLIF(s.gross,0) FROM sl_delivery d JOIN sl_sale s ON s.id = d.sale_id JOIN sl_delivery_line g ON g.delivery_id = d.id JOIN sl_sale_line l ON l.id = g.line_id
	UNION ALL SELECT x.return_on, s.id, s.shop_id, s.created_by, l.sku_id, -g.qty*l.factor, -g.qty*l.price*s.total/NULLIF(s.gross,0) FROM sl_return x JOIN sl_sale s ON s.id = x.sale_id JOIN sl_return_line g ON g.return_id = x.id JOIN sl_sale_line l ON l.id = g.line_id
), p AS (SELECT * FROM f WHERE d BETWEEN $1 AND $2 AND ($3 = 0 OR shop_id = $3)) `

func (s *Service) report(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2008", rbac.View); err != nil {
		return err
	}
	from, to, err := qRange(r)
	if err != nil {
		return err
	}
	shop := platform.QInt(r, "shop_id", 0)
	byProduct := facts + `SELECT q.code, q.name || CASE WHEN k.name <> '' THEN ', ' || k.name ELSE '' END AS name, COALESCE(q.category,'') AS category, q.unit, sum(p.qty) AS qty, round(sum(COALESCE(p.rev,0))) AS rev, count(DISTINCT p.sale_id) AS bills
		FROM p JOIN sl_sku k ON k.id = p.sku_id JOIN sl_product q ON q.id = k.product_id GROUP BY q.id, k.id ORDER BY rev DESC, q.code`
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("2008", rbac.Export); err != nil {
			return err
		}
		rows, err := s.DB.Query(ctx, `SELECT code, name, category, unit, qty::float8, rev::float8, bills FROM (`+byProduct+`) t`, from, to, shop)
		if err != nil {
			return err
		}
		x, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) ([]any, error) { return r.Values() })
		if err != nil {
			return err
		}
		platform.Audit(ctx, s.DB, p.UserID, "2008", "EXPORT", "sl_sale", from.Format("2006-01-02"), nil, nil, platform.ClientIP(r))
		return meta.WriteXLSX(w, "Bao-cao-ban-hang-"+from.Format("20060102")+"-"+to.Format("20060102")+".xlsx", "Theo mat hang", []string{"Mã hàng", "Mặt hàng", "Nhóm", "Đơn vị", "Số lượng", "Doanh thu", "Số đơn"}, x, []float64{16, 36, 18, 10, 12, 16, 10})
	}
	out := map[string]any{}
	for k, q := range map[string]string{
		"products": byProduct,
		"days":     facts + `SELECT g::date AS d, round(COALESCE(sum(p.rev),0)) AS rev, count(DISTINCT p.sale_id) AS bills FROM generate_series($1::date, $2::date, '1 day') g LEFT JOIN p ON p.d = g::date GROUP BY g ORDER BY g`,
		"shops":    facts + `SELECT h.name, round(COALESCE(sum(p.rev),0)) AS rev, count(DISTINCT p.sale_id) AS bills FROM p JOIN sl_shop h ON h.id = p.shop_id GROUP BY h.id ORDER BY rev DESC`,
		"staff":    facts + `SELECT COALESCE(e.full_name, u.username) AS name, round(COALESCE(sum(p.rev),0)) AS rev, count(DISTINCT p.sale_id) AS bills FROM p JOIN sys_user u ON u.id = p.created_by LEFT JOIN hr_employee e ON e.id = u.employee_id GROUP BY u.id, e.id ORDER BY rev DESC`,
		"pays":     `SELECT x.method, sum(x.amount) AS amount FROM sl_pay x JOIN sl_sale s ON s.id = x.sale_id WHERE x.paid_on BETWEEN $1 AND $2 AND ($3 = 0 OR s.shop_id = $3) GROUP BY 1 ORDER BY 1`,
		"shifts": `SELECT h.id, COALESCE(e.full_name, u.username) AS name, p.name AS shop, h.opened_at, h.closed_at, h.open_cash, h.expect_cash, h.count_cash, COALESCE(h.note,'') AS note FROM sl_shift h JOIN sl_shop p ON p.id = h.shop_id JOIN sys_user u ON u.id = h.user_id LEFT JOIN hr_employee e ON e.id = u.employee_id
			WHERE (h.opened_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1 AND $2 AND ($3 = 0 OR h.shop_id = $3) ORDER BY h.id DESC LIMIT 200`,
	} {
		b, err := wms.List(ctx, s.DB, q, from, to, shop)
		if err != nil {
			return err
		}
		out[k] = b
	}
	total, err := wms.One(ctx, s.DB, facts+`, c AS (SELECT CASE d.kind WHEN 'OUT' THEN l.qty ELSE -l.qty END AS qty, b.unit_cost FROM wh_doc d JOIN sl_sale s ON s.id = d.sale_id JOIN wh_doc_line l ON l.doc_id = d.id JOIN wh_lot b ON b.id = l.lot_id WHERE d.status = 'DONE' AND d.doc_date BETWEEN $1 AND $2 AND ($3 = 0 OR s.shop_id = $3))
		SELECT round(COALESCE((SELECT sum(rev) FROM p),0)) AS rev, (SELECT count(DISTINCT sale_id) FROM p) AS bills, round(COALESCE(-(SELECT sum(rev) FROM p WHERE rev < 0),0)) AS returned,
			round(COALESCE((SELECT sum(qty*unit_cost) FROM c),0)) AS cost, (SELECT count(*) FROM c WHERE unit_cost IS NULL) AS no_cost, (SELECT count(*) FROM c) AS stock_lines,
			COALESCE((SELECT sum(total) FROM sl_order WHERE cancelled_at IS NULL AND out_date BETWEEN $1 AND $2 AND $3 = 0),0) AS quick`, from, to, shop)
	if err != nil {
		return err
	}
	out["total"] = total
	platform.OK(w, out)
	return nil
}
