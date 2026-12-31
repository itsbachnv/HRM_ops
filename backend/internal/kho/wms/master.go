package wms

import (
	"context"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"hrm-ops/internal/files"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func dup(err error, msg string, args ...any) error {
	var e *pgconn.PgError
	if errors.As(err, &e) && e.Code == "23505" {
		return platform.Conflict(msg, args...)
	}
	return err
}

func pathID(r *http.Request) (int64, error) {
	if chi.URLParam(r, "id") == "" {
		return 0, nil
	}
	return platform.PathInt(r, "id")
}

// ===== 1718 Mặt hàng =====

type itemInput struct {
	Code      string   `json:"code"`
	Name      string   `json:"name"`
	Kind      string   `json:"kind"`
	Category  string   `json:"category"`
	Unit      string   `json:"unit"`
	Barcode   string   `json:"barcode"`
	Tracking  string   `json:"tracking"`
	Policy    string   `json:"policy"`
	MinStock  *float64 `json:"min_stock"`
	MaxStock  *float64 `json:"max_stock"`
	Volume    *float64 `json:"volume"`
	Weight    *float64 `json:"weight"`
	PerCarton *float64 `json:"per_carton"`
	PerPallet *float64 `json:"per_pallet"`
	Length    *float64 `json:"length"`
	Width     *float64 `json:"width"`
	Height    *float64 `json:"height"`
	PerLot    *float64 `json:"per_lot"`
	Source    string   `json:"code_source"`
	Note      string   `json:"note"`
	Active    *bool    `json:"is_active"`
	Photo     *int64   `json:"photo_id"` // không gửi: giữ ảnh cũ; 0: bỏ ảnh
}

// Check cho phân hệ bán hàng tạo mặt hàng kho.
func (in_ *itemInput) Check() error { return in_.check() }

func (in_ *itemInput) check() error {
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&in_.Code, 50, "Mã hàng"}, {&in_.Name, 200, "Tên hàng"}, {&in_.Category, 100, "Nhóm hàng"}, {&in_.Unit, 30, "Đơn vị"}, {&in_.Barcode, 60, "Mã vạch"}, {&in_.Note, 1000, "Ghi chú"}} {
		if err := clean(x.v, x.n, x.l); err != nil {
			return err
		}
	}
	if in_.Name == "" {
		return platform.BadRequest("Nhập tên hàng")
	}
	in_.Unit, in_.Kind, in_.Tracking, in_.Policy = nz(in_.Unit, "cái"), nz(in_.Kind, "RAW"), nz(in_.Tracking, "NONE"), nz(in_.Policy, "FIFO")
	if !in(in_.Kind, "RAW", "WIP", "FG", "SPARE") {
		return platform.BadRequest("Loại hàng không hợp lệ")
	}
	if !in(in_.Tracking, "NONE", "LOT", "SERIAL", "LOT_SERIAL") {
		return platform.BadRequest("Cách theo dõi không hợp lệ")
	}
	if !in(in_.Source, "", "SUPPLIER", "INTERNAL") {
		return platform.BadRequest("Nguồn số lô / serial không hợp lệ")
	}
	if !in(in_.Policy, "FIFO", "LIFO", "FEFO") {
		return platform.BadRequest("Cách xuất phải là FIFO, LIFO hoặc FEFO")
	}
	for _, x := range []struct {
		v **float64
		l string
	}{{&in_.Volume, "Thể tích"}, {&in_.Weight, "Khối lượng"}, {&in_.PerCarton, "Số đơn vị một thùng"}, {&in_.PerPallet, "Số thùng một pallet"}, {&in_.Length, "Dài"}, {&in_.Width, "Rộng"}, {&in_.Height, "Cao"}, {&in_.PerLot, "Số lượng một lô"}} {
		if *x.v != nil && **x.v == 0 {
			*x.v = nil
		}
		if *x.v != nil && (**x.v < 0 || **x.v > 1e8) {
			return platform.BadRequest("%s phải lớn hơn 0", x.l)
		}
	}
	for _, v := range []*float64{in_.MinStock, in_.MaxStock} {
		if v != nil && (*v < 0 || *v > 1e11) {
			return platform.BadRequest("Tồn tối thiểu / tối đa không hợp lệ")
		}
	}
	if in_.MinStock != nil && in_.MaxStock != nil && *in_.MaxStock > 0 && *in_.MinStock > *in_.MaxStock {
		return platform.BadRequest("Tồn tối thiểu lớn hơn tồn tối đa")
	}
	return nil
}

