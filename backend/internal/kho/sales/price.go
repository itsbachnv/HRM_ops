package sales

import (
	"context"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/kho/wms"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// ===== Tính giá =====

type rule struct {
	Customer bool    `json:"own"` // giá riêng của khách, xét trước bảng giá
	Product  int64   `json:"product_id"`
	Unit     string  `json:"unit"`
	Min      float64 `json:"min_qty"`
	Price    float64 `json:"price"`
}

type uom struct {
	Name   string
	Factor float64
	Price  *float64
}

type skuT struct {
	ID, Product                        int64
	Name, Kind, Unit                   string
	Price                              float64
	EditPrice, Active, Serial, Kitchen bool
	Warranty                           int
	Item                               *int64
	Units                              []uom
	Opts                               map[int64]option
	Parts                              []part
}
type option struct {
	ID    int64   `json:"id"`
	Group string  `json:"grp"`
	Multi bool    `json:"multi"`
	Name  string  `json:"name"`
	Price float64 `json:"price"`
}
type part struct {
	Item *int64  `json:"item_id"`
	Sku  *int64  `json:"sku_id"`
	Qty  float64 `json:"qty"`
}

func (k *skuT) uom(name string) *uom {
	if name == "" || strings.EqualFold(name, k.Unit) {
		return &uom{k.Unit, 1, nil}
	}
	for i := range k.Units {
		if strings.EqualFold(k.Units[i].Name, name) {
			return &k.Units[i]
		}
	}
	return nil
}

// priceOf: giá riêng của khách → bảng giá → giá niêm yết. Mỗi mức xét quy tắc đúng đơn vị trước, rồi quy tắc theo đơn vị gốc quy đổi ra.
// frontend/src/features/kho/sales/price.ts làm đúng như vậy để hiện giá ngay khi gõ; sửa một bên thì sửa cả hai.
func priceOf(k *skuT, u *uom, qty float64, rules []rule) float64 {
	for _, own := range []bool{true, false} {
		for _, base := range []bool{false, true} {
			n, f := qty, 1.0
			unit := u.Name
			if base {
				if u.Factor == 1 {
					continue
				}
				n, f, unit = qty*u.Factor, u.Factor, k.Unit
			}
			best := -1
			for i, r := range rules {
				if r.Customer != own || r.Product != k.Product || r.Min > n+1e-9 || !(strings.EqualFold(r.Unit, unit) || r.Unit == "" && strings.EqualFold(unit, k.Unit)) {
					continue
				}
				if best < 0 || r.Min > rules[best].Min || r.Min == rules[best].Min && r.Price < rules[best].Price {
					best = i
				}
			}
			if best >= 0 {
				return math.Round(rules[best].Price*f*100) / 100
			}
		}
	}
	if u.Price != nil {
		return *u.Price
	}
	return math.Round(k.Price*u.Factor*100) / 100
}

type promo struct {
	ID       int64   `json:"id"`
	Name     string  `json:"name"`
	Kind     string  `json:"kind"`
	Value    float64 `json:"value"`
	MinTotal float64 `json:"min_total"`
	Product  *int64  `json:"product_id"`
}

// off: số tiền một khuyến mãi giảm được; AMOUNT của một sản phẩm tính trên mỗi đơn vị bán.
func (x promo) off(gross float64, lines []*lineIn) float64 {
	if gross < x.MinTotal {
		return 0
	}
	if x.Product == nil {
		if x.Kind == "PERCENT" {
			return math.Round(gross * x.Value / 100)
		}
		return math.Min(x.Value, gross)
	}
	t := 0.0
	for _, l := range lines {
		if l.sku.Product != *x.Product {
			continue
		}
		if x.Kind == "PERCENT" {
			t += math.Round(l.amount * x.Value / 100)
		} else {
			t += math.Min(math.Round(x.Value*l.Qty), l.amount)
		}
	}
	return t
}

func loadSkus(ctx context.Context, q platform.Querier, ids []int64) (map[int64]*skuT, error) {
	rows, err := q.Query(ctx, `SELECT k.id, p.id, p.name || CASE WHEN k.name <> '' THEN ', ' || k.name ELSE '' END, p.kind, p.unit, COALESCE(k.price, p.price)::float8, p.edit_price, p.is_active AND k.is_active, COALESCE(i.tracking LIKE '%SERIAL', false), p.warranty_months, k.item_id, p.kind = 'RECIPE' OR EXISTS (SELECT 1 FROM sl_part x JOIN sl_sku y ON y.id = x.sku_id JOIN sl_product z ON z.id = y.product_id WHERE x.product_id = p.id AND z.kind = 'RECIPE'),
			(SELECT jsonb_agg(jsonb_build_object('Name',name,'Factor',factor,'Price',price)) FROM sl_unit WHERE product_id = p.id), (SELECT jsonb_agg(jsonb_build_object('id',id,'grp',grp,'multi',multi,'name',name,'price',price)) FROM sl_option WHERE product_id = p.id),
			(SELECT jsonb_agg(jsonb_build_object('item_id',item_id,'sku_id',sku_id,'qty',qty)) FROM sl_part WHERE product_id = p.id)
		FROM sl_sku k JOIN sl_product p ON p.id = k.product_id LEFT JOIN wh_item i ON i.id = k.item_id WHERE k.id = ANY($1)`, ids)
	if err != nil {
		return nil, err
	}
	out := map[int64]*skuT{}
	_, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (int, error) {
		k, opts := &skuT{Opts: map[int64]option{}}, []option{}
		err := r.Scan(&k.ID, &k.Product, &k.Name, &k.Kind, &k.Unit, &k.Price, &k.EditPrice, &k.Active, &k.Serial, &k.Warranty, &k.Item, &k.Kitchen, &k.Units, &opts, &k.Parts)
		for _, o := range opts {
			k.Opts[o.ID] = o
		}
		out[k.ID] = k
		return 0, err
	})
	return out, err
}

