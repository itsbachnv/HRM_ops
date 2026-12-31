package wms

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Kiểm kê (1715): chọn chỗ cần đếm › đếm từng lô, từng serial › hoàn tất thì phần lệch vào tồn (postCount ở post.go).
// Lệch = số đếm − số sổ TẠI LÚC ĐẾM, nên hàng nhập, xuất sau khi đếm vẫn đúng. Phiếu lập cho ngày đã qua thì so với tồn cuối ngày đó.

const countCode = "1715"

type countHead struct {
	Site   int64   `json:"site_id"`
	Date   string  `json:"count_date"`
	Person *int64  `json:"person_id"`
	Note   string  `json:"note"`
	Key    string  `json:"client_key"`
	Units  []int64 `json:"units"`
}

func (v *countHead) check() (time.Time, error) {
	if err := clean(&v.Note, 1000, "Ghi chú"); err != nil {
		return time.Time{}, err
	}
	if err := clean(&v.Key, 60, "Khóa phiếu"); err != nil {
		return time.Time{}, err
	}
	d, err := platform.ParseDate(v.Date)
	if err != nil {
		return d, platform.BadRequest("Chọn ngày kiểm kê")
	}
	if d.After(platform.Today()) {
		return d, platform.BadRequest("Ngày kiểm kê không được sau hôm nay")
	}
	return d, nil
}

// dayEnd: 0 giờ ngày hôm sau, giờ Việt Nam.
func dayEnd(d time.Time) time.Time {
	return time.Date(d.Year(), d.Month(), d.Day()+1, 0, 0, 0, 0, platform.VN)
}

func (s *Service) saveCount(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	p, err := need(r, countCode, map[bool]byte{true: rbac.Add, false: rbac.Edit}[id == 0])
	if err != nil {
		return err
	}
	var v countHead
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	d, err := v.check()
	if err != nil {
		return err
	}
	ctx, code := r.Context(), ""
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lock(ctx, tx); err != nil {
			return err
		}
		if id > 0 {
			c, err := openCount(ctx, tx, id)
			if err != nil {
				return err
			}
			code = c.Code
			if _, err := tx.Exec(ctx, `UPDATE wh_count SET count_date=$2, person_id=$3, note=NULLIF($4,''), updated_by=$5, updated_at=now() WHERE id=$1`, id, d, v.Person, v.Note, p.UserID); err != nil {
				return err
			}
			c.Date = d
			return syncCount(ctx, tx, c)
		}
		if v.Key != "" { // gửi lại do mạng chập chờn: trả phiếu đã tạo
			if tx.QueryRow(ctx, `SELECT id, code FROM wh_count WHERE client_key = $1 AND created_by = $2`, v.Key, p.UserID).Scan(&id, &code) == nil {
				return nil
			}
		}
		if _, err := siteFor(ctx, tx, v.Site); err != nil {
			return err
		}
		key := fmt.Sprintf("STK-%d", d.Year())
		n, err := seq(ctx, tx, key)
		if err != nil {
			return err
		}
		code = fmt.Sprintf("%s-%04d", key, n)
		if err := tx.QueryRow(ctx, `INSERT INTO wh_count (code,client_key,site_id,count_date,person_id,note,created_by) VALUES ($1,NULLIF($2,''),$3,$4,$5,NULLIF($6,''),$7) RETURNING id`, code, v.Key, v.Site, d, v.Person, v.Note, p.UserID).Scan(&id); err != nil {
			return err
		}
		return addPlaces(ctx, tx, &countT{ID: id, Code: code, Site: v.Site, Date: d}, v.Units)
	})
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, countCode, map[bool]string{true: "UPDATE", false: "INSERT"}[r.Method == http.MethodPut], "wh_count", id, v)
	platform.OK(w, map[string]any{"id": id, "code": code})
	return nil
}

type countT struct {
	ID, Site     int64
	Code, Status string
	Date         time.Time
	user         int64
}