func (s *Service) items(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r); err != nil {
		return err
	}
	return s.reply(w, r, `SELECT i.*, COALESCE(l.total,0) AS total, COALESCE(l.total-l.booked,0) AS available,
		(SELECT unit_cost FROM wh_lot c WHERE c.item_id = i.id AND unit_cost > 0 ORDER BY received_at DESC, id DESC LIMIT 1) AS last_cost,
		COALESCE(i.photo_id, g.photo_id) AS pic, g.prod_id, g.prod_name, g.sku_name, g.sku_seq FROM wh_item i
		LEFT JOIN LATERAL (SELECT p.id AS prod_id, p.name AS prod_name, k.name AS sku_name, k.seq AS sku_seq, COALESCE(k.photo_id, p.photo_id) AS photo_id FROM sl_sku k JOIN sl_product p ON p.id = k.product_id WHERE k.item_id = i.id ORDER BY k.is_active DESC, k.id LIMIT 1) g ON true
		LEFT JOIN (SELECT item_id, sum(total) total, sum(booked) booked FROM wh_lot WHERE total > 0 GROUP BY 1) l ON l.item_id = i.id
		WHERE ($1 = '' OR i.is_active) ORDER BY i.code`, r.URL.Query().Get("active"))
}

func putItem(ctx context.Context, tx pgx.Tx, id int64, v *itemInput, uid int64) (int64, string, error) {
	var err error
	if v.Code == "" && id == 0 {
		if v.Code, err = platform.FreeCode(ctx, tx, "VT", 5, "wh_item"); err != nil {
			return 0, "", err
		}
	}
	active := v.Active == nil || *v.Active
	args := []any{v.Code, v.Name, v.Kind, v.Category, v.Unit, v.Barcode, v.Tracking, v.Policy, v.MinStock, v.MaxStock, v.Volume, v.Weight, v.PerCarton, v.PerPallet, v.Length, v.Width, v.Height, v.Note, active, uid, v.PerLot, v.Source}
	if id == 0 {
		err = tx.QueryRow(ctx, `INSERT INTO wh_item (code,name,kind,category,unit,barcode,tracking,policy,min_stock,max_stock,volume,weight,per_carton,per_pallet,length,width,height,note,is_active,created_by,per_lot,code_source)
			VALUES ($1,$2,$3,NULLIF($4,''),$5,NULLIF($6,''),$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,NULLIF($18,''),$19,$20,$21,NULLIF($22,'')) RETURNING id`, args...).Scan(&id)
	} else {
		if v.Code == "" {
			return 0, "", platform.BadRequest("Nhập mã hàng")
		}
		var old, oldKind string
		var stock bool
		if err = tx.QueryRow(ctx, `SELECT tracking, kind, EXISTS (SELECT 1 FROM wh_lot WHERE item_id = $1 AND total > 0) OR EXISTS (SELECT 1 FROM wh_doc_line l JOIN wh_doc d ON d.id = l.doc_id WHERE l.item_id = $1 AND d.status <> 'DONE')
			FROM wh_item WHERE id = $1 FOR UPDATE`, id).Scan(&old, &oldKind, &stock); err != nil {
			return 0, "", err
		}
		if stock && (old != v.Tracking || oldKind != v.Kind) {
			return 0, "", platform.Conflict("%s còn tồn hoặc còn phiếu đang mở, chưa đổi được loại hàng và cách theo dõi", v.Code)
		}
		if stock && !active {
			return 0, "", platform.Conflict("%s còn tồn hoặc còn phiếu đang mở, chưa ngừng dùng được", v.Code)
		}
		_, err = tx.Exec(ctx, `UPDATE wh_item SET code=$1,name=$2,kind=$3,category=NULLIF($4,''),unit=$5,barcode=NULLIF($6,''),tracking=$7,policy=$8,min_stock=$9,max_stock=$10,volume=$11,weight=$12,
			per_carton=$13,per_pallet=$14,length=$15,width=$16,height=$17,note=NULLIF($18,''),is_active=$19,updated_by=$20,updated_at=now(),per_lot=$21,code_source=NULLIF($22,'') WHERE id=$23`, append(args, id)...)
	}
	return id, v.Code, dup(err, "Mã hàng “%s” đã có", v.Code)
}

