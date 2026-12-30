package wms

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Phiếu nhập (IN), xuất (OUT), chuyển (MOVE): Nháp › Chờ duyệt › Sẵn sàng › Hoàn tất. Hàng chỉ vào / ra tồn khi hoàn tất (post.go).

var prefixOf = map[string]string{"IN": "RCV", "OUT": "ISS", "MOVE": "TRF"}
var refTypes = map[string][]string{"IN": {"PURCHASE", "FG", "RETURN", "OPENING"}, "OUT": {"PRODUCTION", "MAINT", "DELIVERY", "REQUEST"}, "MOVE": {""}}

type lineInput struct {
	Item     int64    `json:"item_id"`
	Qty      float64  `json:"qty"`
	Unit     *int64   `json:"unit_id"`
	Slot     *int     `json:"slot_no"`
	Lot      *int64   `json:"lot_id"`
	LotNo    string   `json:"lot_no"`
	Expiry   *string  `json:"expiry_date"`
	Warranty *string  `json:"warranty_date"`
	Cost     *float64 `json:"unit_cost"`
	Serials  []string `json:"serials"`
	Note     string   `json:"note"`

	item *itemT
	from *int64
}

type docInput struct {
	Kind    string       `json:"kind"`
	Code    string       `json:"code"`
	Site    int64        `json:"site_id"`
	To      *int64       `json:"to_site_id"`
	Date    string       `json:"doc_date"`
	RefType string       `json:"ref_type"`
	RefNo   string       `json:"ref_no"`
	Partner string       `json:"partner"`
	Person  *int64       `json:"person_id"`
	Note    string       `json:"note"`
	Key     string       `json:"client_key"`
	Confirm bool         `json:"confirm"` // đã đồng ý lấy hàng sai thứ tự / hết hạn
	Lines   []*lineInput `json:"lines"`   // bỏ trống khi chỉ sửa phần đầu của phiếu đã gửi duyệt
}

type saved struct {
	ID       int64    `json:"id"`
	Code     string   `json:"code"`
	Warnings []string `json:"warnings"`
}

// askOrder: máy khách hiện nội dung này rồi gửi lại kèm confirm.
func askOrder(ps []string) error {
	return platform.Err(409, "CONFIRM_ORDER", "%s", strings.Join(ps, "\n"))
}

func (s *Service) saveDoc(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	var v docInput
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	op := byte(rbac.Add)
	if id > 0 {
		op = rbac.Edit
		if err := s.DB.QueryRow(r.Context(), `SELECT kind FROM wh_doc WHERE id = $1`, id).Scan(&v.Kind); err != nil {
			return err
		}
		if err := notSale(r.Context(), s.DB, []int64{id}); err != nil {
			return err
		}
	}
	if codeOf[v.Kind] == "" {
		return platform.BadRequest("Loại phiếu không hợp lệ")
	}
	p, err := need(r, codeOf[v.Kind], op)
	if err != nil {
		return err
	}
	var out saved
	if err := platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) (err error) {
		out, err = putDoc(r.Context(), tx, p.UserID, id, &v)
		return
	}); err != nil {
		return err
	}
	s.audit(r, s.DB, p, codeOf[v.Kind], map[bool]string{true: "INSERT", false: "UPDATE"}[id == 0], "wh_doc", out.ID, v)
	platform.OK(w, out)
	return nil
}

func day(v *string, label string) (*time.Time, error) {
	if v == nil || *v == "" {
		return nil, nil
	}
	t, err := platform.ParseDate(*v)
	if err != nil {
		return nil, platform.BadRequest("%s không hợp lệ", label)
	}
	return &t, nil
}

func utcToday() time.Time {
	t := platform.Today()
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
}