func readCount(ctx context.Context, tx pgx.Tx, id int64) (*countT, error) {
	c := &countT{ID: id}
	err := tx.QueryRow(ctx, `SELECT code, status, site_id, count_date::timestamp FROM wh_count WHERE id = $1 FOR UPDATE`, id).Scan(&c.Code, &c.Status, &c.Site, &c.Date)
	if err == pgx.ErrNoRows {
		return nil, platform.NotFound("Phiếu kiểm kê này đã bị xóa")
	}
	return c, err
}

func openCount(ctx context.Context, tx pgx.Tx, id int64) (*countT, error) {
	c, err := readCount(ctx, tx, id)
	if err == nil && c.Status != "DRAFT" {
		return nil, platform.Conflict("Phiếu %s đã hoàn tất, không sửa được", c.Code)
	}
	return c, err
}

// addPlaces chọn thêm chỗ để đếm. Kệ, khu có chia nhỏ thì phải gửi các ô bên trong.
func addPlaces(ctx context.Context, tx pgx.Tx, c *countT, units []int64) error {
	if len(units) > 0 {
		var bad string
		err := tx.QueryRow(ctx, `SELECT COALESCE(u.code, 'này') FROM unnest($1::bigint[]) x LEFT JOIN wh_unit u ON u.id = x WHERE u.id IS NULL OR u.site_id <> $2 OR EXISTS (SELECT 1 FROM wh_unit k WHERE k.parent_id = u.id) AND NOT (u.kind = 'ROOT' AND EXISTS (SELECT 1 FROM wh_lot b WHERE b.unit_id = u.id AND b.total > 0)) LIMIT 1`, units, c.Site).Scan(&bad)
		if err == nil {
			return platform.BadRequest("Vị trí %s không chọn để đếm được, tải lại trang rồi chọn lại", bad)
		} else if err != pgx.ErrNoRows {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO wh_count_place (count_id, unit_id) SELECT DISTINCT $1::bigint, x FROM unnest($2::bigint[]) x ON CONFLICT DO NOTHING`, c.ID, units); err != nil {
			return err
		}
	}
	return syncCount(ctx, tx, c)
}

// syncCount đưa dòng của phiếu nháp khớp với sổ: thêm lô ở những chỗ chưa đếm dòng nào, bỏ dòng chưa đếm mà lô đã đi khỏi chỗ đó. Dòng đã đếm giữ nguyên.
func syncCount(ctx context.Context, tx pgx.Tx, c *countT) error {
	for _, q := range []string{
		`DELETE FROM wh_count_serial z USING wh_count_line l, wh_lot b WHERE z.line_id = l.id AND l.count_id = $1 AND b.id = l.lot_id AND z.known AND z.found IS NULL AND $2::timestamptz IS NOT NULL
			AND NOT EXISTS (SELECT 1 FROM wh_serial s WHERE s.lot_id = b.id AND s.serial_no = z.serial_no AND s.status IN ('IN','BOOKED'))`,
		`DELETE FROM wh_count_line l USING wh_lot b WHERE l.count_id = $1 AND b.id = l.lot_id AND l.counted IS NULL AND NOT EXISTS (SELECT 1 FROM wh_count_serial z WHERE z.line_id = l.id AND z.found IS NOT NULL)
			AND (b.total = 0 OR b.unit_id <> l.unit_id OR (SELECT min(at) FROM wh_move m WHERE m.lot_id = b.id) >= $2)`,
		`INSERT INTO wh_count_line (count_id, unit_id, slot_no, lot_id, item_id, lot_no) SELECT p.count_id, p.unit_id, b.slot_no, b.id, b.item_id, b.lot_no FROM wh_count_place p JOIN wh_lot b ON b.unit_id = p.unit_id
			WHERE p.count_id = $1 AND b.total > 0 AND NOT p.is_empty AND COALESCE((SELECT min(at) FROM wh_move m WHERE m.lot_id = b.id), b.received_at) < $2
			AND NOT EXISTS (SELECT 1 FROM wh_count_line l WHERE l.count_id = p.count_id AND l.unit_id = p.unit_id AND (l.counted IS NOT NULL OR EXISTS (SELECT 1 FROM wh_count_serial z WHERE z.line_id = l.id AND z.found IS NOT NULL)))
			ORDER BY b.id ON CONFLICT DO NOTHING`,
		`INSERT INTO wh_count_serial (line_id, serial_no) SELECT l.id, s.serial_no FROM wh_count_line l JOIN wh_serial s ON s.lot_id = l.lot_id AND s.status IN ('IN','BOOKED')
			WHERE l.count_id = $1 AND $2::timestamptz IS NOT NULL AND NOT EXISTS (SELECT 1 FROM wh_count_serial z WHERE z.line_id = l.id AND z.found IS NOT NULL) ORDER BY s.id ON CONFLICT DO NOTHING`,
	} {
		if _, err := tx.Exec(ctx, q, c.ID, dayEnd(c.Date)); err != nil {
			return err
		}
	}
	return nil
}

// changeCount chạy một việc sửa trên phiếu nháp rồi trả lại phiếu mới nhất.
func (s *Service) changeCount(w http.ResponseWriter, r *http.Request, act string, v any, do func(ctx context.Context, tx pgx.Tx, c *countT) error) error {
	p, err := need(r, countCode, rbac.View)
	if err != nil {
		return err
	}
	if !p.Can(countCode, rbac.Edit) && !p.Can(countCode, rbac.Add) {
		return platform.Forbidden("Không có quyền kiểm kê")
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	if v != nil {
		if err := platform.Decode(r, v); err != nil {
			return err
		}
	}
	ctx := r.Context()
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lock(ctx, tx); err != nil {
			return err
		}
		c, err := openCount(ctx, tx, id)
		if err != nil {
			return err
		}
		c.user = p.UserID
		return do(ctx, tx, c)
	}); err != nil {
		return err
	}
	if act != "" {
		s.audit(r, s.DB, p, countCode, act, "wh_count", id, v)
	}
	return s.sendCount(w, r, id)
}

func (s *Service) countPlaces(w http.ResponseWriter, r *http.Request) error {
	var v struct {
		Add    []int64 `json:"add"`
		Remove []int64 `json:"remove"`
	}
	return s.changeCount(w, r, "PLACES", &v, func(ctx context.Context, tx pgx.Tx, c *countT) error {
		if len(v.Remove) > 0 {
			var code string
			err := tx.QueryRow(ctx, `SELECT u.code FROM wh_count_place p JOIN wh_unit u ON u.id = p.unit_id WHERE p.count_id = $1 AND p.unit_id = ANY($2) AND (p.is_empty OR EXISTS (SELECT 1 FROM wh_count_line l WHERE l.count_id = $1 AND l.unit_id = p.unit_id
				AND (l.lot_id IS NULL OR l.counted IS NOT NULL OR EXISTS (SELECT 1 FROM wh_count_serial z WHERE z.line_id = l.id AND z.found IS NOT NULL)))) LIMIT 1`, c.ID, v.Remove).Scan(&code)
			if err == nil {
				return platform.Conflict("%s đã đếm, xóa số đếm trước khi bỏ chọn", code)
			} else if err != pgx.ErrNoRows {
				return err
			}
			if _, err := tx.Exec(ctx, `DELETE FROM wh_count_place WHERE count_id = $1 AND unit_id = ANY($2)`, c.ID, v.Remove); err != nil {
				return err
			}
		}
		return addPlaces(ctx, tx, c, v.Add)
	})
}

// mark: một lần đếm. Đúng một trong ba: dòng (Line), serial (Serial), chỗ trống (Unit). Age: số giây đã trôi qua kể từ lúc đếm, vì điện thoại có thể gửi muộn khi mất mạng.
type mark struct {
	Line   int64    `json:"line_id"`
	Serial int64    `json:"serial_id"`
	Unit   int64    `json:"unit_id"`
	Qty    *float64 `json:"counted"`
	Found  *bool    `json:"found"`
	Empty  bool     `json:"empty"`
	Age    float64  `json:"age"`
}

func (s *Service) countMarks(w http.ResponseWriter, r *http.Request) error {
	var v struct {
		Marks []mark `json:"marks"`
	}
	return s.changeCount(w, r, "", &v, func(ctx context.Context, tx pgx.Tx, c *countT) error {
		if len(v.Marks) > 5000 {
			return platform.BadRequest("Gửi tối đa 5.000 số đếm mỗi lần")
		}
		for _, m := range v.Marks {
			if err := putMark(ctx, tx, c, m); err != nil {
				return err
			}
		}
		return nil
	})
}

func putMark(ctx context.Context, tx pgx.Tx, c *countT, m mark) error {
	const at = `CASE WHEN $4::float8 > 0 THEN GREATEST(now() - make_interval(secs => LEAST($4::float8, 604800)), (SELECT created_at FROM wh_count WHERE id = $1)) ELSE now() END`
	switch {
	case m.Line > 0:
		if m.Qty != nil {
			if q := round4(*m.Qty); q < 0 || q > 1e11 {
				return platform.BadRequest("Số đếm không được âm")
			} else {
				m.Qty = &q
			}
		}
		// dòng đã mất (người khác bỏ chọn chỗ đó) thì bỏ qua, không chặn các số đếm còn lại
		_, err := tx.Exec(ctx, `UPDATE wh_count_line l SET counted = $3, counted_at = CASE WHEN $3::numeric IS NOT NULL THEN `+at+` END, counted_by = $5 FROM wh_item i WHERE l.id = $2 AND l.count_id = $1 AND i.id = l.item_id AND i.tracking NOT IN ('SERIAL','LOT_SERIAL')`, c.ID, m.Line, m.Qty, m.Age, c.user)
		return err
	case m.Serial > 0:
		var line int64
		var known bool
		err := tx.QueryRow(ctx, `UPDATE wh_count_serial z SET found = $3 FROM wh_count_line l WHERE z.id = $2 AND l.id = z.line_id AND l.count_id = $1 RETURNING l.id, z.known`, c.ID, m.Serial, m.Found).Scan(&line, &known)
		if err == pgx.ErrNoRows {
			return nil
		} else if err != nil {
			return err
		}
		if !known && (m.Found == nil || !*m.Found) { // serial ngoài sổ: bỏ đánh dấu là bỏ luôn
			if _, err := tx.Exec(ctx, `DELETE FROM wh_count_serial WHERE id = $1`, m.Serial); err != nil {
				return err
			}
		}
		return tally(ctx, tx, c, line, m.Age)
	case m.Unit > 0:
		if m.Empty {
			var n int
			if err := tx.QueryRow(ctx, `SELECT count(*) FROM wh_count_line WHERE count_id = $1 AND unit_id = $2`, c.ID, m.Unit).Scan(&n); err != nil {
				return err
			}
			if n > 0 {
				return platform.Conflict("Chỗ này có hàng trong sổ, nhập 0 cho từng dòng nếu không thấy")
			}
		}
		_, err := tx.Exec(ctx, `UPDATE wh_count_place SET is_empty = $3 WHERE count_id = $1 AND unit_id = $2`, c.ID, m.Unit, m.Empty)
		return err
	}
	return platform.BadRequest("Số đếm không hợp lệ")
}

// tally: dòng theo serial có số đếm khi mọi serial đã đánh dấu.
func tally(ctx context.Context, tx pgx.Tx, c *countT, line int64, age float64) error {
	_, err := tx.Exec(ctx, `UPDATE wh_count_line l SET counted = CASE WHEN x.left_ = 0 AND x.n > 0 THEN x.found END, counted_at = CASE WHEN x.left_ = 0 AND x.n > 0 THEN now() - make_interval(secs => LEAST(GREATEST($2::float8, 0), 604800)) END, counted_by = $3
		FROM (SELECT count(*) AS n, count(*) FILTER (WHERE found IS NULL) AS left_, count(*) FILTER (WHERE found) AS found FROM wh_count_serial WHERE line_id = $1) x WHERE l.id = $1`, line, age, c.user)
	return err
}

// countExtra thêm hàng thấy ở kệ mà sổ không có: serial lạ của một dòng có sẵn (Line), hoặc cả một mặt hàng mới ở chỗ đó.
func (s *Service) countExtra(w http.ResponseWriter, r *http.Request) error {
	var v struct {
		Line    int64    `json:"line_id"`
		Unit    int64    `json:"unit_id"`
		Slot    *int     `json:"slot_no"`
		Item    int64    `json:"item_id"`
		LotNo   string   `json:"lot_no"`
		Qty     float64  `json:"counted"`
		Serials []string `json:"serials"`
	}
	return s.changeCount(w, r, "EXTRA", &v, func(ctx context.Context, tx pgx.Tx, c *countT) error {
		if err := clean(&v.LotNo, 100, "Số lô"); err != nil {
			return err
		}
		line := v.Line
		if line > 0 {
			if err := tx.QueryRow(ctx, `SELECT item_id, unit_id FROM wh_count_line WHERE id = $1 AND count_id = $2`, line, c.ID).Scan(&v.Item, &v.Unit); err != nil {
				return platform.NotFound("Dòng này không còn trên phiếu")
			}
		}
		items, err := loadItems(ctx, tx, []int64{v.Item})
		if err != nil {
			return err
		}
		it := items[v.Item]
		if it == nil {
			return platform.BadRequest("Chọn mặt hàng")
		}
		if line == 0 {
			var slots int
			if tx.QueryRow(ctx, `SELECT u.slots FROM wh_count_place p JOIN wh_unit u ON u.id = p.unit_id WHERE p.count_id = $1 AND p.unit_id = $2`, c.ID, v.Unit).Scan(&slots) != nil {
				return platform.BadRequest("Chỗ này chưa được chọn để đếm")
			}
			if val(v.Slot) < 0 || val(v.Slot) > slots {
				return platform.BadRequest("Không có chỗ số %d", val(v.Slot))
			}
			if it.lot() && v.LotNo == "" {
				return platform.BadRequest("%s theo dõi theo lô, nhập số lô", it.Code)
			}
			if !it.lot() {
				v.LotNo = ""
			}
			if v.Qty = round4(v.Qty); !it.serial() && (!(v.Qty > 0) || v.Qty > 1e11) {
				return platform.BadRequest("Nhập số lượng thấy ở kệ")
			}
			if it.serial() && len(v.Serials) == 0 {
				return platform.BadRequest("%s theo dõi theo serial, nhập các serial thấy ở kệ", it.Code)
			}
			if _, err := tx.Exec(ctx, `UPDATE wh_count_place SET is_empty = false WHERE count_id = $1 AND unit_id = $2`, c.ID, v.Unit); err != nil {
				return err
			}
			if err := tx.QueryRow(ctx, `INSERT INTO wh_count_line (count_id,unit_id,slot_no,item_id,lot_no,counted,counted_at,counted_by) VALUES ($1,$2,NULLIF($3,0),$4,NULLIF($5,''),$6,now(),$7) RETURNING id`, c.ID, v.Unit, val(v.Slot), v.Item, v.LotNo, v.Qty, c.user).Scan(&line); err != nil {
				return err
			}
		} else if !it.serial() || len(v.Serials) == 0 {
			return platform.BadRequest("Nhập serial thấy thêm")
		}
		if !it.serial() {
			return nil
		}
		if len(v.Serials) > maxSerials {
			return platform.BadRequest("Tối đa %d serial mỗi lần", maxSerials)
		}
		for _, sn := range v.Serials {
			if err := clean(&sn, 100, "Số serial"); err != nil {
				return err
			}
			if sn == "" {
				continue
			}
			var other string
			if err := tx.QueryRow(ctx, `SELECT u.code FROM wh_count_serial z JOIN wh_count_line l ON l.id = z.line_id JOIN wh_unit u ON u.id = l.unit_id WHERE l.count_id = $1 AND l.item_id = $2 AND lower(z.serial_no) = lower($3) AND (l.id = $4 OR NOT z.known OR z.found IS DISTINCT FROM false) LIMIT 1`, c.ID, v.Item, sn, line).Scan(&other); err == nil {
				return platform.Conflict("Serial %s đã có trên phiếu ở %s", sn, other)
			} else if err != pgx.ErrNoRows {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO wh_count_serial (line_id, serial_no, known, found) VALUES ($1,$2,false,true)`, line, sn); err != nil {
				return err
			}
		}
		return tally(ctx, tx, c, line, 0)
	})
}

