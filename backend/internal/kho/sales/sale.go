package sales

import (
	"context"
	"math"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/kho/wms"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// ===== Phần chung của đơn bán và hóa đơn quầy =====

type lineIn struct {
	ID      int64    `json:"id"`
	Sku     int64    `json:"sku_id"`
	Unit    string   `json:"unit"`
	Qty     float64  `json:"qty"`
	Price   *float64 `json:"price"` // giá người bán tự sửa (chưa gồm tùy chọn); trống = theo bảng giá
	Options []int64  `json:"option_ids"`
	Serials []string `json:"serials"`
	Note    string   `json:"note"`

	sku    *skuT
	u      *uom
	price  float64
	amount float64
	opts   []option
}

type saleIn struct {
	Key      string    `json:"client_key"`
	Shop     int64     `json:"shop_id"`
	Customer *int64    `json:"customer_id"`
	Table    *int64    `json:"table_id"`
	Label    string    `json:"label"`
	Date     string    `json:"sale_date"`
	ShipTo   string    `json:"ship_to"`
	Plate    string    `json:"vehicle_plate"`
	Driver   string    `json:"driver_name"`
	Note     string    `json:"note"`
	Lines    []*lineIn `json:"lines"`
	Discount float64   `json:"discount"`
	Promo    *int64    `json:"promo_id"`
	Points   int       `json:"points_used"`
	VAT      *float64  `json:"vat_percent"`
	Quote    bool      `json:"quote"`
	// Quầy
	Do    string  `json:"do"` // save | send | pay
	Rev   int     `json:"rev"`
	Pays  []payIn `json:"pays"`
	Why   string  `json:"why"`
	Total float64 `json:"total"` // số máy khách đang hiện; lệch thì báo để thu ngân xem lại
}

type payIn struct {
	Method string  `json:"method"`
	Amount float64 `json:"amount"`
}

type sums struct{ gross, promo, points, vat, vatAmount, total float64 }

type saleT struct {
	ID                          int64
	Kind, Status, Code, CusName string
	Shop, Customer              *int64
	By                          int64
	Rev                         int
	Gross, Total                float64
	PointsUsed, PointsEarned    int
	Hold, Out                   []int64
	Date                        time.Time
	Lines                       []*soldT
}

type soldT struct {
	ID, Sku                                 int64
	Name                                    string
	Unit                                    string
	Factor, Qty, Price, Delivered, Returned float64
	Serials                                 []string
	Options                                 []option
	Manual, Sent, Made                      bool
}

const q9 = 1e-6

func r4(v float64) float64 { return math.Round(v*1e4) / 1e4 }

func lockSale(ctx context.Context, tx pgx.Tx, p *rbac.Principal, screen string, id int64) (*saleT, error) {
	s := &saleT{}
	err := tx.QueryRow(ctx, `SELECT s.id, s.kind, s.status, s.code, COALESCE(c.name,''), s.shop_id, s.customer_id, s.created_by, s.rev, s.gross::float8, s.total::float8, s.points_used, s.points_earned, s.hold_docs, s.out_docs, s.sale_date
		FROM sl_sale s LEFT JOIN crm_customer c ON c.id = s.customer_id WHERE s.id = $1 FOR UPDATE OF s`, id).
		Scan(&s.ID, &s.Kind, &s.Status, &s.Code, &s.CusName, &s.Shop, &s.Customer, &s.By, &s.Rev, &s.Gross, &s.Total, &s.PointsUsed, &s.PointsEarned, &s.Hold, &s.Out, &s.Date)
	if err == pgx.ErrNoRows {
		return nil, platform.NotFound("Không tìm thấy đơn")
	}
	if err != nil {
		return nil, err
	}
	if p.Scope(screen) != "ALL" && s.By != p.UserID {
		return nil, platform.Forbidden("Đơn do người khác lập")
	}
	rows, err := tx.Query(ctx, `SELECT id, sku_id, name, unit, factor::float8, qty::float8, price::float8, delivered::float8, returned::float8, serials, options, manual, sent_at IS NOT NULL, made_at IS NOT NULL FROM sl_sale_line WHERE sale_id = $1 ORDER BY seq`, id)
	if err != nil {
		return nil, err
	}
	s.Lines, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (*soldT, error) {
		l := &soldT{}
		return l, r.Scan(&l.ID, &l.Sku, &l.Name, &l.Unit, &l.Factor, &l.Qty, &l.Price, &l.Delivered, &l.Returned, &l.Serials, &l.Options, &l.Manual, &l.Sent, &l.Made)
	})
	return s, err
}

func (s *saleT) line(id int64) *soldT {
	for _, l := range s.Lines {
		if l.ID == id {
			return l
		}
	}
	return nil
}

// share: phần tiền của đơn ứng với giá trị hàng val. Tính lũy kế rồi trừ phần trước nên lần cuối luôn khớp tổng đơn.
func (s *saleT) share(val float64) float64 {
	if s.Gross <= 0 {
		return 0
	}
	return math.Round(s.Total * val / s.Gross)
}

func (s *saleT) value(f func(*soldT) float64) (t float64) {
	for _, l := range s.Lines {
		if n := f(l); n >= l.Qty-q9 { // đủ cả dòng thì lấy đúng số đã làm tròn của dòng
			t += math.Round(l.Qty * l.Price)
		} else {
			t += n * l.Price
		}
	}
	return
}

func optSum(o []option) (t float64) {
	for _, x := range o {
		t += x.Price
	}
	return
}