func putDoc(ctx context.Context, tx pgx.Tx, uid, id int64, v *docInput) (out saved, err error) {
	if err = lock(ctx, tx); err != nil {
		return
	}
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&v.Code, 50, "Mã phiếu"}, {&v.RefNo, 100, "Số tham chiếu"}, {&v.Partner, 200, "Đối tác"}, {&v.Note, 1000, "Ghi chú"}, {&v.Key, 60, "Khóa phiếu"}} {
		if err = clean(x.v, x.n, x.l); err != nil {
			return
		}
	}
	if id == 0 && v.Key != "" { // bấm lưu hai lần hoặc mạng chập chờn: trả lại phiếu đã tạo
		if e := tx.QueryRow(ctx, `SELECT id, code FROM wh_doc WHERE client_key = $1 AND created_by = $2`, v.Key, uid).Scan(&out.ID, &out.Code); e == nil {
			return
		}
	}
	d, err := day(&v.Date, "Ngày phiếu")
	if err != nil {
		return
	}
	if d == nil {
		return out, platform.BadRequest("Chọn ngày phiếu")
	}
	if v.RefType = strings.ToUpper(v.RefType); v.Kind != "MOVE" && v.RefType == "" {
		v.RefType = refTypes[v.Kind][0]
	}
	if !in(v.RefType, refTypes[v.Kind]...) {
		return out, platform.BadRequest("Loại nhập / xuất không hợp lệ")
	}
	if id > 0 {
		var st, code string
		var site int64
		var to *int64
		if err = tx.QueryRow(ctx, `SELECT status, code, site_id, to_site_id FROM wh_doc WHERE id = $1 FOR UPDATE`, id).Scan(&st, &code, &site, &to); err != nil {
			return
		}
		out.ID, out.Code = id, code
		if st == "DONE" {
			return out, platform.Conflict("Phiếu %s đã hoàn tất, không sửa được", code)
		}
		if st != "DRAFT" {
			if v.Lines != nil {
				return out, platform.Conflict("Phiếu %s đã rời trạng thái nháp, chỉ sửa được phần đầu phiếu", code)
			}
			_, err = tx.Exec(ctx, `UPDATE wh_doc SET doc_date=$2,ref_type=NULLIF($3,''),ref_no=NULLIF($4,''),partner=NULLIF($5,''),person_id=$6,note=NULLIF($7,''),updated_by=$8,updated_at=now() WHERE id=$1`,
				id, d, v.RefType, v.RefNo, v.Partner, v.Person, v.Note, uid)
			return
		}
	}
	siteKind, err := siteFor(ctx, tx, v.Site)
	if err != nil {
		return
	}
	if v.Kind != "MOVE" {
		v.To = nil
	} else {
		if v.To == nil {
			v.To = &v.Site
		}
		if _, err = siteFor(ctx, tx, *v.To); err != nil {
			return
		}
	}
	m := readModes(ctx, tx)
	if err = checkLines(ctx, tx, v, siteKind, m); err != nil {
		return
	}
	if v.Kind == "IN" {
		if err = makeCodes(ctx, tx, v.Site, v.Lines, m); err != nil {
			return
		}
	}
	if out.Warnings, err = checkRoom(ctx, tx, v.Kind, v.Site, v.To, id, v.Lines, m); err != nil {
		return
	}
	if v.Kind == "OUT" && m.Order != "OFF" {
		var ps []string
		if ps, err = checkOrder(ctx, tx, v.Site, v.Lines); err != nil {
			return
		}
		if len(ps) > 0 && m.Order == "WARN" && !v.Confirm {
			return out, askOrder(ps)
		}
		if m.Order == "BLOCK" {
			out.Warnings = append(out.Warnings, ps...)
		}
	}
	if id == 0 {
		if v.Code == "" {
			if v.Code, err = yearNo(ctx, tx, v.Kind, *d); err != nil {
				return
			}
		}
		if err = tx.QueryRow(ctx, `INSERT INTO wh_doc (kind,code,client_key,site_id,to_site_id,doc_date,ref_type,ref_no,partner,person_id,note,created_by) VALUES ($1,$2,NULLIF($3,''),$4,$5,$6,NULLIF($7,''),NULLIF($8,''),NULLIF($9,''),$10,NULLIF($11,''),$12) RETURNING id`,
			v.Kind, v.Code, v.Key, v.Site, v.To, d, v.RefType, v.RefNo, v.Partner, v.Person, v.Note, uid).Scan(&out.ID); err != nil {
			return out, dup(err, "Mã phiếu “%s” đã có", v.Code)
		}
		out.Code = v.Code
	} else {
		if _, err = tx.Exec(ctx, `UPDATE wh_doc SET site_id=$2,to_site_id=$3,doc_date=$4,ref_type=NULLIF($5,''),ref_no=NULLIF($6,''),partner=NULLIF($7,''),person_id=$8,note=NULLIF($9,''),updated_by=$10,updated_at=now() WHERE id=$1`,
			id, v.Site, v.To, d, v.RefType, v.RefNo, v.Partner, v.Person, v.Note, uid); err != nil {
			return
		}
		if _, err = tx.Exec(ctx, `DELETE FROM wh_doc_line WHERE doc_id = $1`, id); err != nil {
			return
		}
	}
	for i, l := range v.Lines {
		exp, _ := day(l.Expiry, "")
		war, _ := day(l.Warranty, "")
		if l.Unit == nil {
			l.Slot = nil
		}
		if _, err = tx.Exec(ctx, `INSERT INTO wh_doc_line (doc_id,seq,item_id,qty,unit_id,slot_no,lot_id,from_unit_id,lot_no,expiry_date,warranty_date,unit_cost,serials,note)
			VALUES ($1,$2,$3,$4,$5,NULLIF($6,0),$7,$8,NULLIF($9,''),$10,$11,$12,$13,NULLIF($14,''))`,
			out.ID, i+1, l.Item, l.Qty, l.Unit, val(l.Slot), l.Lot, l.from, l.LotNo, exp, war, l.Cost, l.Serials, l.Note); err != nil {
			return
		}
	}
	return
}

