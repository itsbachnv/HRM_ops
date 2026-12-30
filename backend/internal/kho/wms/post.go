package wms

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
)

// Ghi tồn. Chỉ tệp này sửa wh_lot, wh_serial; mỗi lần đổi total đều ghi wh_move, và luôn chạy sau lock().

func record(ctx context.Context, tx pgx.Tx, d *docT, item, unit, lot int64, qty float64) error {
	_, err := tx.Exec(ctx, `INSERT INTO wh_move (kind,site_id,unit_id,item_id,lot_id,qty,doc_id,user_id) SELECT $1, u.site_id, u.id, $2, $3, $4, $5, $6 FROM wh_unit u WHERE u.id = $7`,
		d.Kind, item, lot, qty, d.ID, d.user, unit)
	return err
}

// book giữ hàng (sign = 1) hoặc nhả hàng (−1) của mọi dòng; dòng chuyển chưa có nơi đến thì bỏ qua.
func book(ctx context.Context, tx pgx.Tx, d *docT, sign float64) error {
	for _, l := range d.lines {
		if d.Kind == "MOVE" && l.Unit == nil {
			continue
		}
		if len(l.Serials) > 0 {
			from, to := "IN", "BOOKED"
			if sign < 0 {
				from, to = to, from
			}
			t, err := tx.Exec(ctx, `UPDATE wh_serial SET status = $3 WHERE lot_id = $1 AND serial_no = ANY($2) AND status = $4`, *l.Lot, l.Serials, to, from)
			if err != nil {
				return err
			}
			if int(t.RowsAffected()) != len(l.Serials) {
				return platform.Conflict("%s: có serial đã xuất, đã được phiếu khác giữ hoặc đã sang lô khác", l.item.Code)
			}
		}
		t, err := tx.Exec(ctx, `UPDATE wh_lot SET booked = booked + $2 WHERE id = $1 AND booked + $2 BETWEEN 0 AND total`, *l.Lot, sign*l.Qty)
		if err != nil {
			return err
		}
		if t.RowsAffected() == 0 {
			var free float64
			if err := tx.QueryRow(ctx, `SELECT (total-booked)::float8 FROM wh_lot WHERE id = $1`, *l.Lot).Scan(&free); err != nil {
				return err
			}
			return platform.Conflict("%s lô %s chỉ còn %v dùng được, phiếu cần %v", l.item.Code, nz(l.LotNo, "không số"), free, l.Qty)
		}
	}
	return nil
}

// slotFor giữ chỗ đã chọn; chưa chọn thì tìm chỗ như lúc xếp; 0 = ô không chia chỗ hoặc hết chỗ.
func slotFor(s *space, l *lineInput) (int, error) {
	u := s.units[*l.Unit]
	if u == nil || u.kids > 0 {
		return 0, platform.Conflict("Vị trí cất của %s không còn dùng được, chọn lại", l.item.Code)
	}
	n := val(l.Slot)
	if n > u.Slots {
		return 0, platform.Conflict("%s không có chỗ số %d", u.Code, n)
	}
	x := stockT{Item: l.item, Qty: l.Qty, LotNo: l.LotNo, Slot: n}
	if n == 0 && u.Slots > 0 {
		n = s.pickSlot(u, x)
		x.Slot = n
	}
	s.add(u.ID, x)
	return n, nil
}

