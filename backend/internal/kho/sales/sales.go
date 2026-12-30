// Package sales: phân hệ 20 — 2001 phiếu xuất bán (hạt nhựa) và 2002 công nợ khách mua.
//
// Công nợ = nợ đầu kỳ + tiền các phiếu xuất − tiền đã thu; không lưu số dư nên không bao giờ lệch với chứng từ.
package sales

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct{ DB *pgxpool.Pool }

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"20"}, Routes: s.Routes, Badges: s.badges}
}

func (s *Service) Routes(r chi.Router) {
	r.Get("/sales/customers", platform.H(s.customers))
	r.Post("/sales/customers", platform.H(s.addCustomer))
	r.Get("/sales/suggest", platform.H(s.suggest))
	r.Get("/sales/orders", platform.H(s.orders))
	r.Post("/sales/orders", platform.H(s.createOrder))
	r.Put("/sales/orders/{id}", platform.H(s.updateOrder))
	r.Post("/sales/orders/{id}/cancel", platform.H(s.cancelOrder))
	r.Get("/sales/debts", platform.H(s.debts))
	r.Get("/sales/debts/{id}", platform.H(s.ledger))
	r.Put("/sales/debts/{id}", platform.H(s.updateAccount))
	r.Post("/sales/receipts", platform.H(s.createReceipt))
	r.Post("/sales/receipts/{id}/cancel", platform.H(s.cancelReceipt))
	h := platform.H
	r.Get("/sales/shops", h(s.shops))
	r.Post("/sales/shops", h(s.saveShop))
	r.Get("/sales/products", h(s.products))
	r.Post("/sales/products", h(s.saveProduct))
	r.Delete("/sales/products/{id}", h(s.deleteProduct))
	r.Post("/sales/products/from-items", h(s.fromItems))
	r.Get("/sales/products/template", h(s.productTemplate))
	r.Post("/sales/products/import", h(s.importProducts))
	r.Get("/sales/catalog", h(s.catalog))
	r.Get("/sales/serials", h(s.serials))
	r.Get("/sales/prices", h(s.prices))
	r.Post("/sales/prices", h(s.savePrice))
	r.Delete("/sales/prices/{id}", h(s.deletePrice))
	r.Get("/sales/bills", h(s.bills))
	r.Get("/sales/bills/{id}", h(s.bill))
	r.Post("/sales/bills", h(s.saveOrder))
	r.Post("/sales/bills/{id}/step", h(s.stepOrder))
	r.Post("/sales/bills/{id}/deliver", h(s.deliver))
	r.Post("/sales/bills/{id}/pay", h(s.payOrder))
	r.Post("/sales/bills/{id}/return", h(s.giveBack))
	r.Post("/sales/bills/{id}/einvoice", h(s.einvoice))
	r.Get("/sales/pos", h(s.posState))
	r.Post("/sales/pos", h(s.savePOS))
	r.Post("/sales/pos/{id}/void", h(s.voidTicket))
	r.Post("/sales/pos/{id}/move", h(s.moveTicket))
	r.Post("/sales/shifts", h(s.openShift))
	r.Post("/sales/shifts/{id}/close", h(s.closeShift))
	r.Get("/sales/kitchen", h(s.kitchen))
	r.Post("/sales/kitchen", h(s.kitchenDone))
	r.Get("/sales/warranty", h(s.warranty))
	r.Get("/sales/report", h(s.report))
}

// requireDebt: công nợ là số liệu toàn công ty, phạm vi hẹp hơn ALL thì không xem được.
func requireDebt(p *rbac.Principal, op byte) error {
	if err := p.Require("2002", op); err != nil {
		return err
	}
	if p.Scope("2002") != "ALL" {
		return platform.Forbidden("Công nợ cần phạm vi ALL (màn 1002)")
	}
	return nil
}

func seesDebt(p *rbac.Principal) bool { return requireDebt(p, rbac.View) == nil }

// own: người không có phạm vi ALL chỉ thấy phiếu do mình lập.
func own(p *rbac.Principal, args *[]any) string {
	if p.Scope("2001") == "ALL" {
		return "TRUE"
	}
	*args = append(*args, p.UserID)
	return "o.created_by = $" + strconv.Itoa(len(*args))
}

func isVND(v float64) bool { return v == float64(int64(v)) && v < 1e15 && v > -1e15 }

func trimMax(s *string, max int, label string) error {
	*s = strings.Join(strings.Fields(*s), " ")
	if len([]rune(*s)) > max {
		return platform.BadRequest("%s tối đa %d ký tự", label, max)
	}
	return nil
}