// price tính giá từng dòng và tổng tiền của đơn. old: đơn đang sửa, để giữ giá mà người có quyền đã sửa trước đó.
func price(ctx context.Context, tx pgx.Tx, p *rbac.Principal, screen string, shop *shopT, in *saleIn, old *saleT) (t sums, err error) {
	if len(in.Lines) == 0 {
		return t, platform.BadRequest("Chưa có mặt hàng nào")
	}
	if len(in.Lines) > 300 {
		return t, platform.BadRequest("Tối đa 300 dòng")
	}
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&in.Key, 60, "Mã gửi"}, {&in.Label, 100, "Tên đơn"}, {&in.ShipTo, 300, "Nơi giao"}, {&in.Plate, 20, "Biển số"}, {&in.Driver, 200, "Tài xế"}, {&in.Note, 500, "Ghi chú"}} {
		if err = trimMax(x.v, x.n, x.l); err != nil {
			return
		}
	}
	if in.Customer != nil {
		if err = customerExists(ctx, tx, *in.Customer); err != nil {
			return
		}
	}
	ids := []int64{}
	for _, l := range in.Lines {
		if l == nil {
			return t, platform.BadRequest("Dòng hàng không hợp lệ")
		}
		ids = append(ids, l.Sku)
	}
	skus, err := loadSkus(ctx, tx, ids)
	if err != nil {
		return
	}
	rules, err := loadRules(ctx, tx, shop, in.Customer, platform.DayOf(ctx))
	if err != nil {
		return
	}
	boss := p.Can(screen, rbac.Approve)
	for _, l := range in.Lines {
		if l.sku = skus[l.Sku]; l.sku == nil {
			return t, platform.BadRequest("Có mặt hàng không còn trong danh mục")
		}
		if !l.sku.Active {
			return t, platform.Conflict("%s đã ngừng bán", l.sku.Name)
		}
		if l.u = l.sku.uom(l.Unit); l.u == nil {
			return t, platform.BadRequest("%s không bán theo %s", l.sku.Name, l.Unit)
		}
		l.Unit, l.Qty = l.u.Name, r4(l.Qty)
		if !(l.Qty > 0) || l.Qty > 1e9 {
			return t, platform.BadRequest("Số lượng của %s phải lớn hơn 0", l.sku.Name)
		}
		if err = trimMax(&l.Note, 200, "Ghi chú món"); err != nil {
			return
		}
		one := map[string]bool{}
		for _, id := range l.Options {
			o, ok := l.sku.Opts[id]
			if !ok {
				return t, platform.BadRequest("Tùy chọn của %s không còn, hãy chọn lại", l.sku.Name)
			}
			if !o.Multi && one[o.Group] {
				return t, platform.BadRequest("%s chỉ chọn một ở nhóm %s", l.sku.Name, o.Group)
			}
			one[o.Group] = true
			l.opts = append(l.opts, o)
		}
		if l.Serials, err = cleanSerials(l.Serials); err != nil {
			return
		}
		if l.Serials, err = canon(ctx, tx, l.sku, l.Serials); err != nil {
			return
		}
		base := priceOf(l.sku, l.u, l.Qty, rules)
		if l.Price != nil && math.Abs(*l.Price-base) < .005 {
			l.Price = nil
		}
		if l.Price != nil {
			kept := false
			if old != nil {
				if o := old.line(l.ID); o != nil && o.Manual && o.Sku == l.Sku && math.Abs(o.Price-optSum(o.Options)-*l.Price) < .005 {
					kept = true
				}
			}
			if badPrice(*l.Price) {
				return t, platform.BadRequest("Giá của %s không hợp lệ", l.sku.Name)
			}
			if !kept && !l.sku.EditPrice && !boss {
				return t, platform.Forbidden("Sửa giá %s cần người có quyền Duyệt màn %s, hoặc bật “cho sửa giá” ở sản phẩm", l.sku.Name, screen)
			}
			base = *l.Price
		}
		l.price = math.Round((base+optSum(l.opts))*100) / 100
		l.amount = math.Round(r4(l.Qty * l.price))
		t.gross += l.amount
	}
	if in.Discount < 0 || !isVND(in.Discount) {
		return t, platform.BadRequest("Tiền giảm phải là số nguyên không âm")
	}
	if in.Discount > 0 && !boss {
		was := 0.0
		if old != nil {
			if err = tx.QueryRow(ctx, `SELECT discount::float8 FROM sl_sale WHERE id = $1`, old.ID).Scan(&was); err != nil {
				return
			}
		}
		if in.Discount > was {
			return t, platform.Forbidden("Giảm giá tay cần người có quyền Duyệt màn %s", screen)
		}
	}
	if in.Promo != nil {
		promos, e := loadPromos(ctx, tx, shop, platform.DayOf(ctx))
		if e != nil {
			return t, e
		}
		i := slices.IndexFunc(promos, func(x promo) bool { return x.ID == *in.Promo })
		if i < 0 {
			return t, platform.Conflict("Khuyến mãi đã hết hạn hoặc không áp dụng ở điểm bán này")
		}
		t.promo = promos[i].off(t.gross, in.Lines)
	}
	left := t.gross - t.promo - in.Discount
	if left < 0 {
		return t, platform.BadRequest("Tiền giảm lớn hơn tiền hàng")
	}
	if in.Points > 0 {
		if !shop.on("diem") || in.Customer == nil {
			return t, platform.BadRequest("Dùng điểm cần chọn khách và bật tích điểm")
		}
		var have int
		if err = tx.QueryRow(ctx, `SELECT COALESCE(sum(delta),0) FROM sl_point WHERE customer_id = $1`, *in.Customer).Scan(&have); err != nil {
			return
		}
		t.points = float64(in.Points) * shop.PointValue
		if in.Points > have || t.points > left {
			return t, platform.BadRequest("Khách có %d điểm; số điểm dùng không được vượt số đó và số tiền phải trả", have)
		}
	} else {
		in.Points = 0
	}
	t.vat = shop.VAT
	if in.VAT != nil {
		t.vat = *in.VAT
	}
	if !(t.vat >= 0 && t.vat <= 100) {
		return t, platform.BadRequest("Thuế VAT từ 0 đến 100%%")
	}
	left -= t.points
	t.vatAmount = math.Round(left * t.vat / 100)
	t.total = left + t.vatAmount
	if !isVND(t.total) {
		return t, platform.BadRequest("Tổng tiền quá lớn")
	}
	return
}

func cleanSerials(v []string) ([]string, error) {
	out, seen := []string{}, map[string]bool{}
	for _, s := range v {
		if s = strings.TrimSpace(s); s == "" {
			continue
		}
		if len([]rune(s)) > 100 || seen[strings.ToLower(s)] {
			return nil, platform.BadRequest("Số seri %s quá dài hoặc bị nhập hai lần", s)
		}
		seen[strings.ToLower(s)] = true
		out = append(out, s)
	}
	return out, nil
}

// canon đổi số seri gõ tay về đúng chữ hoa, thường đã ghi trong kho để đổi trả và bảo hành tìm ra.
func canon(ctx context.Context, q platform.Querier, k *skuT, v []string) ([]string, error) {
	if !k.Serial || len(v) == 0 {
		return v, nil
	}
	err := q.QueryRow(ctx, `SELECT array_agg(COALESCE((SELECT serial_no FROM wh_serial WHERE item_id = $1 AND lower(serial_no) = lower(x.s) LIMIT 1), x.s) ORDER BY x.n) FROM unnest($2::text[]) WITH ORDINALITY x(s, n)`, k.Item, v).Scan(&v)
	return v, err
}

