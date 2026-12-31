package system

import (
	"bytes"
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/xuri/excelize/v2"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// 1010 – Sổ Excel dự phòng: tải về kèm danh mục mới nhất, ghi khi web ngừng, nạp lại sau (book_import.go).
// Mẫu so-du-phong.xlsx do scripts/so-du-phong-mau.py dựng.

//go:embed so-du-phong.xlsx
var bookTemplate []byte

const bookFirst, bookLast = 5, 1004 // dòng ghi đầu và cuối của các trang ghi

// bookIDCell: mã của sổ, để nhận ra dòng đã nạp.
const bookIDSheet, bookIDCell = "DM Khác", "J1"

// Nhãn trong danh sách chọn. Trùng nhãn thì thêm #id cho khỏi lẫn.
const (
	sqlBookGoods = `SELECT k.id, k.code AS code, p.name || CASE WHEN k.name <> '' THEN ' ' || k.name ELSE '' END AS name, COALESCE(p.category,'') AS cat, p.unit AS unit, COALESCE(k.price, p.price, 0)::float8 AS price
		FROM sl_sku k JOIN sl_product p ON p.id = k.product_id WHERE k.is_active AND p.is_active ORDER BY p.category NULLS LAST, k.code`
	sqlBookItems = `SELECT i.id, i.code, i.name, COALESCE(i.category,''), i.unit, COALESCE((SELECT sum(l.total) FROM wh_lot l WHERE l.item_id = i.id), 0)::float8, COALESCE(i.min_stock,0)::float8, i.tracking
		FROM wh_item i WHERE i.is_active ORDER BY i.code`
	sqlBookCustomers = `SELECT c.id, c.name, COALESCE(c.phone,''), (COALESCE((SELECT opening_debt FROM sl_account a WHERE a.customer_id = c.id), 0) + COALESCE((SELECT sum(debit-credit) FROM v_sl_entry e WHERE e.customer_id = c.id), 0))::float8
		FROM crm_customer c WHERE c.deleted_at IS NULL ORDER BY c.name, c.id`
	sqlBookStaff = `SELECT e.id, e.emp_code, e.full_name, COALESCE(d.name,'') FROM hr_employee e LEFT JOIN hr_department d ON d.id = e.dept_id WHERE e.deleted_at IS NULL AND e.leave_date IS NULL ORDER BY e.emp_code`
	// Bán một đơn vị thì trừ kho bao nhiêu; combo tách tới nguyên liệu.
	sqlBookParts = `WITH RECURSIVE t AS (
		SELECT k.id AS root, k.id AS sku, 1::numeric AS qty, 0 AS lv FROM sl_sku k WHERE k.is_active
		UNION ALL SELECT t.root, x.sku_id, t.qty * x.qty, t.lv + 1 FROM t JOIN sl_sku k ON k.id = t.sku JOIN sl_part x ON x.product_id = k.product_id AND x.sku_id IS NOT NULL WHERE t.lv < 5
	), u AS (
		SELECT t.root, k.item_id AS item, t.qty FROM t JOIN sl_sku k ON k.id = t.sku WHERE k.item_id IS NOT NULL
		UNION ALL SELECT t.root, x.item_id, t.qty * x.qty FROM t JOIN sl_sku k ON k.id = t.sku JOIN sl_part x ON x.product_id = k.product_id AND x.item_id IS NOT NULL
	) SELECT k.code, i.code, sum(u.qty)::float8 FROM u JOIN sl_sku k ON k.id = u.root JOIN sl_product p ON p.id = k.product_id AND p.is_active JOIN wh_item i ON i.id = u.item GROUP BY 1, 2 ORDER BY 1, 2`
)

type goods struct {
	ID                    int64
	Code, Name, Cat, Unit string
	Price                 float64
}
type stockItem struct {
	ID                    int64
	Code, Name, Cat, Unit string
	Left, Min             float64
	Track                 string // NONE | LOT | SERIAL
}
type customer struct {
	ID          int64
	Name, Phone string
	Debt        float64
}
type staff struct {
	ID               int64
	Code, Name, Dept string
}
type named struct {
	ID   int64
	Name string
}

func collect[T any](ctx context.Context, db *pgxpool.Pool, sql string) ([]T, error) {
	rows, err := db.Query(ctx, sql)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[T])
}

// labels: nhãn → id, nhãn trùng thì thêm #id.
type labels struct {
	list []string
	id   map[string]int64
}

func label[T any](xs []T, f func(T) (int64, string)) labels {
	n := map[string]int{}
	for _, x := range xs {
		_, s := f(x)
		n[s]++
	}
	out := labels{id: map[string]int64{}}
	for _, x := range xs {
		id, s := f(x)
		if n[s] > 1 {
			s = fmt.Sprintf("%s #%d", s, id)
		}
		out.list, out.id[s] = append(out.list, s), id
	}
	return out
}

