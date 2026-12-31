package sales

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"hrm-ops/internal/files"
	"hrm-ops/internal/kho/wms"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// ===== 2003 Sản phẩm =====

type skuIn struct {
	ID      int64    `json:"id"`
	Code    string   `json:"code"`
	Name    string   `json:"name"`
	Barcode string   `json:"barcode"`
	Price   *float64 `json:"price"`
	Item    *int64   `json:"item_id"`
	Active  *bool    `json:"is_active"`
	Photo   *int64   `json:"photo_id"` // không gửi: giữ ảnh cũ; 0: bỏ ảnh
}
type unitIn struct {
	Name    string   `json:"name"`
	Factor  float64  `json:"factor"`
	Price   *float64 `json:"price"`
	Barcode string   `json:"barcode"`
}
type productIn struct {
	Code      string   `json:"code"`
	Name      string   `json:"name"`
	Kind      string   `json:"kind"`
	Category  string   `json:"category"`
	Unit      string   `json:"unit"`
	Price     float64  `json:"price"`
	EditPrice bool     `json:"edit_price"`
	Warranty  int      `json:"warranty_months"`
	Note      string   `json:"note"`
	Active    *bool    `json:"is_active"`
	Photo     *int64   `json:"photo_id"` // không gửi: giữ ảnh cũ; 0: bỏ ảnh
	Tracking  string   `json:"tracking"`   // khi tạo mặt hàng kho mới
	StockKind string   `json:"stock_kind"` // loại kho của mặt hàng kho mới
	Stock     *bool    `json:"stock"`      // false: hàng không quản lý tồn
	Attrs     []string `json:"attrs"` // tên thuộc tính của biến thể; không gửi: giữ nguyên
	Skus      []skuIn  `json:"skus"`
	Units     []unitIn `json:"units"`
	Options   []struct {
		Group string  `json:"grp"`
		Multi bool    `json:"multi"`
		Name  string  `json:"name"`
		Price float64 `json:"price"`
	} `json:"options"`
	Parts []struct {
		Item *int64  `json:"item_id"`
		Sku  *int64  `json:"sku_id"`
		Qty  float64 `json:"qty"`
	} `json:"parts"`
}

func badPrice(v float64) bool { return !(v >= 0 && v <= 1e12) }