func val(v *int) int {
	if v == nil {
		return 0
	}
	return *v
}

func siteFor(ctx context.Context, tx pgx.Tx, id int64) (kind string, err error) {
	var active bool
	var code string
	if tx.QueryRow(ctx, `SELECT kind, code, is_active FROM wh_site WHERE id = $1`, id).Scan(&kind, &code, &active) != nil {
		return "", platform.BadRequest("Chọn kho")
	}
	if !active {
		return "", platform.BadRequest("Kho %s đã ngừng dùng", code)
	}
	return
}

// yearNo: RCV-2026-0001, số chạy theo năm; bỏ qua số mà người dùng đã tự đặt.
func yearNo(ctx context.Context, tx pgx.Tx, kind string, d time.Time) (string, error) {
	key := fmt.Sprintf("%s-%d", prefixOf[kind], d.Year())
	for {
		var n int
		var used bool
		if err := tx.QueryRow(ctx, `INSERT INTO sys_seq (prefix, last_no) VALUES ($1, 1) ON CONFLICT (prefix) DO UPDATE SET last_no = sys_seq.last_no + 1 RETURNING last_no`, key).Scan(&n); err != nil {
			return "", err
		}
		code := fmt.Sprintf("%s-%04d", key, n)
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wh_doc WHERE kind = $1 AND lower(code) = lower($2))`, kind, code).Scan(&used); err != nil || !used {
			return code, err
		}
	}
}

func seq(ctx context.Context, tx pgx.Tx, key string) (n int, err error) {
	err = tx.QueryRow(ctx, `INSERT INTO sys_seq (prefix, last_no) VALUES ($1, 1) ON CONFLICT (prefix) DO UPDATE SET last_no = sys_seq.last_no + 1 RETURNING last_no`, key).Scan(&n)
	return
}

func internal(it *itemT, m modes) bool { return nz(it.Source, m.Source) == "INTERNAL" }

// makeCodes sinh số lô <mã kho>-L<yyMMdd>-NNNN và serial <mã hàng>-NNNNNN cho dòng còn trống, khi mã do hệ thống cấp (R42).
func makeCodes(ctx context.Context, tx pgx.Tx, site int64, lines []*lineInput, m modes) error {
	var code string
	if err := tx.QueryRow(ctx, `SELECT code FROM wh_site WHERE id = $1`, site).Scan(&code); err != nil {
		return err
	}
	for _, l := range lines {
		if !internal(l.item, m) {
			continue
		}
		if l.item.lot() && l.LotNo == "" {
			d := platform.Today().Format("060102")
			n, err := seq(ctx, tx, fmt.Sprintf("L%d-%s", site, d))
			if err != nil {
				return err
			}
			l.LotNo = fmt.Sprintf("%s-L%s-%04d", code, d, n)
		}
		for l.item.serial() && float64(len(l.Serials)) < l.Qty-eps {
			n, err := seq(ctx, tx, fmt.Sprintf("SR%d", l.item.ID))
			if err != nil {
				return err
			}
			sn, used := fmt.Sprintf("%s-%06d", l.item.Code, n), false
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wh_serial WHERE item_id = $1 AND lower(serial_no) = lower($2))`, l.item.ID, sn).Scan(&used); err != nil {
				return err
			}
			if !used {
				l.Serials = append(l.Serials, sn)
			}
		}
	}
	return nil
}

const maxSerials = 2000