// bookData: danh mục dùng cho cả lúc tải sổ và lúc nạp sổ.
type bookData struct {
	goods                                           []goods
	items                                           []stockItem
	cus                                             []customer
	staff                                           []staff
	lGoods, lItems, lCus, lStaff, lSite, lShop, lCT labels
}

func loadBook(ctx context.Context, db *pgxpool.Pool) (b bookData, err error) {
	if b.goods, err = collect[goods](ctx, db, sqlBookGoods); err != nil {
		return
	}
	if b.items, err = collect[stockItem](ctx, db, sqlBookItems); err != nil {
		return
	}
	if b.cus, err = collect[customer](ctx, db, sqlBookCustomers); err != nil {
		return
	}
	if b.staff, err = collect[staff](ctx, db, sqlBookStaff); err != nil {
		return
	}
	b.lGoods = label(b.goods, func(x goods) (int64, string) { return x.ID, x.Code + " · " + x.Name })
	b.lItems = label(b.items, func(x stockItem) (int64, string) { return x.ID, x.Code + " · " + x.Name })
	b.lStaff = label(b.staff, func(x staff) (int64, string) { return x.ID, x.Code + " · " + x.Name })
	b.lCus = label(b.cus, func(x customer) (int64, string) {
		if x.Phone != "" {
			return x.ID, x.Name + " · " + x.Phone
		}
		return x.ID, x.Name
	})
	for _, x := range []struct {
		to  *labels
		sql string
	}{
		{&b.lSite, `SELECT id, code || ' · ' || name FROM wh_site WHERE is_active ORDER BY code`},
		{&b.lShop, `SELECT id, name FROM sl_shop WHERE is_active AND 'quay' = ANY(features) ORDER BY id`},
		{&b.lCT, `SELECT id, name FROM ld_cargo_type WHERE deleted_at IS NULL ORDER BY name`},
	} {
		var ns []named
		if ns, err = collect[named](ctx, db, x.sql); err != nil {
			return
		}
		*x.to = label(ns, func(n named) (int64, string) { return n.ID, n.Name })
	}
	return
}

// book: tải sổ, điền danh mục tại thời điểm này.
func (s *Service) book(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("1010", rbac.View); err != nil {
		return err
	}
	d, err := loadBook(ctx, s.DB)
	if err != nil {
		return err
	}
	id := make([]byte, 8)
	if _, err := rand.Read(id); err != nil {
		return err
	}
	now := time.Now().In(platform.VN)
	x, err := s.fillBook(ctx, d, now.Format("20060102-")+hex.EncodeToString(id), now)
	if err != nil {
		return err
	}
	defer x.Close()
	platform.Audit(ctx, s.DB, p.UserID, "1010", "DOWNLOAD", "sys_book", nil, nil, map[string]any{"at": now}, platform.ClientIP(r))
	name := "so-du-phong-" + now.Format("2006-01-02-1504") + ".xlsx"
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, name, url.PathEscape(name)))
	return x.Write(w)
}