func (v *productIn) check() error {
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&v.Code, 50, "Mã hàng"}, {&v.Name, 200, "Tên hàng"}, {&v.Category, 100, "Nhóm hàng"}, {&v.Unit, 30, "Đơn vị"}, {&v.Note, 500, "Ghi chú"}} {
		if err := trimMax(x.v, x.n, x.l); err != nil {
			return err
		}
	}
	if v.Name == "" {
		return platform.BadRequest("Nhập tên hàng")
	}
	if v.Unit == "" {
		v.Unit = "cái"
	}
	if !has([]string{"GOODS", "RECIPE", "COMBO", "SERVICE"}, v.Kind) {
		return platform.BadRequest("Chọn loại hàng")
	}
	if badPrice(v.Price) || v.Warranty < 0 || v.Warranty > 240 {
		return platform.BadRequest("Giá bán hoặc số tháng bảo hành không hợp lệ")
	}
	if v.Kind != "GOODS" {
		v.Units, v.Warranty = nil, 0
	}
	if v.Kind != "RECIPE" {
		v.Options = nil
	}
	if v.Kind != "RECIPE" && v.Kind != "COMBO" {
		v.Parts = nil
	}
	if len(v.Skus) == 0 {
		v.Skus = []skuIn{{}}
	}
	if v.Kind != "GOODS" && len(v.Skus) > 1 {
		return platform.BadRequest("Chỉ hàng hóa mới có biến thể")
	}
	if len(v.Attrs) > 5 {
		return platform.BadRequest("Tối đa 5 thuộc tính")
	}
	for i := range v.Attrs {
		if err := trimMax(&v.Attrs[i], 40, "Tên thuộc tính"); err != nil {
			return err
		}
		if v.Attrs[i] == "" || strings.Contains(v.Attrs[i], ",") {
			return platform.BadRequest("Tên thuộc tính không để trống và không có dấu phẩy")
		}
	}
	if len(v.Skus) > 300 || len(v.Units) > 20 || len(v.Options) > 100 || len(v.Parts) > 100 {
		return platform.BadRequest("Quá nhiều dòng trong một sản phẩm")
	}
	seen := map[string]bool{}
	for i := range v.Skus {
		k := &v.Skus[i]
		for _, x := range []struct {
			v *string
			n int
			l string
		}{{&k.Code, 60, "Mã loại"}, {&k.Name, 120, "Tên cỡ, màu"}, {&k.Barcode, 60, "Mã vạch"}} {
			if err := trimMax(x.v, x.n, x.l); err != nil {
				return err
			}
		}
		if len(v.Skus) > 1 && k.Name == "" {
			return platform.BadRequest("Có biến thể chưa ghi tên")
		}
		if seen[strings.ToLower(k.Name)] {
			return platform.BadRequest("Loại “%s” bị trùng", k.Name)
		}
		seen[strings.ToLower(k.Name)] = true
		if k.Price != nil && badPrice(*k.Price) {
			return platform.BadRequest("Giá của %s không hợp lệ", k.Name)
		}
		if v.Kind != "GOODS" {
			k.Item = nil
		}
	}
	seen = map[string]bool{strings.ToLower(v.Unit): true}
	for i := range v.Units {
		u := &v.Units[i]
		if err := trimMax(&u.Name, 30, "Đơn vị"); err != nil {
			return err
		}
		if err := trimMax(&u.Barcode, 60, "Mã vạch"); err != nil {
			return err
		}
		if u.Name == "" || !(u.Factor > 0) || u.Factor > 1e9 || (u.Price != nil && badPrice(*u.Price)) {
			return platform.BadRequest("Đơn vị quy đổi cần tên và số quy đổi lớn hơn 0")
		}
		if seen[strings.ToLower(u.Name)] {
			return platform.BadRequest("Đơn vị “%s” bị trùng", u.Name)
		}
		seen[strings.ToLower(u.Name)] = true
	}
	for i := range v.Options {
		o := &v.Options[i]
		if err := trimMax(&o.Group, 60, "Nhóm tùy chọn"); err != nil {
			return err
		}
		if err := trimMax(&o.Name, 60, "Tùy chọn"); err != nil {
			return err
		}
		if o.Group == "" || o.Name == "" || badPrice(o.Price) {
			return platform.BadRequest("Tùy chọn cần tên nhóm, tên và giá cộng thêm từ 0 trở lên")
		}
	}
	for _, x := range v.Parts {
		if !(x.Qty > 0) || x.Qty > 1e9 || (v.Kind == "COMBO") != (x.Sku != nil) || (v.Kind == "RECIPE") != (x.Item != nil) {
			return platform.BadRequest("Thành phần chưa chọn hàng hoặc chưa có số lượng")
		}
	}
	if v.Kind == "COMBO" && len(v.Parts) == 0 {
		return platform.BadRequest("Combo cần ít nhất một món")
	}
	return nil
}

func dup(err error) error {
	var e *pgconn.PgError
	if !errors.As(err, &e) {
		return err
	}
	switch e.Code {
	case "23505":
		if strings.Contains(e.ConstraintName, "barcode") {
			return platform.Conflict("Mã vạch đã dùng cho sản phẩm khác")
		}
		return platform.Conflict("Mã hàng đã có")
	case "23503":
		return platform.Conflict("Đã có chứng từ hoặc sản phẩm khác dùng, chỉ có thể ngừng bán")
	}
	return err
}

func barcodeFree(ctx context.Context, tx pgx.Tx, id int64) error {
	var b string
	err := tx.QueryRow(ctx, `SELECT u.barcode FROM sl_unit u JOIN sl_sku k ON k.barcode = u.barcode WHERE u.product_id = $1 OR k.product_id = $1 LIMIT 1`, id).Scan(&b)
	if err == pgx.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	return platform.Conflict("Mã vạch %s bị dùng hai lần", b)
}