func method(m string) error {
	if m != "CASH" && m != "BANK" {
		return platform.BadRequest("Hình thức thu phải là tiền mặt hoặc chuyển khoản")
	}
	return nil
}

// ===== Khách hàng & gợi ý =====

func (s *Service) customers(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if canAny(p, rbac.View, "2001", "2002", "2004", "2005", "2010") != nil {
		return platform.Forbidden("Không có quyền")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT c.id, c.name, COALESCE(c.phone,''), COALESCE(c.address,''),
		(COALESCE(a.opening_debt,0) + COALESCE((SELECT sum(debit-credit) FROM v_sl_entry e WHERE e.customer_id = c.id),0))::float8
		FROM crm_customer c LEFT JOIN sl_account a ON a.customer_id = c.id WHERE c.deleted_at IS NULL ORDER BY c.name`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var name, phone, addr string
		var debt float64
		if err := rows.Scan(&id, &name, &phone, &addr, &debt); err != nil {
			return err
		}
		x := map[string]any{"id": id, "name": name, "phone": phone, "address": addr}
		if seesDebt(p) {
			x["debt"] = debt
		}
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) addCustomer(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if canAny(p, rbac.Add, "2001", "2002", "2004", "2010") != nil {
		return platform.Forbidden("Không có quyền thêm khách")
	}
	var in struct {
		Name    string `json:"name"`
		Phone   string `json:"phone"`
		Address string `json:"address"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&in.Name, 200, "Tên khách"}, {&in.Phone, 40, "Điện thoại"}, {&in.Address, 500, "Địa chỉ"}} {
		if err := trimMax(x.v, x.n, x.l); err != nil {
			return err
		}
	}
	if in.Name == "" {
		return platform.BadRequest("Nhập tên khách hàng")
	}
	var dup bool
	if err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM crm_customer WHERE deleted_at IS NULL AND lower(btrim(name)) = lower($1))`, in.Name).Scan(&dup); err != nil {
		return err
	}
	if dup {
		return platform.Conflict("Đã có khách hàng tên “%s”", in.Name)
	}
	var id int64
	if err := s.DB.QueryRow(ctx, `INSERT INTO crm_customer (name, phone, address, owner_employee_id, department_id, created_by)
		VALUES ($1,NULLIF($2,''),NULLIF($3,''),$4,$5,$6) RETURNING id`, in.Name, in.Phone, in.Address, p.EmployeeID, p.DeptID, p.UserID).Scan(&id); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2001", "INSERT", "crm_customer", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id})
	return nil
}

// suggest: loại hạt kèm kg/bao, đơn giá lần gần nhất (ưu tiên lần bán cho chính khách này); nơi giao, xe đã dùng.
func (s *Service) suggest(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("2001", rbac.View); err != nil {
		return err
	}
	cus := platform.QInt(r, "customer_id", 0)
	args := []any{cus}
	cond := own(p, &args)
	rows, err := s.DB.Query(ctx, `SELECT DISTINCT ON (lower(l.product)) l.product, l.bag_kg::float8, l.unit_price::float8, o.customer_id = $1, o.out_date::text
		FROM sl_order_line l JOIN sl_order o ON o.id = l.order_id WHERE o.cancelled_at IS NULL AND `+cond+`
		ORDER BY lower(l.product), (o.customer_id = $1) DESC, o.out_date DESC, o.id DESC`, args...)
	if err != nil {
		return err
	}
	products := []map[string]any{}
	for rows.Next() {
		var n, d string
		var bk, up float64
		var same bool
		if err := rows.Scan(&n, &bk, &up, &same, &d); err != nil {
			rows.Close()
			return err
		}
		products = append(products, map[string]any{"product": n, "bag_kg": bk, "unit_price": up, "same_customer": same, "date": d})
	}
	rows.Close()
	list := func(col, extra string) ([]string, error) {
		rows, err := s.DB.Query(ctx, `SELECT o.`+col+` FROM sl_order o WHERE o.`+col+` IS NOT NULL AND ($1::bigint = $1) AND `+cond+extra+` GROUP BY 1 ORDER BY max(o.id) DESC LIMIT 20`, args...)
		if err != nil {
			return nil, err
		}
		v, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if v == nil {
			v = []string{}
		}
		return v, err
	}
	ship, err := list("ship_to", " AND o.customer_id = $1")
	if err != nil {
		return err
	}
	plates, err := list("vehicle_plate", "")
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"products": products, "ship_to": ship, "plates": plates})
	return nil
}

// ===== 2001 Phiếu xuất =====

type line struct {
	Product   string  `json:"product"`
	Bags      int     `json:"bags"`
	BagKg     float64 `json:"bag_kg"`
	ExtraKg   float64 `json:"extra_kg"`
	UnitPrice float64 `json:"unit_price"`
	Kg        float64 `json:"kg"`
	Amount    float64 `json:"amount"`
}

type orderInput struct {
	ClientKey    string  `json:"client_key"`
	OutDate      string  `json:"out_date"`
	CustomerID   int64   `json:"customer_id"`
	ShipTo       string  `json:"ship_to"`
	VehiclePlate string  `json:"vehicle_plate"`
	DriverName   string  `json:"driver_name"`
	VATPercent   float64 `json:"vat_percent"`
	Note         string  `json:"note"`
	Lines        []line  `json:"lines"`
	PaidNow      float64 `json:"paid_now"`
	PaidMethod   string  `json:"paid_method"`
}

func (in *orderInput) check() (time.Time, error) {
	d, err := platform.ParseDate(in.OutDate)
	if err != nil {
		return d, err
	}
	if d.After(platform.Today()) {
		return d, platform.BadRequest("Ngày xuất không được ở tương lai")
	}
	if in.CustomerID == 0 {
		return d, platform.BadRequest("Chọn khách hàng")
	}
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&in.ShipTo, 300, "Nơi giao"}, {&in.VehiclePlate, 20, "Biển số"}, {&in.DriverName, 200, "Tài xế"}, {&in.Note, 500, "Ghi chú"}, {&in.ClientKey, 60, "Mã phiên"}} {
		if err := trimMax(x.v, x.n, x.l); err != nil {
			return d, err
		}
	}
	in.VehiclePlate = strings.ToUpper(in.VehiclePlate)
	if in.VATPercent < 0 || in.VATPercent > 100 {
		return d, platform.BadRequest("Thuế VAT phải từ 0 đến 100%%")
	}
	if len(in.Lines) == 0 || len(in.Lines) > 50 {
		return d, platform.BadRequest("Phiếu cần từ 1 đến 50 dòng hàng")
	}
	for i := range in.Lines {
		l := &in.Lines[i]
		if err := trimMax(&l.Product, 200, "Tên hàng"); err != nil {
			return d, err
		}
		if l.Product == "" {
			return d, platform.BadRequest("Dòng %d: nhập loại hạt", i+1)
		}
		if l.Bags < 0 || l.Bags > 1_000_000 || l.BagKg < 0 || l.BagKg > 100_000 || l.ExtraKg < 0 || l.ExtraKg > 1_000_000 || l.UnitPrice < 0 || l.UnitPrice > 1e9 {
			return d, platform.BadRequest("Dòng %d: số bao, kg hoặc đơn giá không hợp lệ", i+1)
		}
		if l.Bags > 0 && l.BagKg == 0 {
			return d, platform.BadRequest("Dòng %d: nhập số kg mỗi bao", i+1)
		}
		if float64(l.Bags)*l.BagKg+l.ExtraKg <= 0 {
			return d, platform.BadRequest("Dòng %d: chưa có khối lượng", i+1)
		}
	}
	if in.PaidNow < 0 || !isVND(in.PaidNow) {
		return d, platform.BadRequest("Số tiền thu không hợp lệ")
	}
	if in.PaidNow > 0 {
		return d, method(in.PaidMethod)
	}
	return d, nil
}

func writeLines(ctx context.Context, tx pgx.Tx, id int64, lines []line) error {
	if _, err := tx.Exec(ctx, `DELETE FROM sl_order_line WHERE order_id = $1`, id); err != nil {
		return err
	}
	for i, l := range lines {
		if _, err := tx.Exec(ctx, `INSERT INTO sl_order_line (order_id, seq, product, bags, bag_kg, extra_kg, unit_price) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
			id, i+1, l.Product, l.Bags, l.BagKg, l.ExtraKg, l.UnitPrice); err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `UPDATE sl_order o SET bags = t.bags, kg = t.kg, amount = t.amount, vat_amount = round(t.amount * o.vat_percent / 100),
		total = t.amount + round(t.amount * o.vat_percent / 100)
		FROM (SELECT sum(bags) bags, sum(kg) kg, sum(amount) amount FROM sl_order_line WHERE order_id = $1) t WHERE o.id = $1`, id)
	return err
}

