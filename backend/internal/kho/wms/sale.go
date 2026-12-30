package wms

import (
	"context"
	"math"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
)

// Cửa cho phân hệ bán hàng (20): giữ hàng, xuất, nhập lại. Mọi thay đổi tồn vẫn đi qua phiếu và post.go.

// Want là số lượng (đơn vị gốc của kho) cần của một mặt hàng; Serials trống thì hệ thống tự chọn.
type Want struct {
	Item    int64
	Qty     float64
	Serials []string
}

// Các hàm dùng chung với phân hệ bán hàng.
type (
	Col    = col
	RowErr = rowErr
	Item   = itemInput
)

var (
	List, One, ReadSheet, Number, Template, Fails, PutItem = list, one, readSheet, number, template, fails, putItem
	TrackWord                                              = trackWord
)

func merge(ws []Want) (out []Want) {
	at := map[int64]int{}
	for _, w := range ws {
		if w.Qty <= eps {
			continue
		}
		if i, ok := at[w.Item]; ok {
			out[i].Qty = round4(out[i].Qty + w.Qty)
			out[i].Serials = append(out[i].Serials, w.Serials...)
			continue
		}
		at[w.Item] = len(out)
		w.Qty, w.Serials = round4(w.Qty), append([]string{}, w.Serials...)
		out = append(out, w)
	}
	return
}

// takeSerials lấy đúng các serial người bán đã quét ra khỏi các lô, trả về phần chưa tìm thấy.
func takeSerials(lots []*lotT, want []string) (ls []*lineInput, left []string) {
	left = want
	for _, l := range lots {
		var hit, rest, stay []string
		for _, w := range left {
			found := ""
			for _, s := range l.Serials {
				if strings.EqualFold(s, w) {
					found = s
				}
			}
			if found != "" {
				hit = append(hit, found)
			} else {
				rest = append(rest, w)
			}
		}
		if len(hit) == 0 {
			continue
		}
		for _, s := range l.Serials {
			if !in(s, hit...) {
				stay = append(stay, s)
			}
		}
		id := l.ID
		ls = append(ls, &lineInput{Lot: &id, Qty: float64(len(hit)), Serials: hit})
		l.Serials, l.Available, left = stay, l.Available-float64(len(hit)), rest
	}
	return
}