// dropExtra xóa dòng hàng ngoài sổ. Dòng có trong sổ thì không xóa được: không thấy hàng là đếm 0.
func (s *Service) dropExtra(w http.ResponseWriter, r *http.Request) error {
	line, err := platform.PathInt(r, "line")
	if err != nil {
		return err
	}
	return s.changeCount(w, r, "", nil, func(ctx context.Context, tx pgx.Tx, c *countT) error {
		t, err := tx.Exec(ctx, `DELETE FROM wh_count_line WHERE id = $1 AND count_id = $2 AND lot_id IS NULL`, line, c.ID)
		if err == nil && t.RowsAffected() == 0 {
			return platform.BadRequest("Hàng có trong sổ thì không xóa khỏi phiếu được, nhập 0 nếu không thấy")
		}
		return err
	})
}

func (s *Service) deleteCount(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, countCode, rbac.Delete)
	if err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx, code := r.Context(), ""
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		c, err := openCount(ctx, tx, id)
		if err != nil {
			return err
		}
		code = c.Code
		_, err = tx.Exec(ctx, `DELETE FROM wh_count WHERE id = $1`, id)
		return err
	}); err != nil {
		return err
	}
	s.audit(r, s.DB, p, countCode, "DELETE", "wh_count", id, code)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// finishCounts: một phiếu lỗi thì không phiếu nào đổi.