func loadRules(ctx context.Context, q platform.Querier, shop *shopT, customer *int64, day time.Time) ([]rule, error) {
	if !shop.on("bangia") || customer == nil {
		return nil, nil
	}
	rows, err := q.Query(ctx, `SELECT x.customer_id IS NOT NULL, x.product_id, x.unit, x.min_qty::float8, x.price::float8 FROM sl_price x LEFT JOIN sl_price_list l ON l.id = x.list_id
		WHERE (x.customer_id = $1 OR l.is_active AND l.id = (SELECT price_list_id FROM sl_account WHERE customer_id = $1)) AND COALESCE(x.from_date <= $2, true) AND COALESCE(x.to_date >= $2, true)`, *customer, day)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (x rule, err error) {
		err = r.Scan(&x.Customer, &x.Product, &x.Unit, &x.Min, &x.Price)
		return
	})
}

func loadPromos(ctx context.Context, q platform.Querier, shop *shopT, day time.Time) ([]promo, error) {
	if !shop.on("km") {
		return nil, nil
	}
	rows, err := q.Query(ctx, `SELECT id, name, kind, value::float8, min_total::float8, product_id FROM sl_promo WHERE is_active AND (shop_id IS NULL OR shop_id = $1) AND COALESCE(from_date <= $2, true) AND COALESCE(to_date >= $2, true) ORDER BY id`, shop.ID, day)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (x promo, err error) {
		err = r.Scan(&x.ID, &x.Name, &x.Kind, &x.Value, &x.MinTotal, &x.Product)
		return
	})
}

// catalog: mọi thứ máy khách cần để bán ở một điểm bán: hàng, tồn bán được, giá theo khách, khuyến mãi.
func (s *Service) catalog(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := canAny(p, rbac.View, "2004", "2010"); err != nil {
		return err
	}
	shop, err := loadShop(ctx, s.DB, platform.QInt(r, "shop_id", 0))
	if err != nil {
		return err
	}
	ps, err := wms.List(ctx, s.DB, productCols+` WHERE p.is_active AND (cardinality($1::text[]) = 0 OR p.category = ANY($1)) ORDER BY p.category NULLS LAST, p.name`, shop.Categories)
	if err != nil {
		return err
	}
	var cus *int64
	if c := platform.QInt(r, "customer_id", 0); c > 0 {
		cus = &c
	}
	rules, err := loadRules(ctx, s.DB, shop, cus, platform.Today())
	if err != nil {
		return err
	}
	promos, err := loadPromos(ctx, s.DB, shop, platform.Today())
	if err != nil {
		return err
	}
	free := map[int64]float64{}
	if shop.stock {
		rows, err := s.DB.Query(ctx, `SELECT l.item_id, sum(l.total - l.booked)::float8 FROM wh_lot l JOIN wh_unit u ON u.id = l.unit_id WHERE u.site_id = ANY($1) AND l.total > l.booked AND COALESCE(l.expiry_date >= $2, true) GROUP BY 1`, shop.Sites, platform.Today())
		if err != nil {
			return err
		}
		var id int64
		var n float64
		if _, err := pgx.ForEachRow(rows, []any{&id, &n}, func() error { free[id] = n; return nil }); err != nil {
			return err
		}
	}
	points := 0
	if cus != nil && shop.on("diem") {
		if err := s.DB.QueryRow(ctx, `SELECT COALESCE(sum(delta),0) FROM sl_point WHERE customer_id = $1`, *cus).Scan(&points); err != nil {
			return err
		}
	}
	if rules == nil {
		rules = []rule{}
	}
	if promos == nil {
		promos = []promo{}
	}
	platform.OK(w, map[string]any{"products": ps, "rules": rules, "promos": promos, "free": free, "stock": shop.stock, "points": points})
	return nil
}