func customerExists(ctx context.Context, q platform.Querier, id int64) error {
	var ok bool
	if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM crm_customer WHERE id = $1 AND deleted_at IS NULL)`, id).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return platform.BadRequest("Khách hàng không tồn tại")
	}
	return nil
}

func addReceipt(ctx context.Context, tx pgx.Tx, uid int64, key string, d time.Time, cus int64, order *int64, amount float64, m, note string) (int64, string, error) {
	no, err := platform.NextNo(ctx, tx, "PT", d)
	if err != nil {
		return 0, "", err
	}
	var id int64
	err = tx.QueryRow(ctx, `INSERT INTO sl_receipt (receipt_no, client_key, received_on, customer_id, order_id, amount, method, note, created_by)
		VALUES ($1,NULLIF($2,''),$3,$4,$5,$6,$7,NULLIF($8,''),$9) RETURNING id`, no, key, d, cus, order, amount, m, note, uid).Scan(&id)
	return id, no, err
}

func (s *Service) createOrder(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("2001", rbac.Add); err != nil {
		return err
	}
	var in orderInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	d, err := in.check()
	if err != nil {
		return err
	}
	if in.PaidNow > 0 {
		if err := requireDebt(p, rbac.Add); err != nil {
			return platform.Forbidden("Không có quyền thu tiền (2002)")
		}
	}
	var id int64
	var no string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		// Mạng chập chờn, bấm Lưu hai lần: trả lại phiếu đã lưu, không tạo phiếu thứ hai
		if in.ClientKey != "" {
			if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, in.ClientKey); err != nil {
				return err
			}
			err := tx.QueryRow(ctx, `SELECT id, order_no FROM sl_order WHERE client_key = $1 AND created_by = $2`, in.ClientKey, p.UserID).Scan(&id, &no)
			if err != pgx.ErrNoRows {
				return err
			}
		}
		if err := customerExists(ctx, tx, in.CustomerID); err != nil {
			return err
		}
		var err error
		if no, err = platform.NextNo(ctx, tx, "XB", d); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `INSERT INTO sl_order (order_no, client_key, out_date, customer_id, ship_to, vehicle_plate, driver_name, vat_percent, note, created_by)
			VALUES ($1,NULLIF($2,''),$3,$4,NULLIF($5,''),NULLIF($6,''),NULLIF($7,''),$8,NULLIF($9,''),$10) RETURNING id`,
			no, in.ClientKey, d, in.CustomerID, in.ShipTo, in.VehiclePlate, in.DriverName, in.VATPercent, in.Note, p.UserID).Scan(&id); err != nil {
			return err
		}
		if err := writeLines(ctx, tx, id, in.Lines); err != nil {
			return err
		}
		if in.PaidNow > 0 {
			_, _, err = addReceipt(ctx, tx, p.UserID, "", d, in.CustomerID, &id, in.PaidNow, in.PaidMethod, "Thu khi xuất "+no)
		}
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2001", "INSERT", "sl_order", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id, "order_no": no})
	return nil
}

// lockOrder khóa phiếu để sửa / hủy; phiếu ngoài phạm vi hoặc đã hủy thì báo lỗi.
func lockOrder(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id int64) error {
	var by int64
	var cancelled bool
	if err := tx.QueryRow(ctx, `SELECT created_by, cancelled_at IS NOT NULL FROM sl_order WHERE id = $1 FOR UPDATE`, id).Scan(&by, &cancelled); err != nil {
		return err
	}
	if p.Scope("2001") != "ALL" && by != p.UserID {
		return platform.Forbidden("Phiếu do người khác lập")
	}
	if cancelled {
		return platform.Conflict("Phiếu đã hủy")
	}
	return nil
}

func (s *Service) updateOrder(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("2001", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in orderInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.PaidNow = 0
	d, err := in.check()
	if err != nil {
		return err
	}
	var old []map[string]any
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lockOrder(ctx, tx, p, id); err != nil {
			return err
		}
		if err := customerExists(ctx, tx, in.CustomerID); err != nil {
			return err
		}
		var moved bool
		if err := tx.QueryRow(ctx, `SELECT o.customer_id <> $2 AND EXISTS (SELECT 1 FROM sl_receipt t WHERE t.order_id = o.id AND t.cancelled_at IS NULL) FROM sl_order o WHERE o.id = $1`,
			id, in.CustomerID).Scan(&moved); err != nil {
			return err
		}
		if moved {
			return platform.Conflict("Phiếu đã có tiền thu kèm theo — hủy phiếu thu ở 2002 trước khi đổi khách")
		}
		var err error
		if old, err = loadOrders(ctx, tx, "o.id = $1", []any{id}); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE sl_order SET out_date=$2, customer_id=$3, ship_to=NULLIF($4,''), vehicle_plate=NULLIF($5,''), driver_name=NULLIF($6,''),
			vat_percent=$7, note=NULLIF($8,''), updated_by=$9, updated_at=now() WHERE id=$1`,
			id, d, in.CustomerID, in.ShipTo, in.VehiclePlate, in.DriverName, in.VATPercent, in.Note, p.UserID); err != nil {
			return err
		}
		return writeLines(ctx, tx, id, in.Lines)
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2001", "UPDATE", "sl_order", id, old, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true, "id": id})
	return nil
}