// Sell lập phiếu xuất cho đơn bán, lấy lần lượt từng kho theo thứ tự lô của mặt hàng. done = xuất ngay, không thì chỉ giữ hàng.
// partial = thiếu hàng vẫn lập phần có được; phần thiếu trả về ở missing.
func Sell(ctx context.Context, tx pgx.Tx, uid int64, sites []int64, sale int64, code, partner, date string, wants []Want, done, partial bool) (docs []int64, missing []string, err error) {
	if err = lock(ctx, tx); err != nil {
		return
	}
	wants = merge(wants)
	var ids []int64
	for _, w := range wants {
		ids = append(ids, w.Item)
	}
	items, err := loadItems(ctx, tx, ids)
	if err != nil {
		return
	}
	m := readModes(ctx, tx)
	for _, site := range sites {
		lots, e := lotsFor(ctx, tx, site, ids)
		if e != nil {
			return nil, nil, e
		}
		v := &docInput{Kind: "OUT", Site: site, Date: date, RefType: "DELIVERY", RefNo: code, Partner: partner, Confirm: true}
		if !done {
			v.Note = "Giữ hàng cho đơn " + code
		}
		for i := range wants {
			w := &wants[i]
			it := items[w.Item]
			if it == nil || w.Qty <= eps {
				continue
			}
			if it.serial() && len(w.Serials) > 0 {
				ls, left := takeSerials(lots[w.Item], w.Serials)
				for _, l := range ls {
					w.Qty = round4(w.Qty - l.Qty)
				}
				v.Lines, w.Serials = append(v.Lines, ls...), left
				continue
			}
			need := w.Qty
			if it.serial() {
				need = math.Ceil(need - eps)
			}
			picks, left := allot(lots[w.Item], it.Policy, need, utcToday())
			for _, p := range picks {
				id := p.Lot.ID
				l := &lineInput{Lot: &id, Qty: p.Qty}
				if it.serial() {
					if int(p.Qty) > len(p.Lot.Serials) {
						return nil, nil, platform.Conflict("%s: số serial trong kho không khớp số lượng, kiểm tra lại ở 1711", it.Code)
					}
					l.Serials = p.Lot.Serials[:int(p.Qty)]
				}
				v.Lines = append(v.Lines, l)
			}
			w.Qty = left
		}
		if len(v.Lines) == 0 {
			continue
		}
		var active bool
		if err = tx.QueryRow(ctx, `SELECT is_active FROM wh_site WHERE id = $1`, site).Scan(&active); err != nil || !active {
			if err != nil {
				return
			}
			return nil, nil, platform.Conflict("Kho lấy hàng đã ngừng dùng, chọn lại ở 2009")
		}
		out, e := putDoc(ctx, tx, uid, 0, v)
		if e != nil {
			return nil, nil, e
		}
		if _, err = tx.Exec(ctx, `UPDATE wh_doc SET sale_id = $2 WHERE id = $1`, out.ID, sale); err != nil {
			return
		}
		d := &docT{ID: out.ID, Site: site, Kind: "OUT", Code: out.Code, Status: "PENDING", user: uid}
		if d.lines, d.lineIDs, err = readLines(ctx, tx, d.ID); err != nil {
			return
		}
		if err = step(ctx, tx, d, "approve", true, m); err != nil {
			return
		}
		if done {
			if err = step(ctx, tx, d, "finish", true, m); err != nil {
				return
			}
		}
		docs = append(docs, d.ID)
	}
	for _, w := range wants {
		it := items[w.Item]
		if it == nil || w.Qty <= eps {
			continue
		}
		if len(w.Serials) > 0 {
			return nil, nil, platform.Conflict("%s: serial %s không có trong kho hoặc đã được giữ", it.Code, strings.Join(w.Serials, ", "))
		}
		missing = append(missing, it.Name+" thiếu "+strconv.FormatFloat(w.Qty, 'f', -1, 64))
	}
	if len(missing) > 0 && !partial {
		return nil, nil, platform.Conflict("Kho không đủ hàng: %s", join(missing))
	}
	return
}