func (s *Service) saveItem(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	op := byte(rbac.Add)
	if id > 0 {
		op = rbac.Edit
	}
	p, err := need(r, "1718", op)
	if err != nil {
		return err
	}
	var v itemInput
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	if err := v.check(); err != nil {
		return err
	}
	var code string
	if err := platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) (err error) {
		if id, code, err = putItem(r.Context(), tx, id, &v, p.UserID); err != nil {
			return
		}
		return files.SetPhoto(r.Context(), tx, "wh_item", id, v.Photo, p.UserID)
	}); err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1718", map[bool]string{true: "INSERT", false: "UPDATE"}[op == rbac.Add], "wh_item", id, v)
	platform.OK(w, map[string]any{"id": id, "code": code})
	return nil
}

func (s *Service) deleteItem(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1718", rbac.Delete)
	if err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var code string
	err = s.DB.QueryRow(r.Context(), `DELETE FROM wh_item WHERE id = $1 RETURNING code`, id).Scan(&code)
	var e *pgconn.PgError
	if errors.As(err, &e) && e.Code == "23503" {
		return platform.Conflict("Mặt hàng đã có chứng từ, chỉ có thể ngừng dùng")
	}
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1718", "DELETE", "wh_item", id, code)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// ===== 1717 Kho & vị trí =====

func (s *Service) sites(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r); err != nil {
		return err
	}
	return s.reply(w, r, `SELECT t.id, t.code, t.name, t.kind, t.manager_id, e.full_name AS manager, t.address, t.note, t.is_active, u.id AS root_id, u.capacity,
		(SELECT count(*) FROM wh_unit c WHERE c.site_id = t.id AND c.kind = 'CELL') AS cells,
		(SELECT count(DISTINCT l.item_id) FROM wh_lot l JOIN wh_unit c ON c.id = l.unit_id WHERE c.site_id = t.id AND l.total > 0) AS skus
		FROM wh_site t JOIN wh_unit u ON u.site_id = t.id AND u.kind = 'ROOT' LEFT JOIN hr_employee e ON e.id = t.manager_id ORDER BY t.is_active DESC, t.code`)
}