func enoughSerials(name string, qty float64, serials []string) error {
	if math.Abs(float64(len(serials))-qty) > q9 {
		return platform.BadRequest("%s cần đúng %s số seri, đang có %d", name, strconv.FormatFloat(qty, 'f', -1, 64), len(serials))
	}
	return nil
}

// putSale ghi đầu đơn và các dòng. Dòng có id thì cập nhật để giữ giờ gửi pha chế.
func putSale(ctx context.Context, tx pgx.Tx, id int64, in *saleIn, t sums) error {
	if _, err := tx.Exec(ctx, `UPDATE sl_sale SET customer_id=$2, table_id=$3, label=NULLIF($4,''), ship_to=NULLIF($5,''), vehicle_plate=NULLIF($6,''), driver_name=NULLIF($7,''), note=NULLIF($8,''),
		gross=$9, discount=$10, promo_id=$11, promo_name=(SELECT name FROM sl_promo WHERE id = $11), promo_amount=$12, points_used=$13, points_amount=$14, vat_percent=$15, vat_amount=$16, total=$17, rev=rev+1, updated_at=now() WHERE id=$1`,
		id, in.Customer, in.Table, in.Label, in.ShipTo, in.Plate, in.Driver, in.Note, t.gross, in.Discount, in.Promo, t.promo, in.Points, t.points, t.vat, t.vatAmount, t.total); err != nil {
		return err
	}
	keep := []int64{}
	for i, l := range in.Lines {
		if l.opts == nil {
			l.opts = []option{}
		}
		a := []any{id, i + 1, l.Sku, l.sku.Name, l.Unit, l.u.Factor, l.Qty, l.price, l.opts, l.Serials, l.Note, l.sku.Warranty, l.Price != nil}
		var err error
		if l.ID > 0 {
			err = tx.QueryRow(ctx, `UPDATE sl_sale_line SET seq=$2,sku_id=$3,name=$4,unit=$5,factor=$6,qty=$7,price=$8,options=$9,serials=$10,note=NULLIF($11,''),warranty_months=$12,manual=$13 WHERE id=$14 AND sale_id=$1 RETURNING id`, append(a, l.ID)...).Scan(&l.ID)
			if err == pgx.ErrNoRows {
				return platform.Conflict("Đơn vừa được máy khác sửa, hãy mở lại")
			}
		} else {
			err = tx.QueryRow(ctx, `INSERT INTO sl_sale_line (sale_id,seq,sku_id,name,unit,factor,qty,price,options,serials,note,warranty_months,manual) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULLIF($11,''),$12,$13) RETURNING id`, a...).Scan(&l.ID)
		}
		if err != nil {
			return err
		}
		keep = append(keep, l.ID)
	}
	_, err := tx.Exec(ctx, `DELETE FROM sl_sale_line WHERE sale_id = $1 AND id <> ALL($2)`, id, keep)
	return err
}

type moved struct {
	Sku     int64
	Qty     float64 // theo đơn vị gốc
	Serials []string
}

// wants đổi hàng bán ra thành mặt hàng kho: combo tách từng món, món pha chế tách nguyên liệu, dịch vụ bỏ qua.
func wants(ctx context.Context, q platform.Querier, shop *shopT, ms []moved, back bool) (out []wms.Want, err error) {
	skus := map[int64]*skuT{}
	need := func(ids []int64) error {
		m, err := loadSkus(ctx, q, ids)
		for k, v := range m {
			skus[k] = v
		}
		return err
	}
	ids := []int64{}
	for _, m := range ms {
		ids = append(ids, m.Sku)
	}
	if err = need(ids); err != nil {
		return
	}
	ids = nil
	for _, k := range skus {
		if k.Kind == "COMBO" {
			for _, x := range k.Parts {
				ids = append(ids, *x.Sku)
			}
		}
	}
	if err = need(ids); err != nil {
		return
	}
	var add func(m moved)
	add = func(m moved) {
		k := skus[m.Sku]
		switch {
		case k == nil:
		case k.Kind == "GOODS" && k.Item != nil:
			out = append(out, wms.Want{Item: *k.Item, Qty: r4(m.Qty), Serials: m.Serials})
		case k.Kind == "RECIPE" && shop.on("dinhluong") && !back: // món trả lại thì nguyên liệu đã dùng rồi
			for _, x := range k.Parts {
				out = append(out, wms.Want{Item: *x.Item, Qty: r4(m.Qty * x.Qty)})
			}
		case k.Kind == "COMBO":
			for _, x := range k.Parts {
				add(moved{Sku: *x.Sku, Qty: m.Qty * x.Qty})
			}
		}
	}
	for _, m := range ms {
		add(m)
	}
	return
}

func debtOf(ctx context.Context, q platform.Querier, cus int64) (debt float64, limit *float64, err error) {
	err = q.QueryRow(ctx, `SELECT (COALESCE((SELECT opening_debt FROM sl_account WHERE customer_id = $1),0) + COALESCE((SELECT sum(debit-credit) FROM v_sl_entry WHERE customer_id = $1),0))::float8,
		(SELECT credit_limit::float8 FROM sl_account WHERE customer_id = $1)`, cus).Scan(&debt, &limit)
	return
}

