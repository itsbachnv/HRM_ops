package wms

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/xuri/excelize/v2"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Tồn kho, sổ biến động, tra mã quét, đề xuất chỗ cất / lô xuất và nhập từ Excel.

const lotCols = `SELECT l.id AS lot_id, l.item_id, i.code, i.name, i.unit, i.kind, i.tracking, i.policy, COALESCE(l.lot_no,'') AS lot_no, l.unit_id, u.code AS unit_code, l.slot_no, u.site_id, t.code AS site_code, t.name AS site,
	l.total, l.booked, l.total-l.booked AS available, l.expiry_date, l.warranty_date, l.received_at, l.unit_cost,
	ARRAY(SELECT serial_no FROM wh_serial s WHERE s.lot_id = l.id AND s.status = 'IN' ORDER BY s.id) AS serials
	FROM wh_lot l JOIN wh_item i ON i.id = l.item_id JOIN wh_unit u ON u.id = l.unit_id JOIN wh_site t ON t.id = u.site_id`

func (s *Service) stock(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1711", rbac.View)
	if err != nil {
		return err
	}
	xlsx := r.URL.Query().Get("format") == "xlsx"
	if xlsx {
		if err := p.Require("1711", rbac.Export); err != nil {
			return err
		}
	}
	sql := `SELECT i.id, i.code, i.name, i.unit, i.kind, i.category, i.tracking, i.min_stock, i.max_stock, COALESCE(x.total,0) AS total, COALESCE(x.booked,0) AS booked, COALESCE(x.total-x.booked,0) AS available, COALESCE(x.value,0) AS value,
			COALESCE(x.lots,0) AS lots, COALESCE(x.places,'') AS places, x.expiry_date
		FROM wh_item i LEFT JOIN (SELECT l.item_id, sum(l.total) total, sum(l.booked) booked, sum(l.total*COALESCE(l.unit_cost,0)) AS value, count(*) lots, left(string_agg(DISTINCT u.code, ', '),120) AS places, min(l.expiry_date) AS expiry_date
			FROM wh_lot l JOIN wh_unit u ON u.id = l.unit_id WHERE l.total > 0 AND ($1::bigint = 0 OR u.site_id = $1) GROUP BY 1) x ON x.item_id = i.id
		WHERE (x.total > 0 OR i.is_active AND $1::bigint = 0 AND i.min_stock > 0) ORDER BY i.code`
	site := platform.QInt(r, "site_id", 0)
	if !xlsx {
		return s.reply(w, r, sql, site)
	}
	rows, err := s.DB.Query(r.Context(), `SELECT code, name, unit, COALESCE(category,''), total::float8, booked::float8, available::float8, value::float8, COALESCE(min_stock,0)::float8, places, COALESCE(to_char(expiry_date,'DD/MM/YYYY'),'') FROM (`+sql+`) z`, site)
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) ([]any, error) { return r.Values() })
	if err != nil {
		return err
	}
	return meta.WriteXLSX(w, "Tồn kho "+platform.Today().Format("2006-01-02")+".xlsx", "Tồn kho",
		[]string{"Mã hàng", "Tên hàng", "ĐVT", "Nhóm", "Tổng tồn", "Đang giữ", "Dùng được", "Giá trị", "Tồn tối thiểu", "Vị trí", "Hạn gần nhất"}, out, []float64{16, 34, 8, 16, 12, 12, 12, 16, 12, 30, 14})
}

func (s *Service) lots(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r); err != nil {
		return err
	}
	q := r.URL.Query()
	return s.reply(w, r, lotCols+` WHERE l.total > 0 AND ($1::bigint = 0 OR u.site_id = $1) AND ($2::bigint = 0 OR l.item_id = $2)
		AND ($3::bigint = 0 OR l.unit_id IN (WITH RECURSIVE t AS (SELECT id FROM wh_unit WHERE id = $3 UNION ALL SELECT c.id FROM wh_unit c JOIN t ON c.parent_id = t.id) SELECT id FROM t))
		AND ($4 = '' OR strpos(f_unaccent(i.code||' '||i.name||' '||COALESCE(l.lot_no,'')||' '||u.code), f_unaccent($4)) > 0 OR EXISTS (SELECT 1 FROM wh_serial s WHERE s.lot_id = l.id AND strpos(lower(s.serial_no), lower($4)) > 0))
		AND ($5 = '' OR $5 = 'expired' AND l.expiry_date < current_date OR $5 = 'soon' AND l.expiry_date BETWEEN current_date AND current_date + 30)
		AND ($6 = '' OR l.total > l.booked)
		ORDER BY i.code, CASE i.policy WHEN 'LIFO' THEN -extract(epoch FROM l.received_at) WHEN 'FEFO' THEN extract(epoch FROM COALESCE(l.expiry_date,'infinity'::date)) ELSE extract(epoch FROM l.received_at) END, l.id LIMIT 3000`,
		platform.QInt(r, "site_id", 0), platform.QInt(r, "item_id", 0), platform.QInt(r, "unit_id", 0), strings.TrimSpace(q.Get("kw")), q.Get("expiry"), q.Get("free"))
}