// checkLines kiểm từng dòng và điền item, nơi lấy. Gặp dòng sai đầu tiên thì dừng.
func checkLines(ctx context.Context, tx pgx.Tx, v *docInput, siteKind string, m modes) error {
	if len(v.Lines) == 0 {
		return platform.BadRequest("Phiếu chưa có dòng hàng nào")
	}
	if len(v.Lines) > 2000 {
		return platform.BadRequest("Một phiếu tối đa 2.000 dòng")
	}
	var ids, lotIDs, unitIDs []int64
	for _, l := range v.Lines {
		ids = append(ids, l.Item)
		if l.Lot != nil {
			lotIDs = append(lotIDs, *l.Lot)
		}
		if l.Unit != nil {
			unitIDs = append(unitIDs, *l.Unit)
		}
	}
	type lotRow struct {
		item, unit, site int64
		no               string
		exp, war         *string
		cost             *float64
	}
	lots := map[int64]lotRow{}
	rows, err := tx.Query(ctx, `SELECT l.id, l.item_id, l.unit_id, u.site_id, COALESCE(l.lot_no,''), l.expiry_date::text, l.warranty_date::text, l.unit_cost::float8 FROM wh_lot l JOIN wh_unit u ON u.id = l.unit_id WHERE l.id = ANY($1)`, lotIDs)
	if err != nil {
		return err
	}
	if _, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (int, error) {
		var id int64
		var x lotRow
		err := r.Scan(&id, &x.item, &x.unit, &x.site, &x.no, &x.exp, &x.war, &x.cost)
		lots[id] = x
		return 0, err
	}); err != nil {
		return err
	}
	for _, x := range lots {
		ids = append(ids, x.item)
	}
	items, err := loadItems(ctx, tx, ids)
	if err != nil {
		return err
	}
	dest := v.Site
	if v.To != nil {
		dest = *v.To
	}
	units, err := loadUnits(ctx, tx, []int64{dest})
	if err != nil {
		return err
	}
	usedLot, usedSerial, placedAny := map[int64]bool{}, map[string]bool{}, false
	for i, l := range v.Lines {
		n := i + 1
		for _, x := range []struct {
			v *string
			n int
			l string
		}{{&l.LotNo, 100, "Số lô"}, {&l.Note, 500, "Ghi chú"}} {
			if err := clean(x.v, x.n, fmt.Sprintf("Dòng %d: %s", n, x.l)); err != nil {
				return err
			}
		}
		if v.Kind != "IN" {
			if l.Lot == nil {
				return platform.BadRequest("Dòng %d chưa chọn hàng", n)
			}
			x, ok := lots[*l.Lot]
			if !ok {
				return platform.BadRequest("Dòng %d: hàng không còn trong kho", n)
			}
			if x.site != v.Site {
				return platform.BadRequest("Dòng %d: hàng không nằm ở kho của phiếu", n)
			}
			l.Item, l.LotNo, l.Expiry, l.Warranty, l.Cost = x.item, x.no, x.exp, x.war, x.cost
			l.from = &x.unit
		}
		it := items[l.Item]
		if it == nil {
			return platform.BadRequest("Dòng %d chưa chọn mặt hàng", n)
		}
		l.item = it
		ser := make([]string, 0, len(l.Serials))
		for _, sn := range l.Serials {
			if sn = strings.TrimSpace(sn); sn == "" {
				continue
			}
			if len([]rune(sn)) > 100 {
				return platform.BadRequest("Dòng %d: số serial tối đa 100 ký tự", n)
			}
			k := fmt.Sprintf("%d|%s", it.ID, strings.ToLower(sn))
			if usedSerial[k] {
				return platform.BadRequest("Dòng %d: serial %s bị nhập hai lần", n, sn)
			}
			usedSerial[k] = true
			ser = append(ser, sn)
		}
		l.Serials = ser
		if !it.serial() {
			l.Serials = []string{}
		} else if len(ser) > 0 && (v.Kind != "IN" || !internal(it, m)) {
			l.Qty = float64(len(ser))
		}
		if l.Qty = round4(l.Qty); !(l.Qty > 0) || l.Qty > 1e11 {
			return platform.BadRequest("Dòng %d (%s): số lượng phải lớn hơn 0", n, it.Code)
		}
		if it.serial() && (l.Qty != float64(int64(l.Qty)) || l.Qty > maxSerials) {
			return platform.BadRequest("Dòng %d (%s): hàng theo serial phải là số nguyên, tối đa %d mỗi dòng", n, it.Code, maxSerials)
		}
		if v.Kind == "IN" {
			if !it.Active {
				return platform.BadRequest("Dòng %d: %s đã ngừng dùng", n, it.Code)
			}
			if it.Kind != siteKind {
				return platform.BadRequest("Dòng %d: %s không thuộc loại hàng của kho này", n, it.Code)
			}
			if !it.lot() {
				l.LotNo = ""
			}
			if !internal(it, m) {
				if it.lot() && l.LotNo == "" {
					return platform.BadRequest("Dòng %d (%s): nhập số lô", n, it.Code)
				}
				if it.serial() && len(ser) == 0 {
					return platform.BadRequest("Dòng %d (%s): nhập số serial", n, it.Code)
				}
			} else if float64(len(ser)) > l.Qty {
				return platform.BadRequest("Dòng %d (%s): có %d serial, nhiều hơn số lượng", n, it.Code, len(ser))
			}
			for _, x := range []struct {
				v *string
				l string
			}{{l.Expiry, "Hạn dùng"}, {l.Warranty, "Hạn bảo hành"}} {
				if _, err := day(x.v, fmt.Sprintf("Dòng %d: %s", n, x.l)); err != nil {
					return err
				}
			}
			if l.Cost != nil && (*l.Cost < 0 || *l.Cost > 1e14) {
				return platform.BadRequest("Dòng %d: đơn giá không hợp lệ", n)
			}
			if l.Unit == nil {
				return platform.BadRequest("Dòng %d (%s): chọn vị trí cất hàng", n, it.Code)
			}
		} else {
			if it.serial() && len(ser) == 0 {
				return platform.BadRequest("Dòng %d (%s): chọn serial", n, it.Code)
			}
			if usedLot[*l.Lot] && !it.serial() {
				return platform.BadRequest("Dòng %d (%s): lô này đã có ở dòng khác", n, it.Code)
			}
			usedLot[*l.Lot] = true
			if len(ser) > 0 {
				var have int
				if err := tx.QueryRow(ctx, `SELECT count(*) FROM wh_serial WHERE lot_id = $1 AND serial_no = ANY($2)`, *l.Lot, ser).Scan(&have); err != nil {
					return err
				}
				if have != len(ser) {
					return platform.BadRequest("Dòng %d (%s): có serial không thuộc lô đã chọn", n, it.Code)
				}
			}
			if v.Kind == "OUT" {
				l.Unit, l.Slot = nil, nil
			}
		}
		if l.Unit == nil {
			continue
		}
		placedAny = true
		u := units.units[*l.Unit]
		if u == nil {
			return platform.BadRequest("Dòng %d (%s): vị trí cất không thuộc kho nhận", n, it.Code)
		}
		if u.kids > 0 || u.Kind == "ROOT" || u.Kind == "RACK" {
			return platform.BadRequest("Dòng %d (%s): %s còn vị trí bên trong, chọn đúng ô cất hàng", n, it.Code, u.Code)
		}
		if val(l.Slot) < 0 || val(l.Slot) > u.Slots {
			return platform.BadRequest("Dòng %d (%s): %s không có chỗ số %d", n, it.Code, u.Code, val(l.Slot))
		}
		if v.Kind == "MOVE" && l.from != nil && *l.from == u.ID {
			return platform.BadRequest("Dòng %d (%s): nơi đến trùng nơi đang để", n, it.Code)
		}
	}
	if v.Kind == "MOVE" && !placedAny {
		return platform.BadRequest("Chọn nơi đến cho ít nhất một dòng")
	}
	return nil
}