func addPay(ctx context.Context, tx pgx.Tx, uid, sale int64, key string, shift *int64, m string, amount float64, note string) error {
	if err := method(m); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO sl_pay (sale_id, client_key, shift_id, paid_on, method, amount, note, created_by) VALUES ($1,NULLIF($2,''),$3,$4,$5,$6,NULLIF($7,''),$8)`, sale, key, shift, platform.DayOf(ctx), m, amount, note, uid)
	return err
}

// seen: yêu cầu gửi lại do mạng chậm thì trả kết quả cũ, không ghi lần hai.
func seen(ctx context.Context, tx pgx.Tx, table, key string) (int64, error) {
	if key == "" {
		return 0, nil
	}
	if len(key) > 60 {
		return 0, platform.BadRequest("Mã gửi không hợp lệ")
	}
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, table+key); err != nil {
		return 0, err
	}
	var id int64
	err := tx.QueryRow(ctx, `SELECT id FROM `+table+` WHERE client_key = $1`, key).Scan(&id)
	if err == pgx.ErrNoRows {
		return 0, nil
	}
	return id, err
}

// ===== 2010 Đơn bán: báo giá, giữ hàng, giao nhiều đợt =====

func (s *Service) saveOrder(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	id := platform.QInt(r, "id", 0)
	if err := p.Require("2010", map[bool]byte{true: rbac.Add, false: rbac.Edit}[id == 0]); err != nil {
		return err
	}
	var in saleIn
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.Customer == nil {
		return platform.BadRequest("Chọn khách mua")
	}
	day := platform.Today()
	if in.Date != "" {
		var err error
		if day, err = platform.ParseDate(in.Date); err != nil {
			return err
		}
	}
	in.Table, in.Label, in.Points = nil, "", 0
	var out map[string]any
	created := id == 0
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		shop, err := loadShop(ctx, tx, in.Shop)
		if err != nil {
			return err
		}
		if in.Quote && !shop.on("baogia") {
			return platform.BadRequest("Điểm bán chưa bật báo giá")
		}
		var old *saleT
		if id == 0 {
			was, err := seen(ctx, tx, "sl_sale", in.Key)
			if err != nil {
				return err
			}
			if was > 0 {
				id, out = was, map[string]any{"id": was}
				return nil
			}
		} else {
			if old, err = lockSale(ctx, tx, p, "2010", id); err != nil {
				return err
			}
			if old.Kind != "ORDER" || !has([]string{"QUOTE", "WAIT", "OPEN"}, old.Status) || old.value(func(l *soldT) float64 { return l.Delivered }) > 0 {
				return platform.Conflict("Đơn đã giao hoặc đã đóng, không sửa được")
			}
			if *old.Customer != *in.Customer {
				var paid bool
				if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sl_pay WHERE sale_id = $1)`, id).Scan(&paid); err != nil {
					return err
				}
				if paid {
					return platform.Conflict("Đơn đã thu tiền, không đổi khách được")
				}
			}
			if err := wms.Release(ctx, tx, old.Hold); err != nil {
				return err
			}
		}
		t, err := price(ctx, tx, p, "2010", shop, &in, old)
		if err != nil {
			return err
		}
		if id == 0 {
			no, err := platform.NextNo(ctx, tx, "DB", day)
			if err != nil {
				return err
			}
			if err := tx.QueryRow(ctx, `INSERT INTO sl_sale (kind,status,code,client_key,shop_id,sale_date,created_by,customer_id) VALUES ('ORDER','QUOTE',$1,NULLIF($2,''),$3,$4,$5,$6) RETURNING id`, no, in.Key, shop.ID, day, p.UserID, *in.Customer).Scan(&id); err != nil {
				return err
			}
		} else if _, err := tx.Exec(ctx, `UPDATE sl_sale SET shop_id=$2, sale_date=$3, status='QUOTE', hold_docs='{}', approved_by=NULL, approved_at=NULL, updated_by=$4 WHERE id=$1`, id, shop.ID, day, p.UserID); err != nil {
			return err
		}
		if err := putSale(ctx, tx, id, &in, t); err != nil {
			return err
		}
		out = map[string]any{"id": id, "status": "QUOTE"}
		if in.Quote {
			return nil
		}
		x, err := lockSale(ctx, tx, p, "2010", id)
		if err != nil {
			return err
		}
		return confirm(ctx, tx, p, shop, x, false, out)
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2010", map[bool]string{true: "INSERT", false: "UPDATE"}[created], "sl_sale", id, nil, in, platform.ClientIP(r))
	platform.OK(w, out)
	return nil
}

// confirm chốt đơn: trong hạn mức nợ thì mở đơn và giữ hàng, vượt thì chờ người có quyền duyệt.
func confirm(ctx context.Context, tx pgx.Tx, p *rbac.Principal, shop *shopT, x *saleT, approve bool, out map[string]any) error {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('sl-credit'), $1::int)`, *x.Customer); err != nil {
		return err
	}
	if shop.on("congno") && !approve {
		debt, limit, err := debtOf(ctx, tx, *x.Customer)
		if err != nil {
			return err
		}
		if limit != nil {
			var open float64 // hàng đã chốt nhưng chưa giao
			if err := tx.QueryRow(ctx, `SELECT COALESCE(sum(s.total - COALESCE((SELECT sum(amount) FROM sl_delivery d WHERE d.sale_id = s.id),0)),0)::float8 FROM sl_sale s WHERE s.kind = 'ORDER' AND s.status = 'OPEN' AND s.customer_id = $1 AND s.id <> $2`, *x.Customer, x.ID).Scan(&open); err != nil {
				return err
			}
			if over := debt + open + x.Total - *limit; over > 0 {
				out["status"], out["over"] = "WAIT", over
				_, err := tx.Exec(ctx, `UPDATE sl_sale SET status = 'WAIT' WHERE id = $1`, x.ID)
				return err
			}
		}
	}
	out["status"] = "OPEN"
	if _, err := tx.Exec(ctx, `UPDATE sl_sale SET status = 'OPEN', approved_by = $2, approved_at = now() WHERE id = $1`, x.ID, p.UserID); err != nil {
		return err
	}
	miss, err := hold(ctx, tx, p.UserID, shop, x)
	out["missing"] = miss
	return err
}

// hold giữ trong kho phần hàng chưa giao của đơn; thiếu thì giữ phần có được và trả về phần thiếu.
func hold(ctx context.Context, tx pgx.Tx, uid int64, shop *shopT, x *saleT) ([]string, error) {
	docs, miss := []int64{}, []string{}
	if shop.stock {
		ms := []moved{}
		for _, l := range x.Lines {
			if n := l.Qty - l.Delivered; n > q9 {
				ms = append(ms, moved{Sku: l.Sku, Qty: n * l.Factor})
			}
		}
		ws, err := wants(ctx, tx, shop, ms, false)
		if err != nil {
			return nil, err
		}
		d, m, err := wms.Sell(ctx, tx, uid, shop.Sites, x.ID, x.Code, x.CusName, platform.Today().Format("2006-01-02"), ws, false, true)
		if err != nil {
			return nil, err
		}
		docs, miss = append(docs, d...), append(miss, m...)
	}
	_, err := tx.Exec(ctx, `UPDATE sl_sale SET hold_docs = $2 WHERE id = $1`, x.ID, docs)
	return miss, err
}

func (s *Service) stepOrder(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Do   string `json:"do"` // confirm | approve | hold | close | cancel
		Note string `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := trimMax(&in.Note, 300, "Lý do"); err != nil {
		return err
	}
	op := byte(rbac.Edit)
	if in.Do == "approve" {
		op = rbac.Approve
	}
	if err := p.Require("2010", op); err != nil {
		return err
	}
	out := map[string]any{"id": id}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		x, err := lockSale(ctx, tx, p, "2010", id)
		if err != nil {
			return err
		}
		from := map[string][]string{"confirm": {"QUOTE", "WAIT"}, "approve": {"WAIT"}, "hold": {"OPEN"}, "close": {"OPEN"}, "cancel": {"QUOTE", "WAIT", "OPEN"}}[in.Do]
		if x.Kind != "ORDER" || !has(from, x.Status) {
			return platform.Conflict("Đơn đang ở trạng thái khác, hãy tải lại")
		}
		given := x.value(func(l *soldT) float64 { return l.Delivered }) > 0
		switch in.Do {
		case "confirm", "approve", "hold":
			shop, err := loadShop(ctx, tx, *x.Shop)
			if err != nil {
				return err
			}
			if in.Do != "hold" {
				return confirm(ctx, tx, p, shop, x, in.Do == "approve", out)
			}
			if err := wms.Release(ctx, tx, x.Hold); err != nil {
				return err
			}
			out["missing"], err = hold(ctx, tx, p.UserID, shop, x)
			return err
		case "close":
			if !given {
				return platform.Conflict("Đơn chưa giao gì, hãy hủy đơn")
			}
		case "cancel":
			if given {
				return platform.Conflict("Đơn đã giao một phần, hãy kết thúc đơn hoặc nhập hàng trả lại")
			}
			if in.Note == "" {
				return platform.BadRequest("Ghi lý do hủy")
			}
			if x.Status == "OPEN" || x.By != p.UserID {
				if err := p.Require("2010", rbac.Delete); err != nil {
					return err
				}
			}
		}
		if err := wms.Release(ctx, tx, x.Hold); err != nil {
			return err
		}
		if in.Do == "close" {
			_, err = tx.Exec(ctx, `UPDATE sl_sale SET status='DONE', done_at=now(), hold_docs='{}', note = left(concat_ws(' | ', note, 'Kết thúc sớm: '||NULLIF($2,'')), 500), updated_by=$3, updated_at=now() WHERE id=$1`, id, in.Note, p.UserID)
		} else {
			_, err = tx.Exec(ctx, `UPDATE sl_sale SET status='CANCEL', hold_docs='{}', cancelled_by=$3, cancelled_at=now(), cancel_note=$2 WHERE id=$1`, id, in.Note, p.UserID)
		}
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2010", strings.ToUpper(in.Do), "sl_sale", id, nil, in.Note, platform.ClientIP(r))
	platform.OK(w, out)
	return nil
}