func (s *Service) saveSite(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	op := byte(rbac.Add)
	if id > 0 {
		op = rbac.Edit
	}
	p, err := need(r, "1717", op)
	if err != nil {
		return err
	}
	var v struct {
		Code     string   `json:"code"`
		Name     string   `json:"name"`
		Kind     string   `json:"kind"`
		Manager  *int64   `json:"manager_id"`
		Address  string   `json:"address"`
		Note     string   `json:"note"`
		Capacity *float64 `json:"capacity"`
		Active   *bool    `json:"is_active"`
	}
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&v.Code, 30, "Mã kho"}, {&v.Name, 200, "Tên kho"}, {&v.Address, 300, "Địa chỉ"}, {&v.Note, 1000, "Ghi chú"}} {
		if err := clean(x.v, x.n, x.l); err != nil {
			return err
		}
	}
	v.Kind = nz(v.Kind, "RAW")
	if v.Name == "" || !in(v.Kind, "RAW", "WIP", "FG", "SPARE") {
		return platform.BadRequest("Nhập tên kho và chọn loại kho")
	}
	if v.Capacity != nil && *v.Capacity <= 0 {
		v.Capacity = nil
	}
	active := v.Active == nil || *v.Active
	ctx := r.Context()
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if id == 0 {
			var err error
			if v.Code == "" {
				if v.Code, err = platform.FreeCode(ctx, tx, "KHO", 2, "wh_site"); err != nil {
					return err
				}
			}
			if err = tx.QueryRow(ctx, `INSERT INTO wh_site (code,name,kind,manager_id,address,note,is_active,created_by) VALUES ($1,$2,$3,$4,NULLIF($5,''),NULLIF($6,''),$7,$8) RETURNING id`,
				v.Code, v.Name, v.Kind, v.Manager, v.Address, v.Note, active, p.UserID).Scan(&id); err != nil {
				return dup(err, "Mã kho “%s” đã có", v.Code)
			}
			_, err = tx.Exec(ctx, `INSERT INTO wh_unit (site_id,kind,code,name,capacity) VALUES ($1,'ROOT',$2,$3,$4)`, id, v.Code, v.Name, v.Capacity)
			return err
		}
		if v.Code == "" {
			return platform.BadRequest("Nhập mã kho")
		}
		var oldKind string
		if err := tx.QueryRow(ctx, `SELECT kind FROM wh_site WHERE id = $1 FOR UPDATE`, id).Scan(&oldKind); err != nil {
			return err
		}
		if !active || oldKind != v.Kind {
			var busy bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wh_lot l JOIN wh_unit u ON u.id = l.unit_id WHERE u.site_id = $1 AND l.total > 0)
				OR EXISTS (SELECT 1 FROM wh_doc WHERE (site_id = $1 OR to_site_id = $1) AND status <> 'DONE')`, id).Scan(&busy); err != nil {
				return err
			}
			if busy {
				return platform.Conflict("Kho còn hàng hoặc còn phiếu đang mở, chưa ngừng dùng hay đổi loại kho được")
			}
		}
		t, err := tx.Exec(ctx, `UPDATE wh_site SET code=$2,name=$3,kind=$4,manager_id=$5,address=NULLIF($6,''),note=NULLIF($7,''),is_active=$8,updated_by=$9,updated_at=now() WHERE id=$1`,
			id, v.Code, v.Name, v.Kind, v.Manager, v.Address, v.Note, active, p.UserID)
		if err != nil {
			return dup(err, "Mã kho “%s” đã có", v.Code)
		}
		if t.RowsAffected() == 0 {
			return pgx.ErrNoRows
		}
		_, err = tx.Exec(ctx, `UPDATE wh_unit SET code=$2,name=$3,capacity=$4 WHERE site_id=$1 AND kind='ROOT'`, id, v.Code, v.Name, v.Capacity)
		return err
	})
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1717", map[bool]string{true: "INSERT", false: "UPDATE"}[op == rbac.Add], "wh_site", id, v)
	platform.OK(w, map[string]any{"id": id, "code": v.Code})
	return nil
}

// deleteSite: kho chưa từng có chứng từ thì xóa cả cây vị trí; đã có thì chỉ ngừng dùng.
func (s *Service) deleteSite(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1717", rbac.Delete)
	if err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var code string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM wh_unit WHERE site_id = $1`, id); err != nil {
			return err
		}
		return tx.QueryRow(ctx, `DELETE FROM wh_site WHERE id = $1 RETURNING code`, id).Scan(&code)
	})
	if fk(err) {
		return platform.Conflict("Kho đã có hàng hoặc chứng từ, chỉ có thể ngừng dùng")
	}
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1717", "DELETE", "wh_site", id, code)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// fk: bản ghi đang được chứng từ hoặc tồn kho tham chiếu.
func fk(err error) bool {
	var e *pgconn.PgError
	return errors.As(err, &e) && e.Code == "23503"
}