// checkRoom: tồn hiện tại + hàng của phiếu so với sức chứa, tải, kích thước, chỗ đỡ. Không cộng phiếu đang mở khác (R31), trừ việc làm chỗ đỡ (R48).
func checkRoom(ctx context.Context, tx pgx.Tx, kind string, site int64, to *int64, except int64, lines []*lineInput, m modes) ([]string, error) {
	if kind == "OUT" {
		return nil, nil
	}
	dest := site
	if to != nil {
		dest = *to
	}
	now, err := loadSpace(ctx, tx, []int64{dest}, false, 0)
	if err != nil {
		return nil, err
	}
	held, err := loadSpace(ctx, tx, []int64{dest}, true, except)
	if err != nil {
		return nil, err
	}
	var ps []placed
	unmeasured := map[int64]bool{}
	for _, l := range lines {
		if l.Unit == nil {
			continue
		}
		if kind == "MOVE" && dest == site && l.from != nil {
			now.take(*l.from, l.item, l.Qty, 0)
		}
		ps = append(ps, placed{*l.Unit, val(l.Slot), stockT{Item: l.item, Qty: l.Qty, LotNo: l.LotNo, Slot: val(l.Slot)}})
		if l.item.perSlot() == 0 && l.item.Volume == 0 {
			unmeasured[l.item.ID] = true
		}
	}
	var bad, warn []string
	for _, p := range now.check(ps, held) {
		if m.blocks(p) {
			bad = append(bad, p.Msg)
		} else if !m.quiet(p) {
			warn = append(warn, p.Msg)
		}
	}
	if len(bad) > 0 {
		return nil, platform.BadRequest("%s", join(bad))
	}
	if len(unmeasured) > 0 && m.Volume != "OFF" {
		warn = append(warn, fmt.Sprintf("%d mặt hàng chưa khai quy cách hoặc m³ nên chưa tính vào sức chứa", len(unmeasured)))
	}
	return warn, nil
}

func join(v []string) string {
	if len(v) > 5 {
		v = append(v[:5:5], fmt.Sprintf("và %d lỗi khác", len(v)-5))
	}
	return strings.Join(v, "; ")
}