// skuCode: mã đọc được từ tên biến thể, ví dụ AT01 + "Trắng, M" thành AT01-TRANG-M.
func skuCode(base, name string, taken map[string]bool) string {
	parts := strings.FieldsFunc(strings.ToUpper(platform.Unaccent(name)), func(r rune) bool { return !(r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') })
	c := []rune(strings.Join(append([]string{base}, parts...), "-"))
	if len(c) > 46 { // còn chỗ cho số đếm; mã mặt hàng kho tối đa 50
		c = c[:46]
	}
	code := string(c)
	for n := 2; taken[strings.ToLower(code)]; n++ {
		code = fmt.Sprintf("%s-%d", string(c), n)
	}
	taken[strings.ToLower(code)] = true
	return code
}

func putProduct(ctx context.Context, tx pgx.Tx, uid, id int64, v *productIn) (int64, error) {
	if err := v.check(); err != nil {
		return 0, err
	}
	var err error
	active := v.Active == nil || *v.Active
	if v.Code == "" {
		if id > 0 {
			return 0, platform.BadRequest("Nhập mã hàng")
		}
		if v.Code, err = platform.FreeCode(ctx, tx, "SP", 5, "sl_product", "sl_sku", "wh_item"); err != nil {
			return 0, err
		}
	}
	args := []any{v.Code, v.Name, v.Kind, v.Category, v.Unit, v.Price, v.EditPrice, v.Warranty, v.Note, active, uid}
	if id == 0 {
		err = tx.QueryRow(ctx, `INSERT INTO sl_product (code,name,kind,category,unit,price,edit_price,warranty_months,note,is_active,created_by) VALUES ($1,$2,$3,NULLIF($4,''),$5,$6,$7,$8,NULLIF($9,''),$10,$11) RETURNING id`, args...).Scan(&id)
	} else {
		var kind, unit string
		var used bool
		if err = tx.QueryRow(ctx, `SELECT kind, unit, EXISTS (SELECT 1 FROM sl_sale_line l JOIN sl_sku k ON k.id = l.sku_id WHERE k.product_id = $1) FROM sl_product WHERE id = $1 FOR UPDATE`, id).Scan(&kind, &unit, &used); err != nil {
			return 0, err
		}
		if used && (kind != v.Kind || unit != v.Unit) {
			return 0, platform.Conflict("%s đã bán, không đổi được loại hàng và đơn vị gốc. Hãy tạo sản phẩm mới.", v.Code)
		}
		_, err = tx.Exec(ctx, `UPDATE sl_product SET code=$1,name=$2,kind=$3,category=NULLIF($4,''),unit=$5,price=$6,edit_price=$7,warranty_months=$8,note=NULLIF($9,''),is_active=$10,updated_by=$11,updated_at=now() WHERE id=$12`, append(args, id)...)
	}
	if err != nil {
		return 0, dup(err)
	}
	if v.Attrs != nil {
		if _, err := tx.Exec(ctx, `UPDATE sl_product SET attrs = $2 WHERE id = $1`, id, v.Attrs); err != nil {
			return 0, err
		}
	}
	keep := []int64{}
	taken := map[string]bool{}
	for _, k := range v.Skus {
		taken[strings.ToLower(k.Code)] = true
	}
	for i := range v.Skus {
		k := &v.Skus[i]
		if k.Code == "" {
			k.Code = v.Code
			if len(v.Skus) > 1 {
				k.Code = skuCode(v.Code, k.Name, taken)
			}
		}
		if v.Kind == "GOODS" && k.Item == nil && (v.Stock == nil || *v.Stock) {
			it := &wms.Item{Code: k.Code, Name: strings.TrimSpace(v.Name + " " + k.Name), Kind: v.StockKind, Category: v.Category, Unit: v.Unit, Barcode: k.Barcode, Tracking: v.Tracking}
			if it.Kind == "" {
				it.Kind = "FG"
			}
			if it.Tracking == "LOT" {
				it.Policy = "FEFO"
			}
			if r := []rune(it.Name); len(r) > 200 {
				it.Name = string(r[:200])
			}
			if err := it.Check(); err != nil {
				return 0, err
			}
			n, _, err := wms.PutItem(ctx, tx, 0, it, uid)
			if err != nil {
				return 0, err
			}
			k.Item = &n
		}
		if k.Item != nil {
			var unit string
			if err := tx.QueryRow(ctx, `SELECT unit FROM wh_item WHERE id = $1`, *k.Item).Scan(&unit); err != nil {
				return 0, platform.BadRequest("Mặt hàng kho không tồn tại")
			}
			if !strings.EqualFold(unit, v.Unit) {
				return 0, platform.BadRequest("Đơn vị gốc phải giống đơn vị trong kho (%s). Đơn vị khác thì khai ở phần quy đổi.", unit)
			}
		}
		on := k.Active == nil || *k.Active
		if k.ID > 0 {
			err = tx.QueryRow(ctx, `UPDATE sl_sku SET seq=$3,code=$4,name=$5,barcode=NULLIF($6,''),price=$7,item_id=$8,is_active=$9 WHERE id=$1 AND product_id=$2 RETURNING id`, k.ID, id, i, k.Code, k.Name, k.Barcode, k.Price, k.Item, on).Scan(&k.ID)
		} else {
			err = tx.QueryRow(ctx, `INSERT INTO sl_sku (product_id,seq,code,name,barcode,price,item_id,is_active) VALUES ($1,$2,$3,$4,NULLIF($5,''),$6,$7,$8) RETURNING id`, id, i, k.Code, k.Name, k.Barcode, k.Price, k.Item, on).Scan(&k.ID)
		}
		if err != nil {
			return 0, dup(err)
		}
		if err := files.SetPhoto(ctx, tx, "sl_sku", k.ID, k.Photo, uid); err != nil {
			return 0, err
		}
		keep = append(keep, k.ID)
	}
	// Loại đã có chứng từ thì ngừng bán, chưa dùng thì xóa hẳn.
	if _, err := tx.Exec(ctx, `DELETE FROM sl_sku k WHERE product_id = $1 AND id <> ALL($2) AND NOT EXISTS (SELECT 1 FROM sl_sale_line WHERE sku_id = k.id) AND NOT EXISTS (SELECT 1 FROM sl_part WHERE sku_id = k.id)`, id, keep); err != nil {
		return 0, dup(err)
	}
	if _, err := tx.Exec(ctx, `UPDATE sl_sku SET is_active = false WHERE product_id = $1 AND id <> ALL($2)`, id, keep); err != nil {
		return 0, err
	}
	for _, t := range []string{"sl_unit", "sl_option", "sl_part"} {
		if _, err := tx.Exec(ctx, `DELETE FROM `+t+` WHERE product_id = $1`, id); err != nil {
			return 0, err
		}
	}
	for _, u := range v.Units {
		if _, err := tx.Exec(ctx, `INSERT INTO sl_unit (product_id,name,factor,price,barcode) VALUES ($1,$2,$3,$4,NULLIF($5,''))`, id, u.Name, u.Factor, u.Price, u.Barcode); err != nil {
			return 0, dup(err)
		}
	}
	for i, o := range v.Options {
		if _, err := tx.Exec(ctx, `INSERT INTO sl_option (product_id,seq,grp,multi,name,price) VALUES ($1,$2,$3,$4,$5,$6)`, id, i, o.Group, o.Multi, o.Name, o.Price); err != nil {
			return 0, err
		}
	}
	for _, x := range v.Parts {
		if x.Sku != nil {
			var kind string
			if err := tx.QueryRow(ctx, `SELECT p.kind FROM sl_sku k JOIN sl_product p ON p.id = k.product_id WHERE k.id = $1`, *x.Sku).Scan(&kind); err != nil || kind == "COMBO" {
				return 0, platform.BadRequest("Món trong combo không hợp lệ (combo không chứa combo khác)")
			}
			var serial bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sl_sku k JOIN wh_item i ON i.id = k.item_id WHERE k.id = $1 AND i.tracking LIKE '%SERIAL')`, *x.Sku).Scan(&serial); err != nil {
				return 0, err
			}
			if serial {
				return 0, platform.BadRequest("Hàng có số seri phải bán riêng, không đưa vào combo")
			}
		}
		if _, err := tx.Exec(ctx, `INSERT INTO sl_part (product_id,item_id,sku_id,qty) VALUES ($1,$2,$3,$4)`, id, x.Item, x.Sku, x.Qty); err != nil {
			return 0, dup(err)
		}
	}
	return id, barcodeFree(ctx, tx, id)
}

const productCols = `SELECT p.id, p.code, p.name, p.kind, COALESCE(p.category,'') AS category, p.unit, p.price, p.edit_price, p.warranty_months, COALESCE(p.note,'') AS note, p.is_active, p.attrs, p.photo_id,
	COALESCE(p.photo_id, (SELECT COALESCE(k.photo_id, i.photo_id) FROM sl_sku k LEFT JOIN wh_item i ON i.id = k.item_id WHERE k.product_id = p.id AND COALESCE(k.photo_id, i.photo_id) IS NOT NULL ORDER BY k.seq, k.id LIMIT 1)) AS pic,
	(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',k.id,'code',k.code,'name',k.name,'barcode',COALESCE(k.barcode,''),'price',k.price,'item_id',k.item_id,'item_code',i.code,'tracking',COALESCE(i.tracking,'NONE'),'is_active',k.is_active,'photo_id',k.photo_id,'pic',COALESCE(k.photo_id,i.photo_id),
		'total',(SELECT COALESCE(sum(l.total),0) FROM wh_lot l WHERE l.item_id = k.item_id)) ORDER BY k.seq, k.id),'[]') FROM sl_sku k LEFT JOIN wh_item i ON i.id = k.item_id WHERE k.product_id = p.id AND (k.is_active OR NOT p.is_active)) AS skus,
	(SELECT COALESCE(jsonb_agg(jsonb_build_object('name',u.name,'factor',u.factor,'price',u.price,'barcode',COALESCE(u.barcode,'')) ORDER BY u.factor),'[]') FROM sl_unit u WHERE u.product_id = p.id) AS units,
	(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',o.id,'grp',o.grp,'multi',o.multi,'name',o.name,'price',o.price) ORDER BY o.seq),'[]') FROM sl_option o WHERE o.product_id = p.id) AS options,
	(SELECT COALESCE(jsonb_agg(jsonb_build_object('item_id',x.item_id,'sku_id',x.sku_id,'qty',x.qty,'name',COALESCE(i.name,q.name||CASE WHEN k.name<>'' THEN ', '||k.name ELSE '' END),'unit',COALESCE(i.unit,q.unit)) ORDER BY x.id),'[]')
		FROM sl_part x LEFT JOIN wh_item i ON i.id = x.item_id LEFT JOIN sl_sku k ON k.id = x.sku_id LEFT JOIN sl_product q ON q.id = k.product_id WHERE x.product_id = p.id) AS parts
	FROM sl_product p`

func (s *Service) products(w http.ResponseWriter, r *http.Request) error {
	if err := canAny(rbac.From(r.Context()), rbac.View, "2003", "2005"); err != nil {
		return err
	}
	b, err := wms.List(r.Context(), s.DB, productCols+` ORDER BY p.is_active DESC, p.code`)
	if err != nil {
		return err
	}
	items, err := wms.List(r.Context(), s.DB, `SELECT i.id, i.code, i.name, i.unit, i.kind, i.tracking, EXISTS (SELECT 1 FROM sl_sku k WHERE k.item_id = i.id) AS used FROM wh_item i WHERE i.is_active ORDER BY i.code`)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"products": b, "items": items})
	return nil
}

func (s *Service) saveProduct(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	id := platform.QInt(r, "id", 0)
	op := byte(rbac.Edit)
	if id == 0 {
		op = rbac.Add
	}
	if err := p.Require("2003", op); err != nil {
		return err
	}
	var v productIn
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) (err error) {
		if id, err = putProduct(ctx, tx, p.UserID, id, &v); err != nil {
			return
		}
		return files.SetPhoto(ctx, tx, "sl_product", id, v.Photo, p.UserID)
	}); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2003", map[bool]string{true: "INSERT", false: "UPDATE"}[op == rbac.Add], "sl_product", id, nil, v, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id})
	return nil
}

func (s *Service) deleteProduct(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2003", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var code string
	if err := s.DB.QueryRow(ctx, `DELETE FROM sl_product WHERE id = $1 RETURNING code`, id).Scan(&code); err != nil {
		return dup(err)
	}
	platform.Audit(ctx, s.DB, p.UserID, "2003", "DELETE", "sl_product", id, code, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// fromItems tạo sản phẩm từ mặt hàng kho đã có, giá để 0 cho người dùng điền.
func (s *Service) fromItems(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2003", rbac.Add); err != nil {
		return err
	}
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	n := 0
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT i.id, i.code, i.name, COALESCE(i.category,''), i.unit, CASE WHEN EXISTS (SELECT 1 FROM sl_sku k WHERE k.barcode = i.barcode) OR EXISTS (SELECT 1 FROM sl_unit u WHERE u.barcode = i.barcode) THEN '' ELSE COALESCE(i.barcode,'') END
			FROM wh_item i WHERE i.id = ANY($1) AND NOT EXISTS (SELECT 1 FROM sl_sku k WHERE k.item_id = i.id) ORDER BY i.code`, in.IDs)
		if err != nil {
			return err
		}
		vs, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (*productIn, error) {
			v, k := &productIn{Kind: "GOODS", EditPrice: true}, skuIn{Item: new(int64)}
			err := r.Scan(k.Item, &v.Code, &v.Name, &v.Category, &v.Unit, &k.Barcode)
			v.Skus = []skuIn{k}
			return v, err
		})
		if err != nil {
			return err
		}
		for _, v := range vs {
			if _, err := putProduct(ctx, tx, p.UserID, 0, v); err != nil {
				return err
			}
			n++
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2003", "IMPORT", "sl_product", "", nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"count": n})
	return nil
}

var productColumns = []wms.Col{{Key: "code", Label: "Mã hàng*", Width: 16}, {Key: "name", Label: "Tên hàng*", Width: 34}, {Key: "kind", Label: "Loại hàng", Width: 16}, {Key: "category", Label: "Nhóm hàng", Width: 18}, {Key: "unit", Label: "Đơn vị gốc", Width: 12}, {Key: "price", Label: "Giá bán", Width: 14},
	{Key: "variant", Label: "Cỡ, màu", Width: 18}, {Key: "sku", Label: "Mã cỡ, màu", Width: 18}, {Key: "barcode", Label: "Mã vạch", Width: 18}, {Key: "tracking", Label: "Theo dõi", Width: 14},
	{Key: "unit2", Label: "Đơn vị 2", Width: 12}, {Key: "factor2", Label: "Quy đổi 2", Width: 12}, {Key: "price2", Label: "Giá 2", Width: 14}, {Key: "barcode2", Label: "Mã vạch 2", Width: 18},
	{Key: "unit3", Label: "Đơn vị 3", Width: 12}, {Key: "factor3", Label: "Quy đổi 3", Width: 12}, {Key: "price3", Label: "Giá 3", Width: 14}, {Key: "barcode3", Label: "Mã vạch 3", Width: 18}, {Key: "warranty", Label: "Bảo hành (tháng)", Width: 16}}

func (s *Service) productTemplate(w http.ResponseWriter, r *http.Request) error {
	if err := rbac.From(r.Context()).Require("2003", rbac.View); err != nil {
		return err
	}
	return wms.Template(w, "Mẫu sản phẩm.xlsx", productColumns,
		[]any{"NUOC-500", "Nước suối 500 ml", "Hàng hóa", "Đồ uống", "chai", 5000, "", "", "8930000000017", "Lô", "lốc", 6, 28000, "", "thùng", 24, 105000, ""},
		[]any{"AO-TRON", "Áo thun cổ tròn", "Hàng hóa", "Quần áo", "cái", 159000, "Trắng, M", "AO-TRON-TR-M"},
		[]any{"AO-TRON", "Áo thun cổ tròn", "Hàng hóa", "Quần áo", "cái", 159000, "Trắng, L", "AO-TRON-TR-L"},
		[]any{"PHI-GIAO", "Phí giao hàng", "Dịch vụ", "Dịch vụ", "chuyến", 30000})
}

var kindWord = map[string]string{"": "GOODS", "hàng hóa": "GOODS", "món pha chế": "RECIPE", "dịch vụ": "SERVICE"}

// importProducts: các dòng cùng mã hàng là các cỡ, màu của một sản phẩm. Mã đã có thì báo lỗi, không ghi đè.
func (s *Service) importProducts(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2003", rbac.Add); err != nil {
		return err
	}
	rows, err := wms.ReadSheet(r, productColumns)
	if err != nil {
		return err
	}
	errs, order, by, first := []wms.RowErr{}, []string{}, map[string]*productIn{}, map[string]map[string]string{}
	for _, m := range rows {
		k := strings.ToLower(m["code"])
		if k == "" {
			errs = wms.Fails(errs, m, platform.BadRequest("Thiếu mã hàng"))
			continue
		}
		v := by[k]
		price, e := wms.Number(m["price"])
		if v == nil {
			v = &productIn{Code: m["code"], Name: m["name"], Category: m["category"], Unit: m["unit"]}
			by[k], first[k], order = v, m, append(order, k)
			kd, ok := kindWord[strings.ToLower(m["kind"])]
			tr, ok2 := wms.TrackWord[strings.ToLower(m["tracking"])]
			if !ok || !ok2 {
				errs = wms.Fails(errs, m, platform.BadRequest("Loại hàng hoặc cách theo dõi không đúng. Combo thì tạo trên màn hình."))
				continue
			}
			v.Kind, v.Tracking = kd, tr
			if price != nil {
				v.Price = *price
			}
			for _, n := range []string{"2", "3"} {
				if m["unit"+n] == "" {
					continue
				}
				f, e1 := wms.Number(m["factor"+n])
				pr, e2 := wms.Number(m["price"+n])
				if e1 != nil || e2 != nil || f == nil {
					errs = wms.Fails(errs, m, platform.BadRequest("Quy đổi hoặc giá của đơn vị %s không đúng", m["unit"+n]))
					continue
				}
				v.Units = append(v.Units, unitIn{m["unit"+n], *f, pr, m["barcode"+n]})
			}
			if m["warranty"] != "" {
				if v.Warranty, err = strconv.Atoi(m["warranty"]); err != nil {
					errs = wms.Fails(errs, m, platform.BadRequest("Số tháng bảo hành phải là số nguyên"))
				}
			}
		} else if m["variant"] == "" {
			errs = wms.Fails(errs, m, platform.BadRequest("Mã hàng bị lặp; nếu là cỡ, màu khác thì ghi ở cột “Cỡ, màu”"))
			continue
		}
		if e != nil {
			errs = wms.Fails(errs, m, e)
		}
		k_ := skuIn{Code: m["sku"], Name: m["variant"], Barcode: m["barcode"]}
		if price != nil && *price != v.Price {
			k_.Price = price
		}
		v.Skus = append(v.Skus, k_)
	}
	rollback := errors.New("rollback")
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		for _, k := range order {
			sp, err := tx.Begin(ctx) // một dòng sai không làm hỏng việc kiểm các dòng sau
			if err != nil {
				return err
			}
			_, err = putProduct(ctx, sp, p.UserID, 0, by[k])
			if err == nil {
				if err := sp.Commit(ctx); err != nil {
					return err
				}
				continue
			}
			if e := sp.Rollback(ctx); e != nil {
				return e
			}
			if _, ok := err.(*platform.AppError); !ok {
				return err
			}
			errs = wms.Fails(errs, first[k], err)
		}
		if len(errs) > 0 {
			return rollback
		}
		return nil
	})
	if err != nil && err != rollback {
		return err
	}
	n := len(order)
	if len(errs) > 0 {
		n = 0
	} else {
		platform.Audit(ctx, s.DB, p.UserID, "2003", "IMPORT", "sl_product", "", nil, n, platform.ClientIP(r))
	}
	platform.OK(w, map[string]any{"added": n, "errors": errs})
	return nil
}