func (s *Service) moves(w http.ResponseWriter, r *http.Request) error {
	if _, err := need(r, "1711", rbac.View); err != nil {
		return err
	}
	return s.reply(w, r, `SELECT m.id, m.at, m.kind, m.qty, u.code AS unit_code, t.name AS site, i.code, i.name, i.unit, COALESCE(l.lot_no,'') AS lot_no, d.id AS doc_id, m.count_id, COALESCE(d.code, c.code) AS doc_code, d.partner, (SELECT COALESCE(e.full_name, y.username) FROM sys_user y LEFT JOIN hr_employee e ON e.id = y.employee_id WHERE y.id = m.user_id) AS "user",
			sum(m.qty) OVER (PARTITION BY m.item_id ORDER BY m.id) AS balance
		FROM wh_move m JOIN wh_unit u ON u.id = m.unit_id JOIN wh_site t ON t.id = m.site_id JOIN wh_item i ON i.id = m.item_id JOIN wh_lot l ON l.id = m.lot_id LEFT JOIN wh_doc d ON d.id = m.doc_id LEFT JOIN wh_count c ON c.id = m.count_id
		WHERE ($1::bigint = 0 OR m.item_id = $1) AND ($2::bigint = 0 OR m.site_id = $2) ORDER BY m.id DESC LIMIT 500`, platform.QInt(r, "item_id", 0), platform.QInt(r, "site_id", 0))
}

// ===== Đề xuất chỗ cất =====

func (s *Service) planPutaway(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r, "1712", "1714"); err != nil {
		return err
	}
	var v struct {
		Site  int64 `json:"site_id"`
		Doc   int64 `json:"doc_id"`
		Root  int64 `json:"root_id"` // 0 = cả kho
		Slot  int   `json:"slot_no"` // đúng một chỗ của ô root
		Racks bool  `json:"racks_only"`
		Place []int `json:"place"` // các dòng cần xếp; dòng khác có vị trí thì tính là đã chiếm chỗ
		Lines []struct {
			Item   int64   `json:"item_id"`
			Qty    float64 `json:"qty"`
			LotNo  string  `json:"lot_no"`
			Expiry *string `json:"expiry_date"`
			Unit   *int64  `json:"unit_id"`
			Slot   *int    `json:"slot_no"`
			From   *int64  `json:"from_unit_id"`
		} `json:"lines"`
	}
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	if len(v.Lines) > 2000 {
		return platform.BadRequest("Một phiếu tối đa 2.000 dòng")
	}
	ctx := r.Context()
	sp, err := loadSpace(ctx, s.DB, []int64{v.Site}, true, v.Doc)
	if err != nil {
		return err
	}
	m := readModes(ctx, s.DB)
	var ids []int64
	for _, l := range v.Lines {
		ids = append(ids, l.Item)
	}
	items, err := loadItems(ctx, s.DB, ids)
	if err != nil {
		return err
	}
	want := map[int]bool{}
	for _, i := range v.Place {
		want[i] = true
	}
	if v.Root == 0 {
		for _, u := range sp.units {
			if u.Kind == "ROOT" {
				v.Root = u.ID
			}
		}
	}
	root := sp.units[v.Root]
	if root == nil {
		return platform.BadRequest("Vị trí không thuộc kho này")
	}
	xs := make([]stockT, len(v.Lines))
	for i, l := range v.Lines {
		if items[l.Item] == nil {
			continue
		}
		exp, _ := day(l.Expiry, "")
		xs[i] = stockT{Item: items[l.Item], Qty: l.Qty, LotNo: l.LotNo, Expiry: exp, Received: time.Now(), Slot: val(l.Slot)}
		if l.Unit != nil && !want[i] {
			sp.add(*l.Unit, xs[i])
		}
	}
	type spot struct {
		Line int    `json:"line"`
		Unit int64  `json:"unit_id"`
		Code string `json:"unit_code"`
		Slot int    `json:"slot_no"`
	}
	out, left, warn, seen := []spot{}, []int{}, []string{}, map[string]bool{}
	say := func(msg string) {
		if !seen[msg] {
			seen[msg] = true
			warn = append(warn, msg)
		}
	}
	exact := root.kids == 0 && root.Kind != "ROOT" && root.Kind != "RACK"
	cells := sp.leaves(v.Root, v.Racks)
	if exact && root.Kind == "CELL" { // hết ô này thì sang các ô sau trong cùng kệ
		cells = nil
		all := sp.leaves(root.Parent, true)
		for i, u := range all {
			if u.ID == root.ID {
				if cells = all[i:]; sp.units[root.Parent].RackKind == "FLOOR" {
					cells = all
				}
			}
		}
	}
	for _, i := range v.Place {
		if i < 0 || i >= len(xs) || xs[i].Item == nil {
			continue
		}
		x, from := xs[i], int64(0)
		if v.Lines[i].From != nil {
			from = *v.Lines[i].From
		}
		var u *unitT
		slot := 0
		if exact {
			if root.ID == from {
				left = append(left, i)
				say(fmt.Sprintf("%s đang nằm sẵn ở %s", x.Item.Code, root.Code))
				continue
			}
			if slot = v.Slot; slot == 0 && root.Slots > 0 {
				slot = sp.pickSlot(root, x)
			}
			bad, stop := sp.try(root, x, slot), false
			for _, p := range bad {
				stop = stop || m.blocks(p)
			}
			next := v.Slot == 0 && root.Kind == "CELL" && (len(v.Place) > 1 || sp.below(root) != nil)
			if u = root; len(bad) > 0 && next {
				if u, slot = sp.putaway(cells, x, m, from); u == nil && !stop {
					u, slot = root, sp.pickSlot(root, x)
				}
			} else if stop {
				u = nil
			}
			if u == nil {
				for _, p := range bad {
					say(p.Msg)
				}
			}
		} else {
			u, slot = sp.putaway(cells, x, m, from)
		}
		if u == nil {
			left = append(left, i)
			continue
		}
		for _, p := range sp.try(u, x, slot) {
			if !m.quiet(p) {
				say(p.Msg)
			}
		}
		x.Slot = slot
		sp.add(u.ID, x)
		out = append(out, spot{i, u.ID, u.Code, slot})
	}
	if len(cells) == 0 && !exact {
		say(map[bool]string{true: "Kho chưa có ô kệ nào đang dùng", false: "Trong vị trí này chưa có chỗ cất hàng nào đang dùng"}[v.Racks])
	} else if len(left) > 0 && !exact {
		say(fmt.Sprintf("%d dòng không có ô nào đủ sức chứa", len(left)))
	}
	platform.OK(w, map[string]any{"placed": out, "left": left, "warnings": warn})
	return nil
}