// lotsFor: các lô của mặt hàng ở một kho để xét thứ tự xuất.
func lotsFor(ctx context.Context, q platform.Querier, site int64, items []int64) (map[int64][]*lotT, error) {
	rows, err := q.Query(ctx, `SELECT l.item_id, l.id, (l.total-l.booked)::float8, l.received_at, l.expiry_date::timestamp, COALESCE(u.level_no, 2147483647), u.code, COALESCE(l.lot_no,''),
			ARRAY(SELECT serial_no FROM wh_serial s WHERE s.lot_id = l.id AND s.status = 'IN' ORDER BY s.id)
		FROM wh_lot l JOIN wh_unit u ON u.id = l.unit_id WHERE u.site_id = $1 AND l.item_id = ANY($2) AND l.total > l.booked ORDER BY l.id`, site, items)
	if err != nil {
		return nil, err
	}
	out := map[int64][]*lotT{}
	_, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (int, error) {
		var item int64
		l := &lotT{}
		err := r.Scan(&item, &l.ID, &l.Available, &l.Received, &l.Expiry, &l.Level, &l.Place, &l.LotNo, &l.Serials)
		out[item] = append(out[item], l)
		return 0, err
	})
	return out, err
}

func checkOrder(ctx context.Context, tx pgx.Tx, site int64, lines []*lineInput) (out []string, err error) {
	var ids []int64
	items, taken := map[int64]*itemT{}, map[int64]float64{}
	for _, l := range lines {
		if items[l.item.ID] == nil {
			items[l.item.ID] = l.item
			ids = append(ids, l.item.ID)
		}
		taken[*l.Lot] += l.Qty
	}
	lots, err := lotsFor(ctx, tx, site, ids)
	if err != nil {
		return nil, err
	}
	for _, id := range ids {
		out = append(out, orderProblems(items[id].Code, lots[id], items[id].Policy, taken, utcToday())...)
	}
	return
}

func readLines(ctx context.Context, tx pgx.Tx, doc int64) ([]*lineInput, []int64, error) {
	rows, err := tx.Query(ctx, `SELECT l.id, l.item_id, l.qty::float8, l.unit_id, l.slot_no, l.lot_id, l.from_unit_id, COALESCE(l.lot_no,''), l.expiry_date::text, l.warranty_date::text, l.unit_cost::float8, l.serials, `+itemCols+`
		FROM wh_doc_line l JOIN wh_item i ON i.id = l.item_id WHERE doc_id = $1 ORDER BY seq`, doc)
	if err != nil {
		return nil, nil, err
	}
	var ids []int64
	out, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (*lineInput, error) {
		l, id := &lineInput{item: &itemT{}}, int64(0)
		err := r.Scan(append([]any{&id, &l.Item, &l.Qty, &l.Unit, &l.Slot, &l.Lot, &l.from, &l.LotNo, &l.Expiry, &l.Warranty, &l.Cost, &l.Serials}, l.item.dest()...)...)
		ids = append(ids, id)
		return l, err
	})
	return out, ids, err
}