func (s *Service) deliver(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2010", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Key    string `json:"client_key"`
		Date   string `json:"deliver_on"`
		Plate  string `json:"vehicle_plate"`
		Driver string `json:"driver_name"`
		Note   string `json:"note"`
		Lines  []struct {
			ID      int64    `json:"id"`
			Qty     float64  `json:"qty"`
			Serials []string `json:"serials"`
		} `json:"lines"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	for _, e := range []error{trimMax(&in.Plate, 20, "Biển số"), trimMax(&in.Driver, 200, "Tài xế"), trimMax(&in.Note, 300, "Ghi chú")} {
		if e != nil {
			return e
		}
	}
	day := platform.Today()
	if in.Date != "" {
		if day, err = platform.ParseDate(in.Date); err != nil {
			return err
		}
		if day.After(platform.Today()) {
			return platform.BadRequest("Ngày giao không được ở tương lai")
		}
	}
	out := map[string]any{"id": id}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if was, err := seen(ctx, tx, "sl_delivery", in.Key); err != nil || was > 0 {
			return err
		}
		x, err := lockSale(ctx, tx, p, "2010", id)
		if err != nil {
			return err
		}
		if x.Kind != "ORDER" || x.Status != "OPEN" {
			return platform.Conflict("Chỉ giao được đơn đã chốt")
		}
		shop, err := loadShop(ctx, tx, *x.Shop)
		if err != nil {
			return err
		}
		ids := []int64{}
		for _, l := range x.Lines {
			ids = append(ids, l.Sku)
		}
		skus, err := loadSkus(ctx, tx, ids)
		if err != nil {
			return err
		}
		before := x.share(x.value(func(l *soldT) float64 { return l.Delivered }))
		ms, once := []moved{}, map[int64]bool{}
		for i := range in.Lines {
			g := &in.Lines[i]
			g.Qty = r4(g.Qty)
			if g.Qty == 0 {
				continue
			}
			l := x.line(g.ID)
			if l == nil || once[g.ID] || !(g.Qty > 0) || g.Qty > l.Qty-l.Delivered+q9 {
				return platform.BadRequest("Số giao vượt số còn lại của đơn")
			}
			once[g.ID] = true
			if g.Serials, err = cleanSerials(g.Serials); err != nil {
				return err
			}
			if g.Serials, err = canon(ctx, tx, skus[l.Sku], g.Serials); err != nil {
				return err
			}
			if k := skus[l.Sku]; k.Serial && shop.stock {
				if err := enoughSerials(l.Name, g.Qty*l.Factor, g.Serials); err != nil {
					return err
				}
			}
			l.Delivered = r4(l.Delivered + g.Qty)
			ms = append(ms, moved{l.Sku, g.Qty * l.Factor, g.Serials})
		}
		if len(ms) == 0 {
			return platform.BadRequest("Nhập số lượng giao")
		}
		left := false
		for _, l := range x.Lines {
			left = left || l.Delivered < l.Qty-q9
		}
		if left && !shop.on("giao") {
			return platform.BadRequest("Điểm bán chưa bật giao nhiều đợt, phải giao đủ một lần")
		}
		docs := []int64{}
		if shop.stock {
			if err := wms.Release(ctx, tx, x.Hold); err != nil {
				return err
			}
			ws, err := wants(ctx, tx, shop, ms, false)
			if err != nil {
				return err
			}
			d, miss, err := wms.Sell(ctx, tx, p.UserID, shop.Sites, id, x.Code, x.CusName, day.Format("2006-01-02"), ws, true, shop.on("banam"))
			if err != nil {
				return err
			}
			docs, out["short"] = append(docs, d...), miss
		}
		var did int64
		amount := x.share(x.value(func(l *soldT) float64 { return l.Delivered })) - before
		if err := tx.QueryRow(ctx, `INSERT INTO sl_delivery (sale_id,no,client_key,deliver_on,vehicle_plate,driver_name,note,amount,doc_ids,created_by)
			VALUES ($1,(SELECT count(*)+1 FROM sl_delivery WHERE sale_id=$1),NULLIF($2,''),$3,NULLIF($4,''),NULLIF($5,''),NULLIF($6,''),$7,$8,$9) RETURNING id`, id, in.Key, day, in.Plate, in.Driver, in.Note, amount, docs, p.UserID).Scan(&did); err != nil {
			return err
		}
		for _, g := range in.Lines {
			if g.Qty == 0 {
				continue
			}
			if _, err := tx.Exec(ctx, `INSERT INTO sl_delivery_line (delivery_id,line_id,qty,serials) VALUES ($1,$2,$3,$4)`, did, g.ID, g.Qty, g.Serials); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE sl_sale_line SET delivered = $2, serials = serials || $3 WHERE id = $1`, g.ID, x.line(g.ID).Delivered, g.Serials); err != nil {
				return err
			}
		}
		if left {
			_, err = hold(ctx, tx, p.UserID, shop, x)
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE sl_sale SET status='DONE', done_at=now(), hold_docs='{}' WHERE id=$1`, id)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2010", "DELIVER", "sl_sale", id, nil, in, platform.ClientIP(r))
	platform.OK(w, out)
	return nil
}

func (s *Service) payOrder(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2010", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Key    string  `json:"client_key"`
		Method string  `json:"method"`
		Amount float64 `json:"amount"`
		Note   string  `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := trimMax(&in.Note, 300, "Ghi chú"); err != nil {
		return err
	}
	if !(in.Amount > 0) || !isVND(in.Amount) {
		return platform.BadRequest("Nhập số tiền thu")
	}
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if was, err := seen(ctx, tx, "sl_pay", in.Key); err != nil || was > 0 {
			return err
		}
		x, err := lockSale(ctx, tx, p, "2010", id)
		if err != nil {
			return err
		}
		if x.Kind != "ORDER" || x.Status == "CANCEL" {
			return platform.Conflict("Đơn đã hủy hoặc không phải đơn bán")
		}
		var paid, billed float64
		if err := tx.QueryRow(ctx, `SELECT COALESCE((SELECT sum(amount) FROM sl_pay WHERE sale_id=$1),0)::float8, (CASE WHEN status='DONE' THEN COALESCE((SELECT sum(amount) FROM sl_delivery WHERE sale_id=$1),0) ELSE total END - COALESCE((SELECT sum(amount) FROM sl_return WHERE sale_id=$1),0))::float8 FROM sl_sale WHERE id=$1`, id).Scan(&paid, &billed); err != nil {
			return err
		}
		if in.Amount > billed-paid {
			return platform.BadRequest("Đơn chỉ còn phải thu %s đ. Thu nợ chung của khách thì vào 2002.", strconv.FormatFloat(math.Max(billed-paid, 0), 'f', 0, 64))
		}
		return addPay(ctx, tx, p.UserID, id, in.Key, nil, in.Method, in.Amount, in.Note)
	}); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2010", "PAY", "sl_sale", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id})
	return nil
}