func (s *Service) serials(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	if err := canAny(rbac.From(ctx), rbac.View, "2004", "2010"); err != nil {
		return err
	}
	shop, err := loadShop(ctx, s.DB, platform.QInt(r, "shop_id", 0))
	if err != nil {
		return err
	}
	// Đơn đang giữ hàng thì serial đơn đó giữ vẫn chọn được.
	b, err := wms.List(ctx, s.DB, `SELECT x.serial_no AS no, u.code AS place FROM wh_serial x JOIN wh_lot l ON l.id = x.lot_id JOIN wh_unit u ON u.id = l.unit_id JOIN sl_sku k ON k.item_id = x.item_id
		WHERE k.id = $1 AND u.site_id = ANY($2) AND (x.status = 'IN' OR x.status = 'BOOKED' AND EXISTS (SELECT 1 FROM wh_doc_line z JOIN wh_doc d ON d.id = z.doc_id WHERE d.sale_id = $3 AND d.status = 'READY' AND z.lot_id = l.id AND x.serial_no = ANY(z.serials)))
		ORDER BY l.received_at, x.id LIMIT 500`, platform.QInt(r, "sku_id", 0), shop.Sites, platform.QInt(r, "sale_id", 0))
	if err == nil {
		platform.OK(w, b)
	}
	return err
}

// ===== 2005 Bảng giá và khuyến mãi =====

func (s *Service) prices(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	if err := canAny(rbac.From(ctx), rbac.View, "2005", "2002"); err != nil {
		return err
	}
	out := map[string]any{}
	for k, q := range map[string]string{
		"accounts": `SELECT customer_id, price_list_id FROM sl_account WHERE price_list_id IS NOT NULL`,
		"lists":    `SELECT l.id, l.name, l.is_active, (SELECT count(*) FROM sl_account a WHERE a.price_list_id = l.id) AS customers FROM sl_price_list l ORDER BY l.is_active DESC, l.name`,
		"rules": `SELECT x.id, x.list_id, x.customer_id, COALESCE(l.name, c.name) AS who, x.product_id, p.code, p.name AS product, p.unit AS base, x.unit, x.min_qty, x.price, x.from_date, x.to_date
			FROM sl_price x JOIN sl_product p ON p.id = x.product_id LEFT JOIN sl_price_list l ON l.id = x.list_id LEFT JOIN crm_customer c ON c.id = x.customer_id ORDER BY x.customer_id IS NULL, who, p.name, x.unit, x.min_qty DESC`,
		"promos": `SELECT m.id, m.name, m.kind, m.value, m.min_total, m.product_id, p.name AS product, m.shop_id, h.name AS shop, m.from_date, m.to_date, m.is_active FROM sl_promo m LEFT JOIN sl_product p ON p.id = m.product_id LEFT JOIN sl_shop h ON h.id = m.shop_id ORDER BY m.is_active DESC, m.id DESC`} {
		b, err := wms.List(ctx, s.DB, q)
		if err != nil {
			return err
		}
		out[k] = b
	}
	platform.OK(w, out)
	return nil
}

func optDay(v *string) (*time.Time, error) {
	if v == nil || *v == "" {
		return nil, nil
	}
	t, err := platform.ParseDate(*v)
	return &t, err
}