func reason(r *http.Request) (string, error) {
	var in struct {
		Note string `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return "", err
	}
	if err := trimMax(&in.Note, 300, "Lý do"); err != nil {
		return "", err
	}
	if in.Note == "" {
		return "", platform.BadRequest("Ghi lý do hủy")
	}
	return in.Note, nil
}

func (s *Service) cancelOrder(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("2001", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	note, err := reason(r)
	if err != nil {
		return err
	}
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lockOrder(ctx, tx, p, id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE sl_order SET cancelled_at = now(), cancelled_by = $2, cancel_note = $3 WHERE id = $1`, id, p.UserID, note)
		return err
	}); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2001", "CANCEL", "sl_order", id, nil, note, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

type rowsQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

func loadOrders(ctx context.Context, q rowsQuerier, cond string, args []any) ([]map[string]any, error) {
	rows, err := q.Query(ctx, `SELECT o.id, o.order_no, o.out_date::text, o.customer_id, c.name, COALESCE(o.ship_to,''), COALESCE(o.vehicle_plate,''), COALESCE(o.driver_name,''),
		o.bags, o.kg::float8, o.amount::float8, o.vat_percent::float8, o.vat_amount::float8, o.total::float8, COALESCE(o.note,''), u.username, o.cancelled_at, COALESCE(o.cancel_note,''),
		COALESCE((SELECT sum(t.amount) FROM sl_receipt t WHERE t.order_id = o.id AND t.cancelled_at IS NULL),0)::float8,
		(SELECT jsonb_agg(jsonb_build_object('product', l.product, 'bags', l.bags, 'bag_kg', l.bag_kg, 'extra_kg', l.extra_kg, 'unit_price', l.unit_price, 'kg', l.kg, 'amount', l.amount)
			ORDER BY l.seq) FROM sl_order_line l WHERE l.order_id = o.id)
		FROM sl_order o JOIN crm_customer c ON c.id = o.customer_id JOIN sys_user u ON u.id = o.created_by
		WHERE `+cond+` ORDER BY o.out_date DESC, o.id DESC`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, cus int64
		var no, d, cname, ship, plate, driver, note, by, cn string
		var bags int
		var kg, amt, vp, va, total, paid float64
		var ca *time.Time
		var lines []line
		if err := rows.Scan(&id, &no, &d, &cus, &cname, &ship, &plate, &driver, &bags, &kg, &amt, &vp, &va, &total, &note, &by, &ca, &cn, &paid, &lines); err != nil {
			return nil, err
		}
		out = append(out, map[string]any{"id": id, "order_no": no, "out_date": d, "customer_id": cus, "customer_name": cname, "ship_to": ship, "vehicle_plate": plate,
			"driver_name": driver, "bags": bags, "kg": kg, "amount": amt, "vat_percent": vp, "vat_amount": va, "total": total, "note": note, "created_by": by,
			"cancelled_at": ca, "cancel_note": cn, "paid_now": paid, "lines": lines})
	}
	return out, rows.Err()
}