// ===== Đổi trả =====

func (s *Service) giveBack(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := canAny(p, rbac.Edit, "2006", "2010"); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Key     string `json:"client_key"`
		Method  string `json:"method"` // CASH | BANK | DEBT
		Restock bool   `json:"restock"`
		Note    string `json:"note"`
		Lines   []struct {
			ID      int64    `json:"id"`
			Qty     float64  `json:"qty"`
			Serials []string `json:"serials"`
		} `json:"lines"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := trimMax(&in.Note, 300, "Lý do"); err != nil {
		return err
	}
	if in.Note == "" {
		return platform.BadRequest("Ghi lý do trả hàng")
	}
	out := map[string]any{"id": id}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if was, err := seen(ctx, tx, "sl_return", in.Key); err != nil || was > 0 {
			return err
		}
		var kind string
		if err := tx.QueryRow(ctx, `SELECT kind FROM sl_sale WHERE id = $1`, id).Scan(&kind); err != nil {
			return err
		}
		screen := map[string]string{"POS": "2006", "ORDER": "2010"}[kind]
		if err := p.Require(screen, rbac.Edit); err != nil {
			return err
		}
		x, err := lockSale(ctx, tx, p, screen, id)
		if err != nil {
			return err
		}
		if !has([]string{"DONE", "OPEN"}, x.Status) {
			return platform.Conflict("Đơn chưa bán nên không có hàng để trả")
		}
		var shopOn []string
		if err := tx.QueryRow(ctx, `SELECT features FROM sl_shop WHERE id = $1`, *x.Shop).Scan(&shopOn); err != nil {
			return err
		}
		if kind == "POS" && !has(shopOn, "doitra") {
			return platform.BadRequest("Điểm bán chưa bật đổi trả (2009)")
		}
		back := func(l *soldT) float64 { return l.Returned }
		v0 := x.value(back)
		ms, once := []moved{}, map[int64]bool{}
		for i := range in.Lines {
			g := &in.Lines[i]
			if g.Qty = r4(g.Qty); g.Qty == 0 {
				continue
			}
			l := x.line(g.ID)
			if l == nil || once[g.ID] || !(g.Qty > 0) || g.Qty > l.Delivered-l.Returned+q9 {
				return platform.BadRequest("Số trả vượt số khách đã nhận")
			}
			once[g.ID] = true
			if g.Serials, err = cleanSerials(g.Serials); err != nil {
				return err
			}
			if len(l.Serials) > 0 {
				if err := enoughSerials(l.Name, g.Qty*l.Factor, g.Serials); err != nil {
					return err
				}
				var again bool
				if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sl_return_line WHERE line_id = $1 AND serials && $2)`, g.ID, g.Serials).Scan(&again); err != nil {
					return err
				}
				for _, n := range g.Serials {
					if !has(l.Serials, n) || again {
						return platform.BadRequest("Số seri %s không thuộc đơn này hoặc đã trả", n)
					}
				}
			}
			l.Returned = r4(l.Returned + g.Qty)
			ms = append(ms, moved{l.Sku, g.Qty * l.Factor, g.Serials})
		}
		if len(ms) == 0 {
			return platform.BadRequest("Chọn hàng khách trả")
		}
		v1 := x.value(back)
		amount := x.share(v1) - x.share(v0)
		code, err := platform.NextNo(ctx, tx, "TH", platform.Today())
		if err != nil {
			return err
		}
		docs := []int64{}
		if in.Restock {
			ws, err := wants(ctx, tx, &shopT{Features: shopOn}, ms, true)
			if err != nil {
				return err
			}
			d, err := wms.Restock(ctx, tx, p.UserID, id, code, x.CusName, platform.Today().Format("2006-01-02"), ws)
			if err != nil {
				return err
			}
			docs = append(docs, d...)
		}
		// Hoàn tiền tối đa bằng số khách đã trả thừa cho đơn này; phần còn lại trừ vào công nợ.
		var paid, billed float64
		if err := tx.QueryRow(ctx, `SELECT COALESCE((SELECT sum(amount) FROM sl_pay WHERE sale_id=$1),0)::float8, (CASE WHEN kind='POS' THEN total ELSE COALESCE((SELECT sum(amount) FROM sl_delivery WHERE sale_id=$1),0) END - COALESCE((SELECT sum(amount) FROM sl_return WHERE sale_id=$1),0))::float8 FROM sl_sale WHERE id=$1`, id).Scan(&paid, &billed); err != nil {
			return err
		}
		var rid int64
		if err := tx.QueryRow(ctx, `INSERT INTO sl_return (sale_id,code,client_key,return_on,amount,restock,doc_ids,note,created_by) VALUES ($1,$2,NULLIF($3,''),$4,$5,$6,$7,$8,$9) RETURNING id`, id, code, in.Key, platform.Today(), amount, in.Restock, docs, in.Note, p.UserID).Scan(&rid); err != nil {
			return err
		}
		for _, g := range in.Lines {
			if g.Qty == 0 {
				continue
			}
			if _, err := tx.Exec(ctx, `INSERT INTO sl_return_line (return_id,line_id,qty,serials) VALUES ($1,$2,$3,$4)`, rid, g.ID, g.Qty, g.Serials); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE sl_sale_line SET returned = $2 WHERE id = $1`, g.ID, x.line(g.ID).Returned); err != nil {
				return err
			}
		}
		refund := math.Min(amount, math.Max(0, paid-(billed-amount)))
		if in.Method == "DEBT" {
			if x.Customer == nil {
				return platform.BadRequest("Khách lẻ thì phải hoàn tiền mặt hoặc chuyển khoản")
			}
			refund = 0
		} else if err := method(in.Method); err != nil {
			return err
		}
		if refund > 0 {
			var shift *int64
			if err := tx.QueryRow(ctx, `SELECT max(id) FROM sl_shift WHERE shop_id = $1 AND user_id = $2 AND closed_at IS NULL`, *x.Shop, p.UserID).Scan(&shift); err != nil {
				return err
			}
			if shift == nil && has(shopOn, "ca") && in.Method == "CASH" && kind == "POS" {
				return platform.Conflict("Mở ca trước khi hoàn tiền mặt")
			}
			if err := addPay(ctx, tx, p.UserID, id, "", shift, in.Method, -refund, "Hoàn tiền "+code); err != nil {
				return err
			}
		}
		if x.Customer != nil && x.Gross > 0 && x.PointsEarned+x.PointsUsed > 0 {
			part := func(n int, v float64) int { return int(math.Round(float64(n) * v / x.Gross)) }
			if d := part(x.PointsUsed, v1) - part(x.PointsUsed, v0) - part(x.PointsEarned, v1) + part(x.PointsEarned, v0); d != 0 {
				if _, err := tx.Exec(ctx, `INSERT INTO sl_point (customer_id, sale_id, delta) VALUES ($1,$2,$3)`, *x.Customer, id, d); err != nil {
					return err
				}
			}
		}
		out["code"], out["amount"], out["refund"] = code, amount, refund
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2006", "RETURN", "sl_sale", id, nil, in, platform.ClientIP(r))
	platform.OK(w, out)
	return nil
}

func (s *Service) einvoice(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := canAny(p, rbac.Edit, "2006", "2010"); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		No string `json:"no"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := trimMax(&in.No, 50, "Số hóa đơn"); err != nil {
		return err
	}
	var old string
	if err := s.DB.QueryRow(ctx, `UPDATE sl_sale n SET einvoice_no = NULLIF($2,'') FROM sl_sale o WHERE o.id = n.id AND n.id = $1 AND (n.kind = 'POS' AND $3 OR n.kind = 'ORDER' AND $4) RETURNING COALESCE(o.einvoice_no,'')`, id, in.No, p.Can("2006", rbac.Edit), p.Can("2010", rbac.Edit)).Scan(&old); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2006", "EINVOICE", "sl_sale", id, old, in.No, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id})
	return nil
}