// planAllot chia lô theo FIFO / LIFO / FEFO, bỏ hàng hết hạn và hàng đang giữ (R15).
func (s *Service) planAllot(w http.ResponseWriter, r *http.Request) error {
	if _, err := need(r, "1713", rbac.View); err != nil {
		return err
	}
	var v struct {
		Site  int64 `json:"site_id"`
		Lines []struct {
			Item int64   `json:"item_id"`
			Qty  float64 `json:"qty"`
		} `json:"lines"`
	}
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	ctx := r.Context()
	need_, ids := map[int64]float64{}, []int64{}
	for _, l := range v.Lines {
		if l.Qty > 0 {
			if need_[l.Item] == 0 {
				ids = append(ids, l.Item)
			}
			need_[l.Item] += l.Qty
		}
	}
	if len(ids) == 0 {
		return platform.BadRequest("Thêm mặt hàng và số lượng cần xuất trước")
	}
	items, err := loadItems(ctx, s.DB, ids)
	if err != nil {
		return err
	}
	lots, err := lotsFor(ctx, s.DB, v.Site, ids)
	if err != nil {
		return err
	}
	type take struct {
		Qty     float64  `json:"qty"`
		Serials []string `json:"serials"`
	}
	takes, order, missing := map[int64]take{}, []int64{}, []string{}
	for _, id := range ids {
		it := items[id]
		if it == nil {
			continue
		}
		if it.serial() {
			need_[id] = math.Ceil(need_[id] - eps)
		}
		picks, left := allot(lots[id], it.Policy, need_[id], utcToday())
		for _, p := range picks {
			t := take{p.Qty, []string{}}
			if it.serial() {
				if n := int(p.Qty); n <= len(p.Lot.Serials) {
					t.Serials = p.Lot.Serials[:n]
				}
			}
			takes[p.Lot.ID] = t
			order = append(order, p.Lot.ID)
		}
		if left > eps {
			missing = append(missing, fmt.Sprintf("%s thiếu %s", it.Code, strconv.FormatFloat(left, 'f', -1, 64)))
		}
	}
	b, err := list(ctx, s.DB, lotCols+` WHERE l.id = ANY($1) ORDER BY array_position($1, l.id)`, order)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"lots": b, "takes": takes, "missing": missing})
	return nil
}

// ===== Tra mã quét =====

type scanned struct {
	Unit, Site        int64
	GTIN, Lot, Serial string
	Item              string // mã hàng trên tem lô, serial
	Qty               float64
	Plain             string
}

var (
	reUnit  = regexp.MustCompile(`(?i)(?:[?&]u=|HRMWH:U:)(\d+)`)
	reSite  = regexp.MustCompile(`(?i)(?:[?&]s=|HRMWH:S:)(\d+)`)
	reLabel = regexp.MustCompile(`^[^:;]{1,40}:\s*(.+?);\s*[^:;]{1,40}:\s*(.+?);\s*[^:;]{1,40}:\s*([\d.,]+)\s*$`)
	reGTIN  = regexp.MustCompile(`^(\d{8}|\d{12,14})$`)
)