func qRange(r *http.Request) (time.Time, time.Time, error) {
	today := platform.Today()
	from, err := platform.QDate(r, "from", today.AddDate(0, 0, 1-today.Day()))
	if err != nil {
		return from, from, err
	}
	to, err := platform.QDate(r, "to", today)
	if err == nil && to.Before(from) {
		err = platform.BadRequest("Khoảng ngày không hợp lệ")
	}
	return from, to, err
}

func (s *Service) orders(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("2001", rbac.View); err != nil {
		return err
	}
	from, to, err := qRange(r)
	if err != nil {
		return err
	}
	args := []any{from, to}
	cond := "o.out_date BETWEEN $1 AND $2"
	if c := platform.QInt(r, "customer_id", 0); c != 0 {
		args = append(args, c)
		cond += " AND o.customer_id = $" + strconv.Itoa(len(args))
	}
	cond += " AND " + own(p, &args)
	xlsx := r.URL.Query().Get("format") == "xlsx"
	if xlsx {
		if err := p.Require("2001", rbac.Export); err != nil {
			return err
		}
		cond += " AND o.cancelled_at IS NULL"
	}
	out, err := loadOrders(ctx, s.DB, cond, args)
	if err != nil {
		return err
	}
	if !xlsx {
		platform.OK(w, out)
		return nil
	}
	rows := [][]any{}
	var bags int
	var kg, amt float64
	for _, o := range out {
		for _, l := range o["lines"].([]line) {
			bags, kg, amt = bags+l.Bags, kg+l.Kg, amt+l.Amount
			rows = append(rows, []any{o["out_date"], o["order_no"], o["customer_name"], o["ship_to"], o["vehicle_plate"], l.Product, l.Bags, l.BagKg, l.ExtraKg, l.Kg, l.UnitPrice, l.Amount, o["vat_percent"], o["note"]})
		}
	}
	rows = append(rows, []any{"", "", "TỔNG CỘNG (chưa VAT)", "", "", "", bags, "", "", kg, "", amt})
	platform.Audit(ctx, s.DB, p.UserID, "2001", "EXPORT", "sl_order", from.Format("2006-01-02"), nil, nil, platform.ClientIP(r))
	return meta.WriteXLSX(w, "Xuat-ban-"+from.Format("20060102")+"-"+to.Format("20060102")+".xlsx", "Xuat ban",
		[]string{"Ngày", "Số phiếu", "Khách hàng", "Nơi giao", "Biển số", "Loại hạt", "Số bao", "Kg/bao", "Kg lẻ", "Tổng kg", "Đơn giá/kg", "Thành tiền", "VAT %", "Ghi chú"}, rows,
		[]float64{12, 14, 28, 28, 12, 22, 9, 9, 9, 12, 12, 16, 8, 28})
}