// stepDocs chuyển trạng thái một hoặc nhiều phiếu cùng loại. Phiếu không ở đúng trạng thái trước đó thì bỏ qua; một phiếu lỗi thì không phiếu nào đổi (R19).
func (s *Service) stepDocs(w http.ResponseWriter, r *http.Request) error {
	var v struct {
		IDs     []int64 `json:"ids"`
		Kind    string  `json:"kind"`
		Step    string  `json:"step"`
		Confirm bool    `json:"confirm"`
	}
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	scr := codeOf[v.Kind]
	from := map[string][]string{"submit": {"DRAFT"}, "approve": {"PENDING"}, "finish": {"READY"}, "back": {"PENDING", "READY"}}[v.Step]
	if scr == "" || from == nil || len(v.IDs) == 0 {
		return platform.BadRequest("Chưa chọn phiếu")
	}
	if v.Kind == "MOVE" && v.Step == "back" {
		return platform.BadRequest("Phiếu chuyển kho đã gửi duyệt thì không trả về được")
	}
	p, err := need(r, scr, rbac.View)
	if err != nil {
		return err
	}
	if !p.Can(scr, rbac.Edit) && !(v.Step == "submit" && p.Can(scr, rbac.Add)) {
		return platform.Forbidden("Không có quyền sửa phiếu")
	}
	if v.Step != "submit" && !p.Can(scr, rbac.Approve) {
		return platform.Forbidden("Không có quyền duyệt phiếu")
	}
	ctx := r.Context()
	var codes []string
	if err := notSale(ctx, s.DB, v.IDs); err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lock(ctx, tx); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT id, code, status, site_id, to_site_id FROM wh_doc WHERE id = ANY($1) AND kind = $2 AND status = ANY($3) ORDER BY id FOR UPDATE`, v.IDs, v.Kind, from)
		if err != nil {
			return err
		}
		docs, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (*docT, error) {
			d := &docT{Kind: v.Kind, user: p.UserID}
			return d, r.Scan(&d.ID, &d.Code, &d.Status, &d.Site, &d.To)
		})
		if err != nil {
			return err
		}
		if len(docs) == 0 {
			return platform.Conflict("Không phiếu nào đang ở đúng trạng thái để chuyển")
		}
		m := readModes(ctx, tx)
		for _, d := range docs {
			if d.lines, d.lineIDs, err = readLines(ctx, tx, d.ID); err != nil {
				return err
			}
			if err := step(ctx, tx, d, v.Step, v.Confirm, m); err != nil {
				if e, ok := err.(*platform.AppError); ok && len(docs) > 1 {
					e.Message = d.Code + ": " + e.Message
				}
				return err
			}
			codes = append(codes, d.Code)
		}
		return nil
	})
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, scr, strings.ToUpper(v.Step), "wh_doc", fmt.Sprint(v.IDs), codes)
	platform.OK(w, map[string]any{"count": len(codes), "codes": codes})
	return nil
}

type docT struct {
	ID, Site           int64
	To                 *int64
	Kind, Code, Status string
	user               int64
	lines              []*lineInput
	lineIDs            []int64
}

func step(ctx context.Context, tx pgx.Tx, d *docT, name string, confirm bool, m modes) error {
	set := func(st, extra string) error {
		_, err := tx.Exec(ctx, `UPDATE wh_doc SET status = $2`+extra+` WHERE id = $1`, d.ID, st)
		return err
	}
	order := func(ask bool) error {
		if d.Kind != "OUT" || m.Order == "OFF" {
			return nil
		}
		ps, err := checkOrder(ctx, tx, d.Site, d.lines)
		if err != nil || len(ps) == 0 {
			return err
		}
		if m.Order == "BLOCK" {
			return platform.BadRequest("%s", join(ps))
		}
		if ask && !confirm {
			return askOrder(ps)
		}
		return nil
	}
	room := func() error {
		if d.Kind == "MOVE" { // từ lúc lưu, vị trí đích có thể đã bị chia nhỏ
			for _, l := range d.lines {
				var kids bool
				if l.Unit != nil {
					if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wh_unit WHERE parent_id = $1)`, *l.Unit).Scan(&kids); err != nil {
						return err
					}
				}
				if kids {
					return platform.Conflict("Nơi đến của %s đã được chia nhỏ, chọn lại ô cất hàng", l.item.Code)
				}
			}
		}
		_, err := checkRoom(ctx, tx, d.Kind, d.Site, d.To, d.ID, d.lines, m)
		return err
	}
	switch name {
	case "submit":
		if d.Kind == "IN" {
			if err := room(); err != nil {
				return err
			}
		}
		if err := order(false); err != nil {
			return err
		}
		return set("PENDING", "")
	case "approve":
		if d.Kind == "MOVE" {
			if err := room(); err != nil {
				return err
			}
		}
		if err := order(true); err != nil {
			return err
		}
		if d.Kind != "IN" {
			if err := book(ctx, tx, d, 1); err != nil {
				return err
			}
		}
		return set("READY", fmt.Sprintf(`, ready_at = now(), ready_by = %d`, d.user))
	case "back":
		if d.Status == "PENDING" {
			return set("DRAFT", "")
		}
		if d.Kind == "OUT" {
			if err := book(ctx, tx, d, -1); err != nil {
				return err
			}
		}
		return set("PENDING", `, ready_at = NULL, ready_by = NULL`)
	}
	var err error
	switch d.Kind {
	case "IN":
		err = postIn(ctx, tx, d, m)
	case "OUT":
		err = postOut(ctx, tx, d)
	case "MOVE":
		if err = room(); err == nil {
			err = postMove(ctx, tx, d)
		}
	}
	if err != nil {
		return err
	}
	return set("DONE", fmt.Sprintf(`, posted_at = now(), posted_by = %d`, d.user))
}