func (s *Service) savePrice(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	id := platform.QInt(r, "id", 0)
	if err := p.Require("2005", map[bool]byte{true: rbac.Add, false: rbac.Edit}[id == 0]); err != nil {
		return err
	}
	var v struct {
		What     string  `json:"what"` // list | rule | promo
		Name     string  `json:"name"`
		Active   *bool   `json:"is_active"`
		List     *int64  `json:"list_id"`
		Customer *int64  `json:"customer_id"`
		Product  *int64  `json:"product_id"`
		Shop     *int64  `json:"shop_id"`
		Unit     string  `json:"unit"`
		Min      float64 `json:"min_qty"`
		Price    float64 `json:"price"`
		Kind     string  `json:"kind"`
		Value    float64 `json:"value"`
		MinTotal float64 `json:"min_total"`
		From     *string `json:"from_date"`
		To       *string `json:"to_date"`
	}
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	if err := trimMax(&v.Name, 100, "Tên"); err != nil {
		return err
	}
	from, err := optDay(v.From)
	if err != nil {
		return err
	}
	to, err := optDay(v.To)
	if err != nil {
		return err
	}
	if from != nil && to != nil && to.Before(*from) {
		return platform.BadRequest("Ngày kết thúc trước ngày bắt đầu")
	}
	active := v.Active == nil || *v.Active
	switch v.What {
	case "list":
		if v.Name == "" {
			return platform.BadRequest("Nhập tên bảng giá")
		}
		if id == 0 {
			err = s.DB.QueryRow(ctx, `INSERT INTO sl_price_list (name) VALUES ($1) RETURNING id`, v.Name).Scan(&id)
		} else {
			err = s.DB.QueryRow(ctx, `UPDATE sl_price_list SET name=$2, is_active=$3 WHERE id=$1 RETURNING id`, id, v.Name, active).Scan(&id)
		}
	case "rule":
		if v.Product == nil || (v.List == nil) == (v.Customer == nil) {
			return platform.BadRequest("Chọn mặt hàng, và chọn bảng giá hoặc khách")
		}
		if badPrice(v.Price) || !(v.Min >= 0) {
			return platform.BadRequest("Giá hoặc số lượng không hợp lệ")
		}
		k, e := productUnits(ctx, s.DB, *v.Product)
		if e != nil {
			return e
		}
		if k.uom(v.Unit) == nil {
			return platform.BadRequest("Mặt hàng không bán theo %s", v.Unit)
		}
		if strings.EqualFold(v.Unit, k.Unit) {
			v.Unit = ""
		}
		args := []any{v.List, v.Customer, v.Product, v.Unit, v.Min, v.Price, from, to}
		if id == 0 {
			err = s.DB.QueryRow(ctx, `INSERT INTO sl_price (list_id,customer_id,product_id,unit,min_qty,price,from_date,to_date) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, args...).Scan(&id)
		} else {
			err = s.DB.QueryRow(ctx, `UPDATE sl_price SET list_id=$1,customer_id=$2,product_id=$3,unit=$4,min_qty=$5,price=$6,from_date=$7,to_date=$8 WHERE id=$9 RETURNING id`, append(args, id)...).Scan(&id)
		}
	case "promo":
		if v.Name == "" || !has([]string{"PERCENT", "AMOUNT"}, v.Kind) || !(v.Value > 0) || v.Kind == "PERCENT" && v.Value > 100 || badPrice(v.Value) || badPrice(v.MinTotal) {
			return platform.BadRequest("Nhập tên và mức giảm (phần trăm tối đa 100)")
		}
		args := []any{v.Name, v.Kind, v.Value, v.MinTotal, v.Product, v.Shop, from, to, active}
		if id == 0 {
			err = s.DB.QueryRow(ctx, `INSERT INTO sl_promo (name,kind,value,min_total,product_id,shop_id,from_date,to_date,is_active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, args...).Scan(&id)
		} else {
			err = s.DB.QueryRow(ctx, `UPDATE sl_promo SET name=$1,kind=$2,value=$3,min_total=$4,product_id=$5,shop_id=$6,from_date=$7,to_date=$8,is_active=$9 WHERE id=$10 RETURNING id`, append(args, id)...).Scan(&id)
		}
	default:
		return platform.BadRequest("Yêu cầu không hợp lệ")
	}
	if err != nil {
		if strings.Contains(err.Error(), "sl_price_list_name") {
			return platform.Conflict("Đã có bảng giá “%s”", v.Name)
		}
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2005", "UPDATE", "sl_"+v.What, id, nil, v, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id})
	return nil
}

func productUnits(ctx context.Context, q platform.Querier, product int64) (*skuT, error) {
	k := &skuT{Product: product}
	err := q.QueryRow(ctx, `SELECT unit, (SELECT jsonb_agg(jsonb_build_object('Name',name,'Factor',factor,'Price',price)) FROM sl_unit WHERE product_id = $1) FROM sl_product WHERE id = $1`, product).Scan(&k.Unit, &k.Units)
	return k, err
}

func (s *Service) deletePrice(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2005", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	t := map[string]string{"rule": "sl_price", "promo": "sl_promo"}[r.URL.Query().Get("what")]
	if t == "" {
		return platform.BadRequest("Yêu cầu không hợp lệ")
	}
	old, err := wms.One(ctx, s.DB, `SELECT * FROM `+t+` WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `DELETE FROM `+t+` WHERE id = $1`, id); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2005", "DELETE", t, id, old, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