func (s *Service) fillBook(ctx context.Context, d bookData, id string, now time.Time) (*excelize.File, error) {
	x, err := excelize.OpenReader(bytes.NewReader(bookTemplate))
	if err != nil {
		return nil, err
	}
	side := []excelize.Border{}
	for _, t := range []string{"left", "right", "top", "bottom"} {
		side = append(side, excelize.Border{Type: t, Color: "#D5DAE1", Style: 1})
	}
	style := func(fmt string) int {
		n, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Family: "Arial", Size: 10}, Border: side, CustomNumFmt: &fmt})
		return n
	}
	text, qty, money := style("@"), style("General"), style("#,##0;-#,##0;0")
	var fail error
	// put ghi một dòng: chuỗi bắt đầu bằng "=" là công thức
	put := func(sheet string, row int, vs []any, st ...int) {
		for i, v := range vs {
			c, _ := excelize.CoordinatesToCellName(i+1, row)
			var err error
			if f, ok := v.(formula); ok {
				err = x.SetCellFormula(sheet, c, string(f))
			} else {
				err = x.SetCellValue(sheet, c, v)
			}
			if err == nil {
				k := text
				if i < len(st) && st[i] != 0 {
					k = st[i]
				}
				err = x.SetCellStyle(sheet, c, c, k)
			}
			if fail == nil {
				fail = err
			}
		}
	}
	rng := func(sheet, col string) string {
		return fmt.Sprintf("'%s'!$%s$%d:$%s$%d", sheet, col, bookFirst, col, bookLast)
	}
	sum := func(sheet, val, by string, key string, more ...string) string {
		f := "SUMIFS(" + rng(sheet, val) + "," + rng(sheet, by) + "," + key
		for i := 0; i+1 < len(more); i += 2 {
			f += "," + rng(sheet, more[i]) + ",\"" + more[i+1] + "\""
		}
		return f + ")"
	}
	parts, err := collect[struct {
		Sku, Item string
		Qty       float64
	}](ctx, s.DB, sqlBookParts)
	if err != nil {
		return nil, err
	}
	for i, g := range d.goods {
		n := bookFirst + i
		k := fmt.Sprintf("$B%d", n)
		put("DM Hàng bán", n, []any{d.lGoods.list[i], g.Code, g.Name, g.Cat, g.Unit, g.Price, formula(sum("Bán hàng", "I", "G", k)), formula(sum("Bán hàng", "M", "G", k))}, 0, 0, 0, 0, 0, money, qty, money)
	}
	for i, l := range parts {
		n := bookFirst + i
		put("DM Định lượng", n, []any{l.Sku, l.Item, l.Qty, formula(fmt.Sprintf("%s*C%d", sum("Bán hàng", "I", "G", fmt.Sprintf("$A%d", n)), n))}, 0, 0, qty, qty)
	}
	end := bookFirst + max(len(parts), 1) - 1
	for i, t := range d.items {
		n := bookFirst + i
		k := fmt.Sprintf("$B%d", n)
		put("Tồn kho", n, []any{d.lItems.list[i], t.Code, t.Name, t.Cat, t.Unit, t.Left, formula(sum("Nhập xuất kho", "H", "F", k, "B", "Nhập")), formula(sum("Nhập xuất kho", "H", "F", k, "B", "Xuất")),
			formula(fmt.Sprintf("SUMIFS('DM Định lượng'!$D$%d:$D$%d,'DM Định lượng'!$B$%d:$B$%d,%s)", bookFirst, end, bookFirst, end, k)),
			formula(fmt.Sprintf("F%d+G%d-H%d-I%d", n, n, n, n)), t.Min, formula(fmt.Sprintf(`IF(J%d<0,"Âm kho",IF(AND(K%d>0,J%d<K%d),"Dưới tối thiểu",""))`, n, n, n, n)), map[string]string{"LOT": "Lô", "SERIAL": "Serial"}[t.Track]},
			0, 0, 0, 0, 0, qty, qty, qty, qty, qty, qty)
	}
	for i, c := range d.cus {
		n := bookFirst + i
		k := fmt.Sprintf("$A%d", n)
		put("DM Khách", n, []any{d.lCus.list[i], c.Name, c.Phone, c.Debt, formula(sum("Bán hàng", "M", "E", k, "N", "Ghi nợ")), formula(sum("Thu chi", "E", "D", k, "B", "Thu")), formula(fmt.Sprintf("D%d+E%d-F%d", n, n, n))}, 0, 0, 0, money, money, money, money)
	}
	for i, e := range d.staff {
		put("DM Nhân viên", bookFirst+i, []any{d.lStaff.list[i], e.Code, e.Name, e.Dept})
	}
	for col, l := range map[string]labels{"A": d.lSite, "B": d.lShop, "C": d.lCT} {
		for i, v := range l.list {
			c := fmt.Sprintf("%s%d", col, bookFirst+i)
			x.SetCellValue("DM Khác", c, v)
			x.SetCellStyle("DM Khác", c, c, text)
		}
	}
	rates, err := collect[struct {
		Cargo, Dir, Unit string
		Price            float64
	}](ctx, s.DB, `SELECT c.name, CASE r.direction WHEN 'IN' THEN 'Nhập' ELSE 'Xuất' END, CASE r.unit WHEN 'TON' THEN 'Tấn' WHEN 'PACKAGE' THEN 'Kiện' ELSE 'Chuyến' END, r.unit_price::float8
		FROM ld_rate r JOIN ld_cargo_type c ON c.id = r.cargo_type_id AND c.deleted_at IS NULL WHERE r.deleted_at IS NULL AND r.effective_from <= current_date AND (r.effective_to IS NULL OR r.effective_to >= current_date) ORDER BY 1, 2`)
	if err != nil {
		return nil, err
	}
	for i, v := range rates {
		for j, c := range []any{v.Cargo, v.Dir, v.Unit, v.Price} {
			cell, _ := excelize.CoordinatesToCellName(4+j, bookFirst+i)
			x.SetCellValue("DM Khác", cell, c)
			x.SetCellStyle("DM Khác", cell, cell, map[bool]int{true: money, false: text}[j == 3])
		}
	}
	x.SetCellValue("Hướng dẫn", "B2", now.Format("15:04 02/01/2006"))
	x.SetCellValue(bookIDSheet, bookIDCell, id)
	hide, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Family: "Arial", Size: 8, Color: "#FFFFFF"}})
	x.SetCellStyle(bookIDSheet, bookIDCell, bookIDCell, hide)
	yes := true
	x.SetCalcProps(&excelize.CalcPropsOptions{FullCalcOnLoad: &yes})
	return x, fail
}

type formula string