func (s *Service) deleteDoc(w http.ResponseWriter, r *http.Request) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var kind, code, st string
	if err := s.DB.QueryRow(ctx, `SELECT kind FROM wh_doc WHERE id = $1`, id).Scan(&kind); err != nil {
		return err
	}
	p, err := need(r, codeOf[kind], rbac.Delete)
	if err != nil {
		return err
	}
	if err := notSale(ctx, s.DB, []int64{id}); err != nil {
		return err
	}
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT code, status FROM wh_doc WHERE id = $1 FOR UPDATE`, id).Scan(&code, &st); err != nil {
			return err
		}
		if st != "DRAFT" {
			return platform.Conflict("Chỉ xóa được phiếu nháp")
		}
		_, err := tx.Exec(ctx, `DELETE FROM wh_doc WHERE id = $1`, id)
		return err
	}); err != nil {
		return err
	}
	s.audit(r, s.DB, p, codeOf[kind], "DELETE", "wh_doc", id, code)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

const docCols = `SELECT d.id, d.kind, d.code, d.site_id, t.code AS site_code, t.name AS site, d.to_site_id, o.code AS to_site_code, o.name AS to_site, d.doc_date, d.ref_type, d.ref_no, d.partner, d.person_id, e.full_name AS person, d.note, d.status,
	d.created_at, (SELECT COALESCE(e.full_name, y.username) FROM sys_user y LEFT JOIN hr_employee e ON e.id = y.employee_id WHERE y.id = d.created_by) AS created_by, d.ready_at, (SELECT COALESCE(e.full_name, y.username) FROM sys_user y LEFT JOIN hr_employee e ON e.id = y.employee_id WHERE y.id = d.ready_by) AS ready_by, d.posted_at, (SELECT COALESCE(e.full_name, y.username) FROM sys_user y LEFT JOIN hr_employee e ON e.id = y.employee_id WHERE y.id = d.posted_by) AS posted_by`
const docFrom = ` FROM wh_doc d JOIN wh_site t ON t.id = d.site_id LEFT JOIN wh_site o ON o.id = d.to_site_id LEFT JOIN hr_employee e ON e.id = d.person_id`

func (s *Service) docs(w http.ResponseWriter, r *http.Request) error {
	q := r.URL.Query()
	kind := q.Get("kind")
	if codeOf[kind] == "" {
		return platform.BadRequest("Loại phiếu không hợp lệ")
	}
	if _, err := need(r, codeOf[kind], rbac.View); err != nil {
		return err
	}
	return s.reply(w, r, docCols+`, x.lines, x.items, x.stay`+docFrom+`
		LEFT JOIN LATERAL (SELECT count(*) AS lines, count(*) FILTER (WHERE l.unit_id IS NULL) AS stay, left(string_agg(DISTINCT i.code, ', '), 200) AS items FROM wh_doc_line l JOIN wh_item i ON i.id = l.item_id WHERE l.doc_id = d.id) x ON true
		WHERE d.kind = $1 AND ($2::bigint = 0 OR d.site_id = $2 OR d.to_site_id = $2) AND ($3 = '' OR d.status = $3) AND ($4 = '' OR d.doc_date >= NULLIF($4,'')::date) AND ($5 = '' OR d.doc_date <= NULLIF($5,'')::date)
		ORDER BY d.doc_date DESC, d.id DESC LIMIT 1000`, kind, platform.QInt(r, "site_id", 0), q.Get("status"), q.Get("from"), q.Get("to"))
}

func (s *Service) doc(w http.ResponseWriter, r *http.Request) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var kind string
	if err := s.DB.QueryRow(ctx, `SELECT kind FROM wh_doc WHERE id = $1`, id).Scan(&kind); err != nil {
		return err
	}
	if _, err := need(r, codeOf[kind], rbac.View); err != nil {
		return err
	}
	head, err := one(ctx, s.DB, docCols+docFrom+` WHERE d.id = $1`, id)
	if err != nil {
		return err
	}
	lines, err := list(ctx, s.DB, `SELECT l.id, l.item_id, i.code, i.name, i.unit, i.tracking, l.qty, l.unit_id, u.code AS unit_code, l.slot_no, l.lot_id, COALESCE(l.lot_no,'') AS lot_no, l.expiry_date, l.warranty_date, l.unit_cost, l.serials, COALESCE(l.note,'') AS note,
			f.id AS from_unit_id, f.code AS from_code, b.total - b.booked + CASE WHEN d.status = 'READY' THEN l.qty ELSE 0 END AS available
		FROM wh_doc_line l JOIN wh_doc d ON d.id = l.doc_id JOIN wh_item i ON i.id = l.item_id LEFT JOIN wh_unit u ON u.id = l.unit_id LEFT JOIN wh_lot b ON b.id = l.lot_id
			LEFT JOIN wh_unit f ON f.id = CASE WHEN d.status = 'DONE' THEN l.from_unit_id ELSE b.unit_id END
		WHERE l.doc_id = $1 ORDER BY l.seq`, id)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"doc": head, "lines": lines})
	return nil
}