// parseScan nhận: tem vị trí (đường dẫn có u=<id>), tem lô / serial "Mã hàng: X; Lô/Serial: Y; Số lượng: Z" (đọc theo thứ tự, không theo tên),
// GS1 (01 GTIN, 10 lô, 21 serial, có hoặc không có ngoặc), còn lại là mã viết thường.
func parseScan(raw string) (x scanned) {
	text := strings.TrimSpace(raw)
	x.Plain = text
	if m := reUnit.FindStringSubmatch(text); m != nil {
		x.Unit, _ = strconv.ParseInt(m[1], 10, 64)
		return
	}
	if m := reSite.FindStringSubmatch(text); m != nil {
		x.Site, _ = strconv.ParseInt(m[1], 10, 64)
		return
	}
	if m := reLabel.FindStringSubmatch(text); m != nil {
		if q, err := strconv.ParseFloat(strings.ReplaceAll(m[3], ",", "."), 64); err == nil && q > 0 {
			x.Item, x.Lot, x.Qty = m[1], m[2], q
			return
		}
	}
	if reGTIN.MatchString(text) {
		x.GTIN = strings.Repeat("0", 14-len(text)) + text
		return
	}
	t := text
	if strings.HasPrefix(t, "]") && len(t) >= 3 {
		t = t[3:]
	}
	t = strings.TrimPrefix(strings.NewReplacer("(", "\x1d", ")", "").Replace(t), "\x1d")
	var g scanned
	for i := 0; i+2 <= len(t); {
		ai := t[i : i+2]
		i += 2
		if ai == "01" {
			if i+14 > len(t) || !reGTIN.MatchString(t[i:i+14]) {
				return
			}
			g.GTIN = t[i : i+14]
			i += 14
		} else if ai == "10" || ai == "21" {
			end := i
			for end < len(t) && t[end] != 0x1d && end-i < 20 {
				end++
			}
			if ai == "10" {
				g.Lot = t[i:end]
			} else {
				g.Serial = t[i:end]
			}
			i = end
		} else {
			break
		}
		if i < len(t) && t[i] == 0x1d {
			i++
		}
	}
	if g.GTIN != "" {
		x.GTIN, x.Lot, x.Serial = g.GTIN, g.Lot, g.Serial
	}
	return
}

const itemJSON = `SELECT i.id AS item_id, i.code, i.name, i.unit, i.kind, i.tracking, i.is_active FROM wh_item i WHERE `