func (s *Service) finishCounts(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, countCode, rbac.Approve)
	if err != nil {
		return err
	}
	var v struct {
		IDs []int64 `json:"ids"`
	}
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	if len(v.IDs) == 0 {
		return platform.BadRequest("Chưa chọn phiếu")
	}
	ctx := r.Context()
	var codes []string
	changed := 0
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lock(ctx, tx); err != nil {
			return err
		}
		// ngày trước làm trước, để phiếu của ngày sau là số cuối cùng
		rows, err := tx.Query(ctx, `SELECT id FROM wh_count WHERE id = ANY($1) ORDER BY count_date, id`, v.IDs)
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			return err
		}
		for _, id := range ids {
			c, err := openCount(ctx, tx, id)
			if err != nil {
				return err
			}
			c.user = p.UserID
			n, err := finishCount(ctx, tx, c)
			if err != nil {
				if e, ok := err.(*platform.AppError); ok && len(ids) > 1 {
					e.Message = c.Code + ": " + e.Message
				}
				return err
			}
			changed += n
			codes = append(codes, c.Code)
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, countCode, "FINISH", "wh_count", fmt.Sprint(v.IDs), codes)
	platform.OK(w, map[string]any{"count": len(codes), "codes": codes, "changed": changed})
	return nil
}