// ===== Danh sách và chi tiết =====

const billCols = `SELECT s.id, s.kind, s.status, s.code, s.shop_id, h.name AS shop, s.customer_id, COALESCE(c.name,'') AS customer, COALESCE(c.phone,'') AS phone, t.name AS table_name, COALESCE(s.label,'') AS label, s.sale_date, s.gross, s.discount, s.promo_id, s.promo_name, s.promo_amount, s.points_used, s.points_amount, s.points_earned,
	s.vat_percent, s.vat_amount, s.total, COALESCE(s.einvoice_no,'') AS einvoice_no, COALESCE(s.ship_to,'') AS ship_to, COALESCE(s.vehicle_plate,'') AS vehicle_plate, COALESCE(s.driver_name,'') AS driver_name, COALESCE(s.note,'') AS note, COALESCE(s.cancel_note,'') AS cancel_note, s.created_at, s.done_at, u.username AS created_by, a.username AS approved_by,
	COALESCE((SELECT sum(amount) FROM sl_pay WHERE sale_id = s.id),0) AS paid, COALESCE((SELECT sum(amount) FROM sl_return WHERE sale_id = s.id),0) AS returned,
	CASE WHEN s.kind = 'POS' THEN CASE WHEN s.status = 'DONE' THEN s.total ELSE 0 END ELSE COALESCE((SELECT sum(amount) FROM sl_delivery WHERE sale_id = s.id),0) END AS delivered,
	(SELECT string_agg(l.name || ' × ' || trim_scale(l.qty), ', ' ORDER BY l.seq) FROM sl_sale_line l WHERE l.sale_id = s.id) AS goods
	FROM sl_sale s JOIN sl_shop h ON h.id = s.shop_id JOIN sys_user u ON u.id = s.created_by LEFT JOIN sys_user a ON a.id = s.approved_by LEFT JOIN crm_customer c ON c.id = s.customer_id LEFT JOIN sl_table t ON t.id = s.table_id`