// Release nhả hàng đang giữ của đơn và xóa phiếu giữ.
func Release(ctx context.Context, tx pgx.Tx, docs []int64) error {
	if len(docs) == 0 {
		return nil
	}
	if err := lock(ctx, tx); err != nil {
		return err
	}
	for _, id := range docs {
		d := &docT{ID: id, Kind: "OUT"}
		err := tx.QueryRow(ctx, `SELECT code, status FROM wh_doc WHERE id = $1 FOR UPDATE`, id).Scan(&d.Code, &d.Status)
		if err == pgx.ErrNoRows {
			continue
		}
		if err != nil {
			return err
		}
		if d.Status != "READY" {
			return platform.Conflict("Phiếu %s không còn ở trạng thái giữ hàng", d.Code)
		}
		if d.lines, d.lineIDs, err = readLines(ctx, tx, id); err != nil {
			return err
		}
		if err := book(ctx, tx, d, -1); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM wh_doc WHERE id = $1`, id); err != nil {
			return err
		}
	}
	return nil
}

// Restock nhập lại hàng khách trả vào đúng các lô đã xuất cho đơn. Lô đã chuyển chỗ thì hàng về chỗ mới của lô.
func Restock(ctx context.Context, tx pgx.Tx, uid, sale int64, code, partner, date string, wants []Want) (docs []int64, err error) {
	if err = lock(ctx, tx); err != nil {
		return
	}
	type src struct {
		lot, unit, site, item int64
		qty                   float64
		no                    string
		serials               []string
		cost                  *float64
	}
	bySite, sites := map[int64][]src{}, []int64{}
	for _, w := range merge(wants) {
		rows, e := tx.Query(ctx, `SELECT l.lot_id, b.unit_id, u.site_id, l.item_id, sum(CASE d.kind WHEN 'OUT' THEN l.qty ELSE -l.qty END)::float8, COALESCE(b.lot_no,''), b.unit_cost::float8,
				ARRAY(SELECT s.serial_no FROM wh_serial s WHERE s.lot_id = l.lot_id AND s.status = 'OUT' AND s.serial_no = ANY(SELECT unnest(x.serials) FROM wh_doc_line x JOIN wh_doc y ON y.id = x.doc_id WHERE y.sale_id = $1 AND y.kind = 'OUT' AND x.lot_id = l.lot_id))
			FROM wh_doc_line l JOIN wh_doc d ON d.id = l.doc_id JOIN wh_lot b ON b.id = l.lot_id JOIN wh_unit u ON u.id = b.unit_id
			WHERE d.sale_id = $1 AND d.status = 'DONE' AND l.item_id = $2 GROUP BY l.lot_id, b.unit_id, u.site_id, l.item_id, b.lot_no, b.unit_cost ORDER BY l.lot_id DESC`, sale, w.Item)
		if e != nil {
			return nil, e
		}
		all, e := pgx.CollectRows(rows, func(r pgx.CollectableRow) (x src, err error) {
			err = r.Scan(&x.lot, &x.unit, &x.site, &x.item, &x.qty, &x.no, &x.cost, &x.serials)
			return
		})
		if e != nil {
			return nil, e
		}
		left, serials := w.Qty, w.Serials
		for _, x := range all {
			var back []string
			n := math.Min(left, x.qty)
			if len(x.serials) > 0 || len(serials) > 0 {
				var rest []string
				for _, s := range serials {
					if in(s, x.serials...) {
						back = append(back, s)
					} else {
						rest = append(rest, s)
					}
				}
				serials, n = rest, float64(len(back))
			}
			if n <= eps {
				continue
			}
			x.qty, x.serials, left = n, back, round4(left-n)
			if bySite[x.site] == nil {
				sites = append(sites, x.site)
			}
			bySite[x.site] = append(bySite[x.site], x)
		}
		if len(serials) > 0 {
			return nil, platform.BadRequest("Serial %s không thuộc đơn này", strings.Join(serials, ", "))
		}
	}
	day_, err := day(&date, "Ngày trả")
	if err != nil {
		return
	}
	for _, site := range sites {
		no, e := yearNo(ctx, tx, "IN", *day_)
		if e != nil {
			return nil, e
		}
		d := &docT{Kind: "IN", Site: site, user: uid}
		if err = tx.QueryRow(ctx, `INSERT INTO wh_doc (kind,code,site_id,doc_date,ref_type,ref_no,partner,note,status,created_by,ready_by,ready_at,posted_by,posted_at,sale_id)
			VALUES ('IN',$1,$2,$3,'RETURN',$4,NULLIF($5,''),'Khách trả hàng','DONE',$6,$6,now(),$6,now(),$7) RETURNING id`, no, site, day_, code, partner, uid, sale).Scan(&d.ID); err != nil {
			return
		}
		for i, x := range bySite[site] {
			if x.serials == nil {
				x.serials = []string{}
			}
			if _, err = tx.Exec(ctx, `INSERT INTO wh_doc_line (doc_id,seq,item_id,qty,unit_id,lot_id,new_lot_id,lot_no,unit_cost,serials) VALUES ($1,$2,$3,$4,$5,$6,$6,NULLIF($7,''),$8,$9)`, d.ID, i+1, x.item, x.qty, x.unit, x.lot, x.no, x.cost, x.serials); err != nil {
				return
			}
			if _, err = tx.Exec(ctx, `UPDATE wh_lot SET total = total + $2 WHERE id = $1`, x.lot, x.qty); err != nil {
				return
			}
			if _, err = tx.Exec(ctx, `UPDATE wh_serial SET status = 'IN' WHERE lot_id = $1 AND serial_no = ANY($2)`, x.lot, x.serials); err != nil {
				return
			}
			if err = record(ctx, tx, d, x.item, x.unit, x.lot, x.qty); err != nil {
				return
			}
		}
		docs = append(docs, d.ID)
	}
	return
}

// notSale chặn sửa phiếu kho đang giữ hàng cho đơn bán.
func notSale(ctx context.Context, q platform.Querier, ids []int64) error {
	var doc, sale string
	err := q.QueryRow(ctx, `SELECT d.code, s.code FROM wh_doc d JOIN sl_sale s ON s.id = d.sale_id WHERE d.id = ANY($1) LIMIT 1`, ids).Scan(&doc, &sale)
	if err == pgx.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	return platform.Conflict("Phiếu %s thuộc đơn bán %s, thao tác ở màn bán hàng", doc, sale)
}