// scan: ?for=IN tìm mặt hàng để nhập; ?for=OUT|MOVE tìm lô còn dùng được ở kho của phiếu, xếp theo thứ tự xuất (Goods Issues R25–R27); trống: tìm vị trí, hàng hoặc phiếu.
func (s *Service) scan(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r); err != nil {
		return err
	}
	ctx := r.Context()
	x := parseScan(r.URL.Query().Get("code"))
	site, mode := platform.QInt(r, "site_id", 0), r.URL.Query().Get("for")
	if x.Plain == "" {
		return platform.BadRequest("Chưa có mã")
	}
	unknown := platform.NotFound("Không nhận ra mã “%s”", x.Plain)
	query := func(sql string, args ...any) ([]map[string]any, error) {
		b, err := list(ctx, s.DB, sql, args...)
		if err != nil {
			return nil, err
		}
		var out []map[string]any
		return out, json.Unmarshal(b, &out)
	}
	send := func(kind string, data any) error {
		platform.OK(w, map[string]any{"kind": kind, "data": data, "lot_no": x.Lot, "serial": x.Serial, "qty": x.Qty})
		return nil
	}
	unitSQL := `SELECT u.id, u.code, u.name, u.kind, u.site_id, t.name AS site FROM wh_unit u JOIN wh_site t ON t.id = u.site_id WHERE `
	placeOf := func(rows []map[string]any) error {
		if len(rows) == 0 {
			return unknown
		}
		if len(rows) > 1 {
			return platform.Conflict("Mã “%s” là của nhiều vị trí, hãy quét tem QR", x.Plain)
		}
		if mode == "" {
			return send("unit", rows[0])
		}
		if mode == "IN" || int64(rows[0]["site_id"].(float64)) != site || rows[0]["kind"] == "ROOT" {
			return unknown
		}
		lots, err := query(lotCols+` WHERE l.total > l.booked AND l.unit_id IN (WITH RECURSIVE t AS (SELECT id FROM wh_unit WHERE id = $1 UNION ALL SELECT c.id FROM wh_unit c JOIN t ON c.parent_id = t.id) SELECT id FROM t) ORDER BY u.code, l.slot_no, l.id`, int64(rows[0]["id"].(float64)))
		if err != nil {
			return err
		}
		if len(lots) == 0 {
			return platform.NotFound("%s không còn hàng dùng được", rows[0]["code"])
		}
		return send("place", lots)
	}
	if x.Site > 0 {
		if mode != "" {
			return unknown
		}
		rows, err := query(unitSQL+`u.site_id = $1 AND u.kind = 'ROOT'`, x.Site)
		if err != nil {
			return err
		}
		return placeOf(rows)
	}
	if x.Unit > 0 {
		rows, err := query(unitSQL+`u.id = $1`, x.Unit)
		if err != nil {
			return err
		}
		return placeOf(rows)
	}
	// Mã hàng được so trước, rồi mới hiểu là GTIN
	items, err := query(itemJSON+`lower(i.code) = lower($1)`, nz(x.Item, x.Plain))
	if err != nil {
		return err
	}
	if len(items) == 0 && x.GTIN != "" {
		if items, err = query(itemJSON+`length(i.barcode) <= 14 AND lpad(i.barcode, 14, '0') = $1 ORDER BY i.is_active DESC, (i.kind = (SELECT kind FROM wh_site WHERE id = $2)) DESC NULLS LAST, i.id`, x.GTIN, site); err != nil {
			return err
		}
	} else if len(items) == 0 && x.Item == "" {
		if items, err = query(itemJSON+`i.barcode = $1`, x.Plain); err != nil {
			return err
		}
	}
	if mode == "IN" {
		if len(items) == 0 {
			return platform.NotFound("Không mặt hàng nào có mã “%s”", nz(x.Item, x.Plain))
		}
		it := items[0]
		if it["tracking"] == "SERIAL" && x.Item != "" {
			x.Serial, x.Lot = x.Lot, ""
		} else if it["tracking"] == "LOT_SERIAL" && x.Item != "" {
			var known bool
			if err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wh_serial WHERE item_id = $1 AND lower(serial_no) = lower($2)) OR EXISTS (SELECT 1 FROM wh_doc_line WHERE item_id = $1 AND $2 = ANY(serials))`, int64(it["item_id"].(float64)), x.Lot).Scan(&known); err != nil {
				return err
			}
			if known {
				x.Serial, x.Lot = x.Lot, ""
			}
		}
		return send("item", it)
	}
	const order = ` ORDER BY CASE i.policy WHEN 'LIFO' THEN -extract(epoch FROM l.received_at) WHEN 'FEFO' THEN extract(epoch FROM COALESCE(l.expiry_date,'infinity'::date)) ELSE extract(epoch FROM l.received_at) END, l.id`
	free, live := lotCols+` WHERE ($1::bigint = 0 OR u.site_id = $1) AND l.total > l.booked AND `, `s.status = 'IN'`
	if mode == "" { // tra cứu: hàng đang giữ cho phiếu khác cũng phải thấy
		free, live = lotCols+` WHERE ($1::bigint = 0 OR u.site_id = $1) AND l.total > 0 AND `, `s.status IN ('IN','BOOKED')`
	}
	if len(items) > 0 {
		id := int64(items[0]["item_id"].(float64))
		if no := nz(x.Serial, x.Lot); no != "" { // tem lô / serial hoặc GS1 có số lô
			lots, err := query(free+`l.item_id = $2 AND (lower(COALESCE(l.lot_no,'')) = lower($3) OR EXISTS (SELECT 1 FROM wh_serial s WHERE s.lot_id = l.id AND `+live+` AND lower(s.serial_no) = lower($3)))`+order, site, id, no)
			if err != nil {
				return err
			}
			if len(lots) == 0 {
				return platform.NotFound("%s lô / serial %s không còn hàng dùng được ở kho này", items[0]["code"], no)
			}
			x.Serial = serialIn(lots, no)
			return send("lots", lots)
		}
		if mode == "" {
			return send("item", items[0])
		}
		lots, err := query(free+`l.item_id = $2 AND (l.expiry_date IS NULL OR l.expiry_date >= current_date)`+order, site, id)
		if err != nil {
			return err
		}
		if len(lots) == 0 {
			return platform.NotFound("%s không còn hàng dùng được ở kho này", items[0]["code"])
		}
		return send("lots", lots)
	}
	if x.Item != "" {
		return platform.NotFound("Không mặt hàng nào có mã “%s”", x.Item)
	}
	lots, err := query(free+`(lower(l.lot_no) = lower($2) OR EXISTS (SELECT 1 FROM wh_serial s WHERE s.lot_id = l.id AND `+live+` AND lower(s.serial_no) = lower($2)))`+order, site, x.Plain)
	if err != nil {
		return err
	}
	if len(lots) > 0 {
		for _, l := range lots {
			if l["item_id"] != lots[0]["item_id"] {
				return platform.Conflict("Số “%s” có ở nhiều mặt hàng, hãy quét tem QR của lô", x.Plain)
			}
		}
		x.Serial = serialIn(lots, x.Plain)
		return send("lots", lots)
	}
	if mode == "" {
		docs, err := query(`SELECT id, code, kind, status FROM wh_doc WHERE lower(code) = lower($1) UNION ALL SELECT id, code, 'COUNT', status FROM wh_count WHERE lower(code) = lower($1)`, x.Plain)
		if err != nil {
			return err
		}
		if len(docs) == 1 {
			return send("doc", docs[0])
		}
	}
	rows, err := query(unitSQL+`lower(u.code) = lower($1) AND u.is_active AND ($2::bigint = 0 OR u.site_id = $2)`, x.Plain, site)
	if err != nil {
		return err
	}
	return placeOf(rows)
}

// serialIn: mã đã quét có phải một serial của các lô tìm được không (trả đúng cách viết trong kho).
func serialIn(lots []map[string]any, no string) string {
	for _, l := range lots {
		for _, s := range l["serials"].([]any) {
			if t, _ := s.(string); strings.EqualFold(t, no) {
				return t
			}
		}
	}
	return ""
}

// ===== Nhập từ Excel =====

type col struct {
	Key, Label string
	Width      float64
}

// readSheet đọc trang đầu của tệp Excel, nhận cột theo tên tiếng Việt ở dòng 1.
func readSheet(r *http.Request, cols []col) ([]map[string]string, error) {
	if err := r.ParseMultipartForm(20 << 20); err != nil {
		return nil, platform.BadRequest("Không đọc được file tải lên")
	}
	f, _, err := r.FormFile("file")
	if err != nil {
		return nil, platform.BadRequest("Thiếu file")
	}
	defer f.Close()
	x, err := excelize.OpenReader(f)
	if err != nil {
		return nil, platform.BadRequest("File không phải Excel hợp lệ")
	}
	defer x.Close()
	rows, err := x.GetRows(x.GetSheetName(0), excelize.Options{RawCellValue: true})
	if err != nil || len(rows) < 2 {
		return nil, platform.BadRequest("File không có dữ liệu")
	}
	if len(rows) > 5001 {
		return nil, platform.BadRequest("Mỗi lần nhập tối đa 5.000 dòng")
	}
	norm := func(s string) string {
		return strings.ToLower(strings.TrimSpace(strings.TrimRight(strings.TrimSpace(s), "*")))
	}
	at := map[int]string{}
	for i, h := range rows[0] {
		for _, c := range cols {
			if norm(h) == norm(c.Label) {
				at[i] = c.Key
			}
		}
	}
	for _, c := range cols {
		if strings.HasSuffix(c.Label, "*") {
			ok := false
			for _, k := range at {
				ok = ok || k == c.Key
			}
			if !ok {
				return nil, platform.BadRequest("Thiếu cột “%s”. Hãy dùng file mẫu.", strings.TrimSuffix(c.Label, "*"))
			}
		}
	}
	var out []map[string]string
	for n, row := range rows[1:] {
		m, any_ := map[string]string{"#": strconv.Itoa(n + 2)}, false
		for _, k := range at { // cột có trong file mà để trống khác với cột không có trong file
			m[k] = ""
		}
		for i, v := range row {
			if k := at[i]; k != "" {
				m[k] = strings.TrimSpace(v)
				any_ = any_ || m[k] != ""
			}
		}
		if any_ {
			out = append(out, m)
		}
	}
	if len(out) == 0 {
		return nil, platform.BadRequest("File không có dữ liệu")
	}
	return out, nil
}

func number(v string) (*float64, error) {
	if v == "" {
		return nil, nil
	}
	v = strings.ReplaceAll(v, " ", "")
	if i, j := strings.LastIndex(v, ","), strings.LastIndex(v, "."); i > j { // 1.234,5
		v = strings.Replace(strings.ReplaceAll(v, ".", ""), ",", ".", 1)
	} else if i >= 0 { // 1,234.5
		v = strings.ReplaceAll(v, ",", "")
	}
	f, err := strconv.ParseFloat(v, 64)
	if err != nil || math.IsNaN(f) || math.IsInf(f, 0) {
		return nil, fmt.Errorf("“%s” không phải số", v)
	}
	return &f, nil
}

func excelDate(v string) (*string, error) {
	if v == "" {
		return nil, nil
	}
	if n, err := strconv.ParseFloat(v, 64); err == nil && n > 20000 && n < 90000 {
		if t, err := excelize.ExcelDateToTime(n, false); err == nil {
			s := t.Format("2006-01-02")
			return &s, nil
		}
	}
	for _, f := range []string{"2006-01-02", "2/1/2006", "2-1-2006"} {
		if t, err := time.Parse(f, v); err == nil {
			s := t.Format("2006-01-02")
			return &s, nil
		}
	}
	return nil, fmt.Errorf("“%s” không phải ngày (dd/mm/yyyy)", v)
}

func template(w http.ResponseWriter, name string, cols []col, sample ...[]any) error {
	h, wd := []string{}, []float64{}
	for _, c := range cols {
		h, wd = append(h, c.Label), append(wd, c.Width)
	}
	return meta.WriteXLSX(w, name, "Mẫu", h, sample, wd)
}

type rowErr struct {
	Row     int    `json:"row"`
	Message string `json:"message"`
}

func fails(errs []rowErr, m map[string]string, err error) []rowErr {
	n, _ := strconv.Atoi(m["#"])
	msg := err.Error()
	if e, ok := err.(*platform.AppError); ok {
		msg = e.Message
	}
	return append(errs, rowErr{n, msg})
}

var itemColumns = []col{{"code", "Mã hàng*", 16}, {"name", "Tên hàng*", 34}, {"kind", "Loại hàng", 16}, {"category", "Nhóm hàng", 18}, {"unit", "Đơn vị", 10}, {"barcode", "Mã vạch", 18}, {"tracking", "Theo dõi", 16}, {"policy", "Cách xuất", 12},
	{"min", "Tồn tối thiểu", 14}, {"max", "Tồn tối đa", 14}, {"per_carton", "Số đơn vị một thùng", 18}, {"per_pallet", "Số thùng một chỗ", 18}, {"volume", "m³ một đơn vị", 14}, {"weight", "kg một đơn vị", 14}, {"length", "Dài (m)", 10}, {"width", "Rộng (m)", 10}, {"height", "Cao (m)", 10}, {"note", "Ghi chú", 30}}

func (s *Service) itemTemplate(w http.ResponseWriter, r *http.Request) error {
	if _, err := need(r, "1718", rbac.View); err != nil {
		return err
	}
	return template(w, "Mẫu mặt hàng kho.xlsx", itemColumns, []any{"VT0001", "Thép tấm 2mm", "Vật tư", "Thép", "tấm", "", "Lô", "FIFO", 10, 500, "", 40, 0.006, 47, 1.2, 2.4, 0.002, ""})
}

var kindWord = map[string]string{"": "RAW", "vật tư": "RAW", "nguyên vật liệu": "RAW", "bán thành phẩm": "WIP", "thành phẩm": "FG", "phụ tùng": "SPARE", "raw": "RAW", "wip": "WIP", "fg": "FG", "spare": "SPARE"}
var trackWord = map[string]string{"": "NONE", "không": "NONE", "không theo dõi": "NONE", "lô": "LOT", "serial": "SERIAL", "lô và serial": "LOT_SERIAL", "lô + serial": "LOT_SERIAL", "none": "NONE", "lot": "LOT", "lot_serial": "LOT_SERIAL"}

func (s *Service) importItems(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1718", rbac.Add)
	if err != nil {
		return err
	}
	if err := p.Require("1718", rbac.Edit); err != nil {
		return err
	}
	rows, err := readSheet(r, itemColumns)
	if err != nil {
		return err
	}
	ctx := r.Context()
	var errs []rowErr
	added, updated := 0, 0
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		for _, m := range rows {
			var id int64
			v := &itemInput{}
			e := tx.QueryRow(ctx, `SELECT id, kind, COALESCE(category,''), unit, COALESCE(barcode,''), tracking, policy, min_stock::float8, max_stock::float8, volume::float8, weight::float8, per_carton::float8, per_pallet::float8,
				length::float8, width::float8, height::float8, per_lot::float8, COALESCE(code_source,''), COALESCE(note,''), is_active FROM wh_item WHERE lower(code) = lower($1)`, m["code"]).
				Scan(&id, &v.Kind, &v.Category, &v.Unit, &v.Barcode, &v.Tracking, &v.Policy, &v.MinStock, &v.MaxStock, &v.Volume, &v.Weight, &v.PerCarton, &v.PerPallet, &v.Length, &v.Width, &v.Height, &v.PerLot, &v.Source, &v.Note, &v.Active)
			if e != nil && e != pgx.ErrNoRows {
				return e
			}
			err := itemRow(m, v)
			if err == nil {
				if _, _, err = putItem(ctx, tx, id, v, p.UserID); err == nil {
					if id > 0 {
						updated++
					} else {
						added++
					}
				} else if _, ok := err.(*platform.AppError); !ok {
					return err
				}
			}
			if err != nil {
				errs = fails(errs, m, err)
			}
		}
		if len(errs) > 0 {
			return errRollback
		}
		return nil
	})
	if err != nil && err != errRollback {
		return err
	}
	if len(errs) > 0 {
		platform.OK(w, map[string]any{"added": 0, "updated": 0, "errors": errs})
		return nil
	}
	s.audit(r, s.DB, p, "1718", "IMPORT", "wh_item", "", map[string]int{"added": added, "updated": updated})
	platform.OK(w, map[string]any{"added": added, "updated": updated, "errors": []rowErr{}})
	return nil
}

var errRollback = fmt.Errorf("rollback")

// itemRow đổ các cột có trong file lên v; cột không có thì giữ giá trị đang lưu.
func itemRow(m map[string]string, v *itemInput) error {
	if v.Code = m["code"]; v.Code == "" {
		return fmt.Errorf("thiếu mã hàng")
	}
	for k, d := range map[string]*string{"name": &v.Name, "category": &v.Category, "unit": &v.Unit, "barcode": &v.Barcode, "note": &v.Note} {
		if t, ok := m[k]; ok {
			*d = t
		}
	}
	if t, ok := m["policy"]; ok {
		v.Policy = strings.ToUpper(t)
	}
	if t, has := m["kind"]; has {
		var ok bool
		if v.Kind, ok = kindWord[strings.ToLower(t)]; !ok {
			return fmt.Errorf("loại hàng “%s” không đúng: Vật tư, Bán thành phẩm, Thành phẩm, Phụ tùng", t)
		}
	}
	if t, has := m["tracking"]; has {
		var ok bool
		if v.Tracking, ok = trackWord[strings.ToLower(t)]; !ok {
			return fmt.Errorf("cách theo dõi “%s” không đúng: Không, Lô, Serial, Lô và serial", t)
		}
	}
	for k, d := range map[string]**float64{"min": &v.MinStock, "max": &v.MaxStock, "per_carton": &v.PerCarton, "per_pallet": &v.PerPallet, "volume": &v.Volume, "weight": &v.Weight, "length": &v.Length, "width": &v.Width, "height": &v.Height} {
		t, ok := m[k]
		if !ok {
			continue
		}
		n, err := number(t)
		if err != nil {
			return err
		}
		*d = n
	}
	return v.check()
}

var stockColumns = []col{{"site", "Mã kho*", 12}, {"unit", "Mã vị trí", 16}, {"code", "Mã hàng*", 16}, {"qty", "Số lượng*", 12}, {"lot", "Số lô", 18}, {"expiry", "Hạn dùng", 14}, {"cost", "Đơn giá", 14}, {"serials", "Serial (cách nhau dấu phẩy)", 40}, {"note", "Ghi chú", 30}}

func (s *Service) stockTemplate(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r, "1711", "1712"); err != nil {
		return err
	}
	return template(w, "Mẫu tồn đầu kỳ.xlsx", stockColumns, []any{"KHO01", "A01-01-1", "VT0001", 100, "L-0815", "31/12/2027", 15000, "", ""})
}

// importStock: tồn đầu kỳ thành phiếu nhập nháp, mỗi kho một phiếu; tồn chỉ tăng khi phiếu được duyệt và hoàn tất. Có dòng sai thì không tạo phiếu nào.
func (s *Service) importStock(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1712", rbac.Add)
	if err != nil {
		return err
	}
	rows, err := readSheet(r, stockColumns)
	if err != nil {
		return err
	}
	ctx := r.Context()
	var errs []rowErr
	var made []saved
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		docs, order, lineRow := map[int64]*docInput{}, []int64{}, map[int64][]map[string]string{}
		for _, m := range rows {
			site, l, err := stockRow(ctx, tx, m)
			if err != nil {
				errs = fails(errs, m, err)
				continue
			}
			if docs[site] == nil {
				docs[site] = &docInput{Kind: "IN", Site: site, Date: platform.Today().Format("2006-01-02"), RefType: "OPENING", Note: "Nhập từ Excel"}
				order = append(order, site)
			}
			docs[site].Lines = append(docs[site].Lines, l)
			lineRow[site] = append(lineRow[site], m)
		}
		if len(errs) > 0 {
			return errRollback
		}
		for _, id := range order {
			d, err := putDoc(ctx, tx, p.UserID, 0, docs[id])
			if e, ok := err.(*platform.AppError); ok {
				row := map[string]string{"#": "0"}
				var n int
				if k, _ := fmt.Sscanf(e.Message, "Dòng %d", &n); k == 1 && n <= len(lineRow[id]) { // số dòng của phiếu → số dòng trong file
					row = lineRow[id][n-1]
					e.Message = strings.TrimLeft(strings.TrimPrefix(e.Message, fmt.Sprintf("Dòng %d", n)), ": ")
				}
				errs = fails(errs, row, e)
				return errRollback
			} else if err != nil {
				return err
			}
			made = append(made, d)
		}
		return nil
	})
	if err != nil && err != errRollback {
		return err
	}
	if len(errs) > 0 {
		platform.OK(w, map[string]any{"docs": []saved{}, "errors": errs})
		return nil
	}
	s.audit(r, s.DB, p, "1712", "IMPORT", "wh_doc", "", made)
	platform.OK(w, map[string]any{"docs": made, "errors": []rowErr{}})
	return nil
}

func stockRow(ctx context.Context, tx pgx.Tx, m map[string]string) (int64, *lineInput, error) {
	l := &lineInput{LotNo: m["lot"], Note: m["note"]}
	var site int64
	if tx.QueryRow(ctx, `SELECT id FROM wh_site WHERE lower(code) = lower($1)`, m["site"]).Scan(&site) != nil {
		return 0, nil, fmt.Errorf("không có kho “%s”", m["site"])
	}
	var ids []int64
	if err := tx.QueryRow(ctx, `SELECT COALESCE(array_agg(id),'{}') FROM wh_unit WHERE site_id = $1 AND is_active AND (kind <> 'ROOT' AND lower(code) = lower($2)
		OR kind = 'ROOT' AND ($2 = '' OR lower(code) = lower($2)) AND NOT EXISTS (SELECT 1 FROM wh_unit c WHERE c.site_id = $1 AND c.parent_id IS NOT NULL))`, site, m["unit"]).Scan(&ids); err != nil {
		return 0, nil, err
	}
	if len(ids) != 1 {
		if m["unit"] == "" {
			return 0, nil, fmt.Errorf("kho %s đã chia khu, kệ nên phải ghi mã vị trí", m["site"])
		}
		return 0, nil, fmt.Errorf(map[bool]string{true: "kho %s không có vị trí “%s”", false: "kho %s có nhiều vị trí cùng mã “%s”"}[len(ids) == 0], m["site"], m["unit"])
	}
	l.Unit = &ids[0]
	if tx.QueryRow(ctx, `SELECT id FROM wh_item WHERE lower(code) = lower($1)`, m["code"]).Scan(&l.Item) != nil {
		return 0, nil, fmt.Errorf("không có mặt hàng “%s”", m["code"])
	}
	n, err := number(m["qty"])
	if err != nil {
		return 0, nil, err
	}
	if n != nil {
		l.Qty = *n
	}
	if l.Cost, err = number(m["cost"]); err != nil {
		return 0, nil, err
	}
	if l.Expiry, err = excelDate(m["expiry"]); err != nil {
		return 0, nil, err
	}
	for _, x := range strings.FieldsFunc(m["serials"], func(r rune) bool { return r == ',' || r == ';' || r == '\n' }) {
		l.Serials = append(l.Serials, strings.TrimSpace(x))
	}
	return site, l, nil
}