func (s *Service) bills(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	kind, screen := "ORDER", "2010"
	if r.URL.Query().Get("kind") == "POS" {
		kind, screen = "POS", "2006"
	}
	if err := p.Require(screen, rbac.View); err != nil {
		return err
	}
	from, to, err := qRange(r)
	if err != nil {
		return err
	}
	args := []any{kind, from, to}
	// Đơn chưa xong luôn hiện, dù lập ngoài khoảng ngày.
	cond := " WHERE s.kind = $1 AND (s.sale_date BETWEEN $2 AND $3 OR s.kind = 'ORDER' AND s.status IN ('QUOTE','WAIT','OPEN')) AND s.status <> 'TICKET'"
	if p.Scope(screen) != "ALL" {
		args = append(args, p.UserID)
		cond += " AND s.created_by = $" + strconv.Itoa(len(args))
	}
	if h := platform.QInt(r, "shop_id", 0); h > 0 {
		args = append(args, h)
		cond += " AND s.shop_id = $" + strconv.Itoa(len(args))
	}
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require(screen, rbac.Export); err != nil {
			return err
		}
		rows, err := s.DB.Query(ctx, `SELECT to_char(s.sale_date,'DD/MM/YYYY'), s.code, h.name, COALESCE(c.name,'Khách lẻ'), l.name, l.unit, l.qty::float8, l.price::float8, l.amount::float8, l.delivered::float8, l.returned::float8, s.total::float8, COALESCE(s.einvoice_no,''), COALESCE(s.note,'')
			FROM sl_sale s JOIN sl_shop h ON h.id = s.shop_id JOIN sl_sale_line l ON l.sale_id = s.id LEFT JOIN crm_customer c ON c.id = s.customer_id`+cond+` AND s.status <> 'CANCEL' ORDER BY s.sale_date, s.id, l.seq`, args...)
		if err != nil {
			return err
		}
		x, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) ([]any, error) { return r.Values() })
		if err != nil {
			return err
		}
		platform.Audit(ctx, s.DB, p.UserID, screen, "EXPORT", "sl_sale", from.Format("2006-01-02"), nil, nil, platform.ClientIP(r))
		return meta.WriteXLSX(w, map[string]string{"POS": "Hoa-don-", "ORDER": "Don-ban-"}[kind]+from.Format("20060102")+"-"+to.Format("20060102")+".xlsx", "Ban hang",
			[]string{"Ngày", "Số", "Điểm bán", "Khách", "Mặt hàng", "Đơn vị", "Số lượng", "Đơn giá", "Thành tiền", "Đã giao", "Trả lại", "Tổng đơn", "Số HĐĐT", "Ghi chú"}, x, []float64{12, 14, 20, 26, 34, 10, 10, 13, 15, 10, 10, 15, 16, 26})
	}
	b, err := wms.List(ctx, s.DB, billCols+cond+` ORDER BY s.sale_date DESC, s.id DESC LIMIT 2000`, args...)
	if err == nil {
		platform.OK(w, b)
	}
	return err
}

func (s *Service) bill(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var kind string
	var by int64
	if err := s.DB.QueryRow(ctx, `SELECT kind, created_by FROM sl_sale WHERE id = $1`, id).Scan(&kind, &by); err != nil {
		return err
	}
	screen := "2010"
	if kind == "POS" {
		screen = "2006"
		if !p.Can(screen, rbac.View) {
			screen = "2004"
		}
	}
	if err := p.Require(screen, rbac.View); err != nil {
		return err
	}
	if p.Scope(screen) != "ALL" && by != p.UserID {
		return platform.Forbidden("Đơn do người khác lập")
	}
	head, err := wms.One(ctx, s.DB, billCols+` WHERE s.id = $1`, id)
	if err != nil {
		return err
	}
	out := map[string]any{"head": head}
	for k, q := range map[string]string{
		"lines": `SELECT l.id, l.sku_id, l.name, l.unit, l.factor, l.qty, l.price, l.amount, l.options, l.manual, l.serials, COALESCE(l.note,'') AS note, l.warranty_months, l.delivered, l.returned, COALESCE(i.tracking LIKE '%SERIAL',false) AS serial,
			ARRAY(SELECT unnest(x.serials) FROM sl_return_line x WHERE x.line_id = l.id) AS back FROM sl_sale_line l JOIN sl_sku k ON k.id = l.sku_id LEFT JOIN wh_item i ON i.id = k.item_id WHERE l.sale_id = $1 ORDER BY l.seq`,
		"deliveries": `SELECT d.id, d.no, d.deliver_on, COALESCE(d.vehicle_plate,'') AS vehicle_plate, COALESCE(d.driver_name,'') AS driver_name, COALESCE(d.note,'') AS note, d.amount, u.username AS created_by, d.created_at,
			(SELECT jsonb_agg(jsonb_build_object('name',l.name,'unit',l.unit,'qty',x.qty,'price',l.price,'serials',x.serials) ORDER BY l.seq) FROM sl_delivery_line x JOIN sl_sale_line l ON l.id = x.line_id WHERE x.delivery_id = d.id) AS lines,
			ARRAY(SELECT code FROM wh_doc WHERE id = ANY(d.doc_ids)) AS docs FROM sl_delivery d JOIN sys_user u ON u.id = d.created_by WHERE d.sale_id = $1 ORDER BY d.no`,
		"pays": `SELECT x.id, x.paid_on, x.method, x.amount, COALESCE(x.note,'') AS note, u.username AS created_by, x.created_at FROM sl_pay x JOIN sys_user u ON u.id = x.created_by WHERE x.sale_id = $1 ORDER BY x.id`,
		"returns": `SELECT x.id, x.code, x.return_on, x.amount, x.restock, x.note, u.username AS created_by, (SELECT string_agg(l.name || ' × ' || trim_scale(y.qty), ', ') FROM sl_return_line y JOIN sl_sale_line l ON l.id = y.line_id WHERE y.return_id = x.id) AS goods
			FROM sl_return x JOIN sys_user u ON u.id = x.created_by WHERE x.sale_id = $1 ORDER BY x.id`,
		"held": `SELECT i.code, i.name, i.unit, sum(l.qty) AS qty FROM wh_doc d JOIN wh_doc_line l ON l.doc_id = d.id JOIN wh_item i ON i.id = l.item_id WHERE d.sale_id = $1 AND d.status = 'READY' GROUP BY i.id ORDER BY i.code`} {
		b, err := wms.List(ctx, s.DB, q, id)
		if err != nil {
			return err
		}
		out[k] = b
	}
	// Người bán cần biết khách còn được nợ bao nhiêu khi đơn chờ duyệt.
	var cus *int64
	if err := s.DB.QueryRow(ctx, `SELECT customer_id FROM sl_sale WHERE id = $1`, id).Scan(&cus); err != nil {
		return err
	}
	if cus != nil && seesDebt(p) {
		debt, limit, err := debtOf(ctx, s.DB, *cus)
		if err != nil {
			return err
		}
		out["debt"], out["credit_limit"] = debt, limit
	}
	platform.OK(w, out)
	return nil
}