// postIn: mỗi dòng thành một lô mới, không gộp vào lô cũ kể cả khi trùng số lô (R14).
func postIn(ctx context.Context, tx pgx.Tx, d *docT, m modes) error {
	if err := makeCodes(ctx, tx, d.Site, d.lines, m); err != nil {
		return err
	}
	s, err := loadSpace(ctx, tx, []int64{d.Site}, false, 0)
	if err != nil {
		return err
	}
	for i, l := range d.lines {
		if l.item.serial() && float64(len(l.Serials)) != l.Qty {
			return platform.Conflict("%s: có %d serial nhưng số lượng là %v", l.item.Code, len(l.Serials), l.Qty)
		}
		slot, err := slotFor(s, l)
		if err != nil {
			return err
		}
		exp, _ := day(l.Expiry, "")
		war, _ := day(l.Warranty, "")
		var lot int64
		if err := tx.QueryRow(ctx, `INSERT INTO wh_lot (item_id,unit_id,slot_no,lot_no,total,unit_cost,expiry_date,warranty_date,in_line_id) VALUES ($1,$2,NULLIF($3,0),NULLIF($4,''),$5,$6,$7,$8,$9) RETURNING id`,
			l.Item, *l.Unit, slot, l.LotNo, l.Qty, l.Cost, exp, war, d.lineIDs[i]).Scan(&lot); err != nil {
			return err
		}
		if len(l.Serials) > 0 {
			var old string
			if err := tx.QueryRow(ctx, `SELECT serial_no FROM wh_serial WHERE item_id = $1 AND lower(serial_no) IN (SELECT lower(x) FROM unnest($2::text[]) x) LIMIT 1`, l.Item, l.Serials).Scan(&old); err == nil {
				return platform.Conflict("%s: serial %s đã từng nhập kho", l.item.Code, old)
			} else if err != pgx.ErrNoRows {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO wh_serial (item_id,lot_id,serial_no) SELECT $1, $2, x FROM unnest($3::text[]) x`, l.Item, lot, l.Serials); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE wh_doc_line SET new_lot_id=$2, slot_no=NULLIF($3,0), lot_no=NULLIF($4,''), serials=$5 WHERE id=$1`, d.lineIDs[i], lot, slot, l.LotNo, l.Serials); err != nil {
			return err
		}
		if err := record(ctx, tx, d, l.Item, *l.Unit, lot, l.Qty); err != nil {
			return err
		}
	}
	return nil
}

type lotState struct {
	unit          int64
	total, booked float64
	received      time.Time
}

// leave trừ một dòng khỏi lô nguồn và nhả đúng phần chính phiếu này đã giữ.
func leave(ctx context.Context, tx pgx.Tx, l *lineInput) error {
	t, err := tx.Exec(ctx, `UPDATE wh_lot SET total = total - $2, booked = booked - $2 WHERE id = $1 AND booked >= $2`, *l.Lot, l.Qty)
	if err == nil && t.RowsAffected() == 0 {
		return platform.Conflict("%s lô %s không còn đủ hàng", l.item.Code, nz(l.LotNo, "không số"))
	}
	return err
}

func readLot(ctx context.Context, tx pgx.Tx, id int64) (x lotState, err error) {
	err = tx.QueryRow(ctx, `SELECT unit_id, total::float8, booked::float8, received_at FROM wh_lot WHERE id = $1`, id).Scan(&x.unit, &x.total, &x.booked, &x.received)
	return
}

func postOut(ctx context.Context, tx pgx.Tx, d *docT) error {
	for i, l := range d.lines {
		x, err := readLot(ctx, tx, *l.Lot)
		if err != nil {
			return err
		}
		if err := leave(ctx, tx, l); err != nil {
			return err
		}
		if len(l.Serials) > 0 {
			t, err := tx.Exec(ctx, `UPDATE wh_serial SET status = 'OUT' WHERE lot_id = $1 AND serial_no = ANY($2) AND status = 'BOOKED'`, *l.Lot, l.Serials)
			if err != nil {
				return err
			}
			if int(t.RowsAffected()) != len(l.Serials) {
				return platform.Conflict("%s: có serial không còn trong kho", l.item.Code)
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE wh_doc_line SET from_unit_id = $2 WHERE id = $1`, d.lineIDs[i], x.unit); err != nil {
			return err
		}
		if err := record(ctx, tx, d, l.Item, x.unit, *l.Lot, -l.Qty); err != nil {
			return err
		}
	}
	return nil
}

// postMove: chuyển nguyên lô khi dòng lấy hết lô và không phiếu nào khác giữ; còn lại thì tách lô mới cùng số lô, hạn, giá, ngày nhận (R11).
func postMove(ctx context.Context, tx pgx.Tx, d *docT) error {
	s, err := loadSpace(ctx, tx, []int64{*d.To}, false, 0)
	if err != nil {
		return err
	}
	for i, l := range d.lines {
		if l.Unit == nil {
			continue
		}
		x, err := readLot(ctx, tx, *l.Lot)
		if err != nil {
			return err
		}
		slot, err := slotFor(s, l)
		if err != nil {
			return err
		}
		lot := *l.Lot
		if x.total-l.Qty < eps && x.booked-l.Qty < eps {
			if _, err := tx.Exec(ctx, `UPDATE wh_lot SET unit_id = $2, slot_no = NULLIF($3,0), booked = 0 WHERE id = $1`, lot, *l.Unit, slot); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `UPDATE wh_serial SET status = 'IN' WHERE lot_id = $1 AND status = 'BOOKED'`, lot); err != nil {
				return err
			}
		} else {
			if err := leave(ctx, tx, l); err != nil {
				return err
			}
			if err := tx.QueryRow(ctx, `INSERT INTO wh_lot (item_id,unit_id,slot_no,lot_no,total,unit_cost,expiry_date,warranty_date,received_at,in_line_id)
				SELECT item_id,$2,NULLIF($3,0),lot_no,$4,unit_cost,expiry_date,warranty_date,received_at,in_line_id FROM wh_lot WHERE id = $1 RETURNING id`, *l.Lot, *l.Unit, slot, l.Qty).Scan(&lot); err != nil {
				return err
			}
			if len(l.Serials) > 0 {
				t, err := tx.Exec(ctx, `UPDATE wh_serial SET status = 'IN', lot_id = $3 WHERE lot_id = $1 AND serial_no = ANY($2) AND status = 'BOOKED'`, *l.Lot, l.Serials, lot)
				if err != nil {
					return err
				}
				if int(t.RowsAffected()) != len(l.Serials) {
					return platform.Conflict("%s: có serial không còn trong lô", l.item.Code)
				}
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE wh_doc_line SET from_unit_id = $2, new_lot_id = $3, slot_no = NULLIF($4,0) WHERE id = $1`, d.lineIDs[i], x.unit, lot, slot); err != nil {
			return err
		}
		if err := record(ctx, tx, d, l.Item, x.unit, *l.Lot, -l.Qty); err != nil {
			return err
		}
		if err := record(ctx, tx, d, l.Item, *l.Unit, lot, l.Qty); err != nil {
			return err
		}
	}
	return nil
}

type countRow struct {
	ID, Unit, Item int64
	Slot           int
	Lot            *int64
	LotNo          string
	Counted        float64
	System         float64 // số sổ tại lúc đếm
	Late           bool    // lô vào kho sau thời điểm đếm
	Newer          bool    // lô đã có phiếu kiểm kê hoàn tất tính tới thời điểm muộn hơn
	Serial         bool
	it             itemT
}

// postCount đưa phần lệch của phiếu kiểm kê vào tồn, trả về số lô có thay đổi. Mọi dòng đã có số đếm.
func postCount(ctx context.Context, tx pgx.Tx, c *countT) (changed int, err error) {
	rows, err := tx.Query(ctx, `SELECT l.id, l.unit_id, l.item_id, COALESCE(l.slot_no,0), l.lot_id, COALESCE(l.lot_no,''), l.counted::float8, COALESCE(`+bookAt+`,0)::float8, i.code, i.tracking IN ('SERIAL','LOT_SERIAL'),
			COALESCE((SELECT min(at) FROM wh_move m WHERE m.lot_id = l.lot_id) > `+asOf+`, false),
			EXISTS (SELECT 1 FROM wh_count_line o JOIN wh_count k ON k.id = o.count_id WHERE o.lot_id = l.lot_id AND k.id <> l.count_id AND k.status = 'DONE' AND LEAST(o.counted_at, (k.count_date + 1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') > `+asOf+`)
		FROM wh_count_line l JOIN wh_item i ON i.id = l.item_id LEFT JOIN wh_lot b ON b.id = l.lot_id WHERE l.count_id = $1 ORDER BY l.id`, c.ID, dayEnd(c.Date))
	if err != nil {
		return 0, err
	}
	lines, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (*countRow, error) {
		l := &countRow{}
		return l, r.Scan(&l.ID, &l.Unit, &l.Item, &l.Slot, &l.Lot, &l.LotNo, &l.Counted, &l.System, &l.it.Code, &l.Serial, &l.Late, &l.Newer)
	})
	if err != nil {
		return 0, err
	}
	for _, l := range lines {
		var diff, system float64
		var lot int64
		skip := l.Late || l.Newer
		switch {
		case l.Lot == nil:
			if l.Counted <= 0 {
				skip = true
				break
			}
			if err = tx.QueryRow(ctx, `INSERT INTO wh_lot (item_id,unit_id,slot_no,lot_no,total,unit_cost,expiry_date,warranty_date) SELECT $1,$2,NULLIF($3,0),NULLIF($4,''),0, o.unit_cost, o.expiry_date, o.warranty_date
				FROM (SELECT 1) x LEFT JOIN LATERAL (SELECT unit_cost, CASE WHEN lower(COALESCE(lot_no,'')) = lower($4) AND $4 <> '' THEN expiry_date END AS expiry_date, CASE WHEN lower(COALESCE(lot_no,'')) = lower($4) AND $4 <> '' THEN warranty_date END AS warranty_date
					FROM wh_lot WHERE item_id = $1 ORDER BY lower(COALESCE(lot_no,'')) = lower($4) DESC, unit_cost IS NULL, id DESC LIMIT 1) o ON true RETURNING id`, l.Item, l.Unit, l.Slot, l.LotNo).Scan(&lot); err != nil {
				return
			}
			diff = l.Counted
		case l.Serial:
			lot = *l.Lot
			if err = tx.QueryRow(ctx, `SELECT count(*)::float8 FROM wh_count_serial WHERE line_id = $1 AND known`, l.ID).Scan(&system); err != nil {
				return
			}
		default:
			lot, system, diff = *l.Lot, l.System, l.Counted-l.System
		}
		if !skip && l.Serial {
			if diff, err = postSerials(ctx, tx, c, l, lot); err != nil {
				return
			}
		}
		if diff = round4(diff); skip {
			diff = 0
		}
		if diff != 0 {
			if err = shift(ctx, tx, c, l.it.Code, l.LotNo, lot, diff); err != nil {
				return
			}
			changed++
		}
		if _, err = tx.Exec(ctx, `UPDATE wh_count_line SET system = $2, posted = $3, new_lot_id = CASE WHEN lot_id IS NULL THEN NULLIF($4::bigint,0) END WHERE id = $1`, l.ID, system, !skip, lot); err != nil {
			return
		}
	}
	return
}

// shift cộng phần lệch vào một lô và ghi sổ.
func shift(ctx context.Context, tx pgx.Tx, c *countT, item, lotNo string, lot int64, diff float64) error {
	var total, booked float64
	if err := tx.QueryRow(ctx, `SELECT total::float8, booked::float8 FROM wh_lot WHERE id = $1`, lot).Scan(&total, &booked); err != nil {
		return err
	}
	name := item + " lô " + nz(lotNo, "không số")
	if total+diff < -eps {
		return platform.Conflict("%s: sau lúc đếm đã xuất nhiều hơn số đếm được, đếm lại lô này", name)
	}
	if total+diff < booked-eps {
		return platform.Conflict("%s: phiếu khác đang giữ %v, sau kiểm kê chỉ còn %v. Trả phiếu đó về trước rồi hoàn tất lại", name, booked, round4(total+diff))
	}
	if _, err := tx.Exec(ctx, `UPDATE wh_lot SET total = total + $2 WHERE id = $1`, lot, diff); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO wh_move (kind,site_id,unit_id,item_id,lot_id,qty,count_id,user_id) SELECT 'COUNT', u.site_id, u.id, b.item_id, b.id, $2, $3, $4 FROM wh_lot b JOIN wh_unit u ON u.id = b.unit_id WHERE b.id = $1`, lot, diff, c.ID, c.user)
	return err
}

// postSerials: serial không thấy thì loại khỏi tồn, serial thấy ngoài sổ thì đưa vào lô. Serial đã xuất sau khi đếm giữ nguyên. Trả về phần lệch của lô.
func postSerials(ctx context.Context, tx pgx.Tx, c *countT, l *countRow, lot int64) (diff float64, err error) {
	type row struct {
		no           string
		known, found bool
		id, at       *int64
		status, unit *string
	}
	rows, err := tx.Query(ctx, `SELECT z.serial_no, z.known, z.found, s.id, s.lot_id, s.status, u.code FROM wh_count_serial z LEFT JOIN wh_serial s ON s.item_id = $2 AND lower(s.serial_no) = lower(z.serial_no) LEFT JOIN wh_lot b ON b.id = s.lot_id LEFT JOIN wh_unit u ON u.id = b.unit_id
		WHERE z.line_id = $1 ORDER BY z.found, z.id`, l.ID, l.Item)
	if err != nil {
		return
	}
	all, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (x row, err error) {
		return x, r.Scan(&x.no, &x.known, &x.found, &x.id, &x.at, &x.status, &x.unit)
	})
	if err != nil {
		return
	}
	for _, x := range all {
		here := x.at != nil && *x.at == lot
		in_ := x.status != nil && (*x.status == "IN" || *x.status == "BOOKED")
		switch {
		case !x.found:
			if !here || !in_ { // đã xuất hoặc đã chuyển sang lô khác sau khi đếm
				continue
			}
			if *x.status == "BOOKED" {
				return 0, platform.Conflict("%s: serial %s đếm không thấy nhưng phiếu khác đang giữ. Trả phiếu đó về trước rồi hoàn tất lại", l.it.Code, x.no)
			}
			if _, err = tx.Exec(ctx, `UPDATE wh_serial SET status = 'SCRAP' WHERE id = $1`, *x.id); err != nil {
				return
			}
			diff--
		case x.known: // thấy và có trong sổ: chỉ sửa khi phiếu kiểm kê khác vừa loại nó
			if here && *x.status == "SCRAP" {
				if _, err = tx.Exec(ctx, `UPDATE wh_serial SET status = 'IN' WHERE id = $1`, *x.id); err != nil {
					return
				}
				diff++
			}
		case x.id == nil:
			if _, err = tx.Exec(ctx, `INSERT INTO wh_serial (item_id, lot_id, serial_no) VALUES ($1,$2,$3)`, l.Item, lot, x.no); err != nil {
				return
			}
			diff++
		case in_:
			if here {
				continue
			}
			return 0, platform.Conflict("%s: serial %s trong sổ đang ở %s. Đếm cả chỗ đó, hoặc lập phiếu chuyển kho", l.it.Code, x.no, *x.unit)
		default: // từng xuất hoặc từng bị loại, nay thấy lại
			if _, err = tx.Exec(ctx, `UPDATE wh_serial SET status = 'IN', lot_id = $2 WHERE id = $1`, *x.id, lot); err != nil {
				return
			}
			diff++
		}
	}
	return
}