func finishCount(ctx context.Context, tx pgx.Tx, c *countT) (int, error) {
	var places int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM wh_count_place WHERE count_id = $1`, c.ID).Scan(&places); err != nil {
		return 0, err
	}
	if places == 0 {
		return 0, platform.BadRequest("Chưa chọn chỗ nào để đếm")
	}
	rows, err := tx.Query(ctx, `SELECT DISTINCT COALESCE(CASE WHEN u.kind = 'CELL' THEN k.code END, u.code) FROM wh_count_place p JOIN wh_unit u ON u.id = p.unit_id LEFT JOIN wh_unit k ON k.id = u.parent_id
		WHERE p.count_id = $1 AND (EXISTS (SELECT 1 FROM wh_count_line l WHERE l.count_id = $1 AND l.unit_id = p.unit_id AND l.counted IS NULL) OR NOT p.is_empty AND NOT EXISTS (SELECT 1 FROM wh_count_line l WHERE l.count_id = $1 AND l.unit_id = p.unit_id)) ORDER BY 1`, c.ID)
	if err != nil {
		return 0, err
	}
	left, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	if n := len(left); n > 0 {
		if n > 10 {
			left = append(left[:10:10], fmt.Sprintf("và %d chỗ khác", n-10))
		}
		return 0, platform.BadRequest("Chưa đếm xong: %s", strings.Join(left, ", "))
	}
	n, err := postCount(ctx, tx, c)
	if err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `UPDATE wh_count SET status = 'DONE', posted_at = now(), posted_by = $2 WHERE id = $1`, c.ID, c.user)
	return n, err
}

// ===== Đọc =====

// asOf: thời điểm mà số đếm của dòng l mô tả; $2 là hết ngày kiểm kê.
const asOf = `LEAST(COALESCE(l.counted_at, now()), $2::timestamptz)`

// bookAt: số sổ của lô b tại asOf. Bút toán kiểm kê là sửa lại số sai từ trước nên luôn được tính vào, dù ghi sau.
const bookAt = `(b.total - COALESCE((SELECT sum(m.qty) FROM wh_move m WHERE m.lot_id = b.id AND m.kind <> 'COUNT' AND m.at > ` + asOf + `), 0))`

const whoIs = `(SELECT COALESCE(e.full_name, y.username) FROM sys_user y LEFT JOIN hr_employee e ON e.id = y.employee_id WHERE y.id = %s)`

var countCols = `SELECT c.id, c.code, c.site_id, t.code AS site_code, t.name AS site, c.count_date, c.person_id, e.full_name AS person, c.note, c.status, c.created_at, ` + fmt.Sprintf(whoIs, "c.created_by") + ` AS created_by, c.posted_at, ` + fmt.Sprintf(whoIs, "c.posted_by") + ` AS posted_by`

const countFrom = ` FROM wh_count c JOIN wh_site t ON t.id = c.site_id LEFT JOIN hr_employee e ON e.id = c.person_id`

func (s *Service) counts(w http.ResponseWriter, r *http.Request) error {
	if _, err := need(r, countCode, rbac.View); err != nil {
		return err
	}
	q := r.URL.Query()
	return s.reply(w, r, countCols+`, COALESCE(x.racks,0) AS racks, COALESCE(x.done,0) AS racks_done, COALESCE(x.names,'') AS rack_names, (SELECT count(*) FROM wh_count_line l WHERE l.count_id = c.id) AS lines`+countFrom+`
		LEFT JOIN LATERAL (SELECT count(*) AS racks, count(*) FILTER (WHERE ok) AS done, left(string_agg(name, ', ' ORDER BY name), 200) AS names FROM (
			SELECT CASE WHEN u.kind = 'CELL' THEN k.code ELSE u.code END AS name, bool_and(CASE WHEN n.n > 0 THEN n.left_ = 0 ELSE p.is_empty END) AS ok
			FROM wh_count_place p JOIN wh_unit u ON u.id = p.unit_id LEFT JOIN wh_unit k ON k.id = u.parent_id, LATERAL (SELECT count(*) AS n, count(*) FILTER (WHERE l.counted IS NULL) AS left_ FROM wh_count_line l WHERE l.count_id = c.id AND l.unit_id = p.unit_id) n
			WHERE p.count_id = c.id GROUP BY CASE WHEN u.kind = 'CELL' THEN k.id ELSE u.id END, 1) g) x ON true
		WHERE ($1::bigint = 0 OR c.site_id = $1) AND ($2 = '' OR c.status = $2) AND ($3 = '' OR c.count_date >= NULLIF($3,'')::date) AND ($4 = '' OR c.count_date <= NULLIF($4,'')::date)
		ORDER BY c.status = 'DONE', c.count_date DESC, c.id DESC LIMIT 1000`, platform.QInt(r, "site_id", 0), q.Get("status"), q.Get("from"), q.Get("to"))
}

func (s *Service) count(w http.ResponseWriter, r *http.Request) error {
	if _, err := need(r, countCode, rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error { // tồn có thể đã đổi từ lần mở trước
		if err := lock(ctx, tx); err != nil {
			return err
		}
		c, err := readCount(ctx, tx, id)
		if err != nil || c.Status == "DONE" {
			return err
		}
		return syncCount(ctx, tx, c)
	}); err != nil {
		return err
	}
	return s.sendCount(w, r, id)
}

// countLines: các dòng kèm số sổ. Đã hoàn tất thì lấy số lúc hoàn tất.
const countLines = `SELECT l.id, l.unit_id, u.code AS unit_code, l.slot_no, l.lot_id, l.item_id, i.code, i.name, i.unit, i.tracking, COALESCE(l.lot_no,'') AS lot_no, b.expiry_date, l.counted, l.counted_at, l.posted, ` +
	`CASE WHEN l.system IS NOT NULL THEN l.system WHEN l.lot_id IS NULL THEN 0 WHEN i.tracking IN ('SERIAL','LOT_SERIAL') THEN (SELECT count(*) FROM wh_count_serial z WHERE z.line_id = l.id AND z.known) ELSE ` + bookAt + ` END AS system,
	COALESCE(b.unit_cost, (SELECT o.unit_cost FROM wh_lot o WHERE o.item_id = l.item_id AND o.unit_cost IS NOT NULL ORDER BY o.id DESC LIMIT 1)) AS unit_cost,
	(SELECT COALESCE(jsonb_agg(jsonb_build_object('id', z.id, 'no', z.serial_no, 'known', z.known, 'found', z.found) ORDER BY z.id), '[]') FROM wh_count_serial z WHERE z.line_id = l.id) AS serials
	FROM wh_count_line l JOIN wh_unit u ON u.id = l.unit_id JOIN wh_item i ON i.id = l.item_id LEFT JOIN wh_lot b ON b.id = l.lot_id WHERE l.count_id = $1 ORDER BY u.code, l.slot_no NULLS LAST, l.id`

func (s *Service) sendCount(w http.ResponseWriter, r *http.Request, id int64) error {
	ctx := r.Context()
	head, err := one(ctx, s.DB, countCols+countFrom+` WHERE c.id = $1`, id)
	if err != nil {
		return err
	}
	var d time.Time
	if err := s.DB.QueryRow(ctx, `SELECT count_date::timestamp FROM wh_count WHERE id = $1`, id).Scan(&d); err != nil {
		return err
	}
	places, err := list(ctx, s.DB, `SELECT unit_id, is_empty FROM wh_count_place WHERE count_id = $1 ORDER BY unit_id`, id)
	if err != nil {
		return err
	}
	lines, err := list(ctx, s.DB, countLines, id, dayEnd(d))
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"count": head, "places": places, "lines": lines})
	return nil
}

// countDiff: báo cáo chênh lệch ra Excel, thừa trước thiếu sau.
func (s *Service) countDiff(w http.ResponseWriter, r *http.Request) error {
	if _, err := need(r, countCode, rbac.Export); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var d time.Time
	var code string
	if err := s.DB.QueryRow(ctx, `SELECT count_date::timestamp, code FROM wh_count WHERE id = $1`, id).Scan(&d, &code); err != nil {
		return err
	}
	rows, err := s.DB.Query(ctx, `SELECT unit_code, COALESCE(slot_no::text,''), code, name, lot_no, unit, system::float8, counted::float8, (counted-system)::float8, COALESCE(unit_cost,0)::float8, ((counted-system)*COALESCE(unit_cost,0))::float8,
		COALESCE((SELECT string_agg(CASE WHEN (z->>'known')::boolean THEN 'thiếu ' ELSE 'thừa ' END || (z->>'no'), ', ') FROM jsonb_array_elements(serials) z WHERE (z->>'known')::boolean <> (z->>'found')::boolean), '')
		FROM (`+countLines+`) x WHERE counted <> system ORDER BY counted < system, unit_code, code, lot_no`, id, dayEnd(d))
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) ([]any, error) { return r.Values() })
	if err != nil {
		return err
	}
	return meta.WriteXLSX(w, "Chênh lệch "+code+".xlsx", "Chênh lệch", []string{"Vị trí", "Chỗ", "Mã hàng", "Tên hàng", "Số lô", "ĐVT", "Sổ", "Đếm", "Lệch", "Đơn giá", "Giá trị lệch", "Serial"}, out, []float64{16, 8, 16, 34, 16, 8, 12, 12, 12, 14, 16, 40})
}