// ===== 2002 Công nợ =====

func (s *Service) debts(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := requireDebt(p, rbac.View); err != nil {
		return err
	}
	// Tiền thu trừ dần vào phiếu cũ nhất, nên quá hạn = phần nợ vượt quá các phiếu còn trong hạn.
	rows, err := s.DB.Query(ctx, `WITH x AS (
		SELECT c.id, c.name, COALESCE(c.phone,'') phone, COALESCE(c.address,'') address, COALESCE(a.opening_debt,0) opening, a.term_days, a.credit_limit, a.price_list_id,
			COALESCE(sum(e.debit),0) sold, COALESCE(sum(e.credit),0) received,
			COALESCE(sum(e.debit) FILTER (WHERE a.term_days IS NULL OR e.d >= $1::date - a.term_days),0) in_term,
			max(e.d) FILTER (WHERE e.kind IN ('ORDER','DELIVERY','POS')) last_order, max(e.d) FILTER (WHERE e.kind IN ('RECEIPT','PAY') AND e.credit > 0) last_receipt
		FROM crm_customer c LEFT JOIN sl_account a ON a.customer_id = c.id LEFT JOIN v_sl_entry e ON e.customer_id = c.id
		WHERE c.deleted_at IS NULL AND (a.customer_id IS NOT NULL OR e.id IS NOT NULL) GROUP BY c.id, a.customer_id)
		SELECT id, name, phone, address, opening::float8, term_days, sold::float8, received::float8, (opening + sold - received)::float8,
			CASE WHEN term_days IS NULL THEN 0 ELSE GREATEST(opening + sold - received - in_term, 0) END::float8,
			COALESCE(last_order::text,''), COALESCE(last_receipt::text,''), credit_limit::float8, price_list_id
		FROM x ORDER BY opening + sold - received DESC, name`, platform.Today())
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var name, phone, addr, lo, lr string
		var op, sold, rec, debt, over float64
		var term *int
		var limit *float64
		var plist *int64
		if err := rows.Scan(&id, &name, &phone, &addr, &op, &term, &sold, &rec, &debt, &over, &lo, &lr, &limit, &plist); err != nil {
			return err
		}
		out = append(out, map[string]any{"customer_id": id, "name": name, "phone": phone, "address": addr, "opening_debt": op, "term_days": term, "sold": sold,
			"received": rec, "debt": debt, "overdue": over, "last_order": lo, "last_receipt": lr, "credit_limit": limit, "price_list_id": plist})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("2002", rbac.Export); err != nil {
			return err
		}
		x := [][]any{}
		for _, o := range out {
			x = append(x, []any{o["name"], o["phone"], o["address"], o["opening_debt"], o["sold"], o["received"], o["debt"], o["overdue"], o["last_order"], o["last_receipt"]})
		}
		return meta.WriteXLSX(w, "Cong-no-khach-hang-"+platform.Today().Format("20060102")+".xlsx", "Cong no",
			[]string{"Khách hàng", "Điện thoại", "Địa chỉ", "Nợ đầu kỳ", "Đã bán", "Đã thu", "Còn nợ", "Quá hạn", "Xuất gần nhất", "Thu gần nhất"}, x,
			[]float64{30, 14, 34, 16, 16, 16, 16, 16, 14, 14})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) ledger(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := requireDebt(p, rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	from, to, err := qRange(r)
	if err != nil {
		return err
	}
	var name string
	var opening float64
	if err := s.DB.QueryRow(ctx, `SELECT c.name, (COALESCE((SELECT opening_debt FROM sl_account WHERE customer_id = c.id),0)
		+ COALESCE((SELECT sum(debit-credit) FROM v_sl_entry WHERE customer_id = c.id AND d < $2),0))::float8 FROM crm_customer c WHERE c.id = $1`, id, from).Scan(&name, &opening); err != nil {
		return err
	}
	rows, err := s.DB.Query(ctx, `SELECT e.d::text, e.kind, e.id, e.no, e.debit::float8, e.credit::float8,
		COALESCE(CASE WHEN e.kind = 'ORDER' THEN (SELECT string_agg(l.product || ': ' || l.bags || ' bao, ' || trim_scale(l.kg) || ' kg × ' || trim_scale(l.unit_price), '; ' ORDER BY l.seq) FROM sl_order_line l WHERE l.order_id = e.id)
			WHEN e.kind = 'RECEIPT' THEN (SELECT CASE t.method WHEN 'CASH' THEN 'Tiền mặt' ELSE 'Chuyển khoản' END || COALESCE(' · ' || t.note, '') FROM sl_receipt t WHERE t.id = e.id)
			WHEN e.kind = 'DELIVERY' THEN (SELECT 'Đợt ' || d.no || ': ' || (SELECT string_agg(l.name || ' ' || trim_scale(x.qty) || ' ' || l.unit || ' × ' || replace(to_char(l.price,'FM999G999G999G990'),',','.'), '; ' ORDER BY l.seq) FROM sl_delivery_line x JOIN sl_sale_line l ON l.id = x.line_id WHERE x.delivery_id = d.id) FROM sl_delivery d WHERE d.id = e.id)
			WHEN e.kind = 'POS' THEN (SELECT string_agg(l.name || ' ' || trim_scale(l.qty) || ' ' || l.unit || ' × ' || replace(to_char(l.price,'FM999G999G999G990'),',','.'), '; ' ORDER BY l.seq) FROM sl_sale_line l WHERE l.sale_id = e.id)
			WHEN e.kind = 'RETURN' THEN (SELECT 'Trả hàng · ' || note FROM sl_return WHERE id = e.id)
			WHEN e.kind = 'PAY' THEN (SELECT CASE method WHEN 'CASH' THEN 'Tiền mặt' ELSE 'Chuyển khoản' END || COALESCE(' · ' || note, '') FROM sl_pay WHERE id = e.id) END,'')
		FROM v_sl_entry e WHERE e.customer_id = $1 AND e.d BETWEEN $2 AND $3 ORDER BY e.d, e.credit > 0, e.kind, e.id`, id, from, to)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	x := [][]any{{"", "", "Nợ đầu kỳ", "", "", opening}}
	bal := opening
	for rows.Next() {
		var d, kind, no, info string
		var eid int64
		var dr, cr float64
		if err := rows.Scan(&d, &kind, &eid, &no, &dr, &cr, &info); err != nil {
			return err
		}
		bal += dr - cr
		out = append(out, map[string]any{"date": d, "kind": kind, "id": eid, "no": no, "debit": dr, "credit": cr, "info": info, "balance": bal})
		x = append(x, []any{d, no, info, dr, cr, bal})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("2002", rbac.Export); err != nil {
			return err
		}
		x = append(x, []any{"", "", "CÒN NỢ CUỐI KỲ · " + name, "", "", bal})
		return meta.WriteXLSX(w, "So-cong-no-"+strconv.FormatInt(id, 10)+".xlsx", "So cong no",
			[]string{"Ngày", "Chứng từ", "Diễn giải", "Tiền hàng", "Đã thu", "Còn nợ"}, x, []float64{12, 14, 60, 16, 16, 16})
	}
	platform.OK(w, map[string]any{"name": name, "opening": opening, "closing": bal, "entries": out})
	return nil
}

func (s *Service) updateAccount(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := requireDebt(p, rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		OpeningDebt float64  `json:"opening_debt"`
		TermDays    *int     `json:"term_days"`
		Limit       *float64 `json:"credit_limit"`
		PriceList   *int64   `json:"price_list_id"`
		Phone       string   `json:"phone"`
		Address     string   `json:"address"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if !isVND(in.OpeningDebt) {
		return platform.BadRequest("Nợ đầu kỳ phải là số tiền nguyên")
	}
	if in.TermDays != nil && (*in.TermDays < 0 || *in.TermDays > 365) {
		return platform.BadRequest("Hạn thanh toán từ 0 đến 365 ngày")
	}
	if in.Limit != nil && (*in.Limit < 0 || !isVND(*in.Limit)) {
		return platform.BadRequest("Hạn mức nợ phải là số tiền nguyên không âm")
	}
	if err := trimMax(&in.Phone, 40, "Điện thoại"); err != nil {
		return err
	}
	if err := trimMax(&in.Address, 500, "Địa chỉ"); err != nil {
		return err
	}
	var old float64
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		ct, err := tx.Exec(ctx, `UPDATE crm_customer SET phone = NULLIF($2,''), address = NULLIF($3,''), updated_at = now() WHERE id = $1 AND deleted_at IS NULL`, id, in.Phone, in.Address)
		if err != nil {
			return err
		}
		if ct.RowsAffected() == 0 {
			return platform.NotFound("Không tìm thấy khách hàng")
		}
		if err := tx.QueryRow(ctx, `SELECT COALESCE((SELECT opening_debt FROM sl_account WHERE customer_id = $1),0)::float8`, id).Scan(&old); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO sl_account (customer_id, opening_debt, term_days, updated_by, credit_limit, price_list_id) VALUES ($1,$2,$3,$4,$5,$6)
			ON CONFLICT (customer_id) DO UPDATE SET opening_debt = EXCLUDED.opening_debt, term_days = EXCLUDED.term_days, credit_limit = EXCLUDED.credit_limit, price_list_id = EXCLUDED.price_list_id, updated_by = EXCLUDED.updated_by, updated_at = now()`,
			id, in.OpeningDebt, in.TermDays, p.UserID, in.Limit, in.PriceList)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2002", "UPDATE", "sl_account", id, map[string]any{"opening_debt": old}, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) createReceipt(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := requireDebt(p, rbac.Add); err != nil {
		return err
	}
	var in struct {
		ClientKey  string  `json:"client_key"`
		CustomerID int64   `json:"customer_id"`
		ReceivedOn string  `json:"received_on"`
		Amount     float64 `json:"amount"`
		Method     string  `json:"method"`
		Note       string  `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	d, err := platform.ParseDate(in.ReceivedOn)
	if err != nil {
		return err
	}
	if d.After(platform.Today()) {
		return platform.BadRequest("Ngày thu không được ở tương lai")
	}
	if in.Amount <= 0 || !isVND(in.Amount) {
		return platform.BadRequest("Nhập số tiền thu (số nguyên, lớn hơn 0)")
	}
	if err := method(in.Method); err != nil {
		return err
	}
	if err := trimMax(&in.Note, 300, "Ghi chú"); err != nil {
		return err
	}
	if err := trimMax(&in.ClientKey, 60, "Mã phiên"); err != nil {
		return err
	}
	var id int64
	var no string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if in.ClientKey != "" {
			if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, in.ClientKey); err != nil {
				return err
			}
			err := tx.QueryRow(ctx, `SELECT id, receipt_no FROM sl_receipt WHERE client_key = $1 AND created_by = $2`, in.ClientKey, p.UserID).Scan(&id, &no)
			if err != pgx.ErrNoRows {
				return err
			}
		}
		if err := customerExists(ctx, tx, in.CustomerID); err != nil {
			return err
		}
		var err error
		id, no, err = addReceipt(ctx, tx, p.UserID, in.ClientKey, d, in.CustomerID, nil, in.Amount, in.Method, in.Note)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2002", "INSERT", "sl_receipt", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id, "receipt_no": no})
	return nil
}

func (s *Service) cancelReceipt(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := requireDebt(p, rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	note, err := reason(r)
	if err != nil {
		return err
	}
	ct, err := s.DB.Exec(ctx, `UPDATE sl_receipt SET cancelled_at = now(), cancelled_by = $2, cancel_note = $3 WHERE id = $1 AND cancelled_at IS NULL`, id, p.UserID, note)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return platform.Conflict("Phiếu thu không tồn tại hoặc đã hủy")
	}
	platform.Audit(ctx, s.DB, p.UserID, "2002", "CANCEL", "sl_receipt", id, nil, note, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
