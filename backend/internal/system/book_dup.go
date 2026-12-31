package system

import (
	"context"
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
)

// Dò chứng từ trong sổ giống chứng từ đã có trên web: web kịp lưu rồi mới treo, người bán tưởng mất nên ghi lại vào Excel;
// hoặc web vừa chạy lại đã có người nhập tay. Nghi trùng thì giữ lại, người nạp xác nhận mới ghi.

// dupWindow: giờ trong sổ và giờ trên web lệch trong khoảng này thì coi là cùng một lần bán.
const dupWindow = 30 * time.Minute

// webDoc: một chứng từ trên web, Key gồm những gì phải giống hệt.
type webDoc struct {
	Key, Ref, Client string
	At               time.Time
	End              *time.Time
	Cus              int64
	Total            float64
	Open             bool
}

// Hóa đơn nạp từ sổ khác không có giờ bán thật nên so bằng nội dung dòng (moved), không so ở đây.
// Bỏ chứng từ do chính sổ này lập ($2 book, $3 desk; $4 là mã gửi, phòng khi máy chủ tắt trước lúc ghi dấu).
const sqlWebDocs = `
WITH mine AS (SELECT sheet, ref FROM sys_book_row WHERE book = $2 AND desk = $3), a AS (
	SELECT 'SALE|' || s.sale_date || '|' || s.shop_id || '|' || (SELECT string_agg(x.k || 'x' || trim_scale(round(x.q, 4)), ',' ORDER BY x.k) FROM (SELECT sku_id AS k, sum(qty * factor) AS q FROM sl_sale_line WHERE sale_id = s.id GROUP BY 1) x) AS key,
		'SALE' AS sheet, s.code AS ref, COALESCE(s.client_key, '') AS client, s.created_at AS at, s.done_at AS fin, COALESCE(s.customer_id, 0) AS cus, s.total::float8 AS total, s.status = 'TICKET' AS open
	FROM sl_sale s WHERE s.kind = 'POS' AND COALESCE(s.client_key, '') NOT LIKE 'so-%' AND s.status IN ('TICKET','DONE') AND s.sale_date = ANY($1::date[])
	UNION ALL
	SELECT 'STOCK|' || d.doc_date || '|' || d.kind || '|' || d.site_id || '|' || (SELECT string_agg(x.k || 'x' || trim_scale(round(x.q, 4)), ',' ORDER BY x.k) FROM (SELECT item_id AS k, sum(qty) AS q FROM wh_doc_line WHERE doc_id = d.id GROUP BY 1) x),
		'STOCK', d.code, COALESCE(d.client_key, ''), d.created_at, d.posted_at, 0, 0, d.status <> 'DONE'
	FROM wh_doc d WHERE d.sale_id IS NULL AND d.kind IN ('IN','OUT') AND d.doc_date = ANY($1::date[])
	UNION ALL
	SELECT 'ATT|' || a.work_date || '|' || a.employee_id, 'ATT', 'công ngày ' || to_char(a.work_date, 'DD/MM'), '', a.created_at, NULL, 0, 0, false FROM att_record a WHERE a.work_date = ANY($1::date[])
	UNION ALL
	SELECT 'TRIP|' || t.trip_date || '|' || t.direction || '|' || regexp_replace(upper(COALESCE(t.vehicle_plate, '')), '[^0-9A-Z]', '', 'g') || '|' || t.unit || '|' || trim_scale(round(t.quantity, 4)),
		'TRIP', t.trip_no, '', t.created_at, NULL, 0, 0, false FROM ld_trip t WHERE t.deleted_at IS NULL AND t.trip_date = ANY($1::date[])
	UNION ALL
	SELECT 'CASH|' || r.received_on || '|' || r.customer_id || '|' || trim_scale(round(r.amount, 4)), 'CASH', r.receipt_no, COALESCE(r.client_key, ''), r.created_at, NULL, 0, 0, false
	FROM sl_receipt r WHERE r.cancelled_at IS NULL AND r.received_on = ANY($1::date[])
) SELECT key, ref, client, at, fin, cus, total, open FROM a
WHERE key IS NOT NULL AND NOT (client <> '' AND client = ANY($4::text[])) AND (sheet = 'ATT' OR NOT EXISTS (SELECT 1 FROM mine m WHERE m.sheet = a.sheet AND m.ref = a.ref)) ORDER BY at`

func q4(n float64) string { return strconv.FormatFloat(math.Round(n*1e4)/1e4, 'f', -1, 64) }

func plate(s string) string {
	return strings.Map(func(r rune) rune {
		if r >= '0' && r <= '9' || r >= 'A' && r <= 'Z' {
			return r
		}
		return -1
	}, strings.ToUpper(s))
}

// docKey: cùng dạng với cột key của sqlWebDocs.
func docKey(rows []*bookRow) string {
	r := rows[0]
	switch r.Sheet {
	case "SALE", "STOCK":
		sum, ids, parts := map[int64]float64{}, []int64{}, []string{}
		for _, x := range rows {
			if _, ok := sum[x.Item]; !ok {
				ids = append(ids, x.Item)
			}
			sum[x.Item] += x.Qty
		}
		slices.Sort(ids)
		for _, id := range ids {
			parts = append(parts, fmt.Sprintf("%dx%s", id, q4(sum[id])))
		}
		if r.Sheet == "SALE" {
			return fmt.Sprintf("SALE|%s|%d|%s", r.Date, r.Shop, strings.Join(parts, ","))
		}
		return fmt.Sprintf("STOCK|%s|%s|%d|%s", r.Date, r.Kind, r.Site, strings.Join(parts, ","))
	case "ATT":
		return fmt.Sprintf("ATT|%s|%d", r.Date, r.Item)
	case "TRIP":
		return fmt.Sprintf("TRIP|%s|%s|%s|%s|%s", r.Date, r.Kind, plate(r.Plate), r.Unit, q4(r.Qty))
	}
	return fmt.Sprintf("CASH|%s|%d|%s", r.Date, r.Cus, q4(r.Qty))
}

func saleTotal(rows []*bookRow) (total float64) {
	for _, x := range rows {
		if x.Price != nil {
			total += lineMoney(x)
		}
		total -= math.Round(x.Off)
	}
	return
}

// saleAt: giờ bán ghi trong sổ, không ghi thì ok = false.
func saleAt(rows []*bookRow) (t time.Time, ok bool) {
	for _, r := range rows {
		if r.Sheet == "SALE" && r.In != "" {
			t, err := time.ParseInLocation("2006-01-02 15:04", r.Date+" "+r.In, platform.VN)
			return t, err == nil
		}
	}
	return
}

// pair ghép chứng từ trong sổ với chứng từ trên web, mỗi chứng từ web chỉ ghép một lần. Trả chỉ số, -1 là không trùng.
func pair(rows []*bookRow, docs []webDoc, used map[int]bool) int {
	at, timed := saleAt(rows)
	best, gap := -1, time.Duration(math.MaxInt64)
	for i, d := range docs {
		if used[i] {
			continue
		}
		away := time.Duration(0)
		if rows[0].Sheet == "SALE" {
			if c := rows[0].Cus; c > 0 && d.Cus > 0 && c != d.Cus {
				continue
			}
			if timed {
				away = at.Sub(d.At).Abs()
				if d.End != nil {
					away = min(away, at.Sub(*d.End).Abs())
				}
				if away > dupWindow {
					continue
				}
			} else if math.Abs(d.Total-saleTotal(rows)) >= 1 { // không có giờ thì phải đúng cả số tiền
				continue
			}
		}
		if away < gap {
			best, gap = i, away
		}
	}
	return best
}

func (s *Service) markDup(ctx context.Context, book, desk string, rows []bookRow) error {
	groups, order, days, keys := map[string][]*bookRow{}, []string{}, []string{}, []string{}
	for i := range rows {
		r := &rows[i]
		if r.State != "READY" {
			continue
		}
		if groups[r.Group] == nil {
			order, keys = append(order, r.Group), append(keys, rowKey(book, desk, r))
		}
		groups[r.Group] = append(groups[r.Group], r)
		if !slices.Contains(days, r.Date) {
			days = append(days, r.Date)
		}
	}
	if len(order) == 0 {
		return nil
	}
	q, err := s.DB.Query(ctx, sqlWebDocs, days, book, desk, keys)
	if err != nil {
		return err
	}
	all, err := pgx.CollectRows(q, pgx.RowToStructByPos[webDoc])
	if err != nil {
		return err
	}
	docs := map[string][]webDoc{}
	for _, d := range all {
		docs[d.Key] = append(docs[d.Key], d)
	}
	// Có giờ thì ghép trước, để hóa đơn không ghi giờ không chiếm mất chứng từ khớp giờ
	slices.SortStableFunc(order, func(a, b string) int {
		_, x := saleAt(groups[a])
		_, y := saleAt(groups[b])
		switch {
		case x == y:
			return 0
		case x:
			return -1
		}
		return 1
	})
	// Cùng nội dung đã nạp từ sổ khác (chép dòng sang sổ mới)
	hashes := []string{}
	for _, g := range order {
		hashes = append(hashes, groups[g][0].Sheet+groups[g][0].Hash)
	}
	q, err = s.DB.Query(ctx, `SELECT sheet || hash, row_no, ref FROM sys_book_row WHERE sheet || hash = ANY($1) AND book <> $2`, hashes, book)
	if err != nil {
		return err
	}
	moved := map[string]string{}
	var h, ref string
	var no int
	if _, err = pgx.ForEachRow(q, []any{&h, &no, &ref}, func() error { moved[h], moved[fmt.Sprint(h, "@", no)] = ref, ref; return nil }); err != nil {
		return err
	}
	used, first := map[string]map[int]bool{}, map[string][]*bookRow{}
	twin := func(rs []*bookRow) (string, bool) { // khóa để so hai chứng từ trong cùng một sổ
		k := docKey(rs)
		at, timed := saleAt(rs)
		if rs[0].Sheet == "SALE" {
			k += at.Format("|15:04")
		}
		return k, rs[0].Sheet != "SALE" || timed
	}
	// Dòng đã nạp ở lần trước cũng tính, không thì nạp lại lần hai dòng ghi đúp sẽ lọt
	past := map[string][]*bookRow{}
	for i := range rows {
		if r := &rows[i]; r.State == "OLD" || r.State == "DONE" {
			past[r.Group] = append(past[r.Group], r)
		}
	}
	for _, rs := range past {
		if k, _ := twin(rs); first[k] == nil || first[k][0].Row > rs[0].Row {
			first[k] = rs
		}
	}
	for _, g := range order {
		rs := groups[g]
		r, k := rs[0], docKey(rs)
		if used[k] == nil {
			used[k] = map[int]bool{}
		}
		msg, ref := "", ""
		if i := pair(rs, docs[k], used[k]); i >= 0 {
			d := docs[k][i]
			used[k][i] = r.Sheet != "ATT"
			ref = d.Ref
			at := d.At
			if d.End != nil {
				at = *d.End
			}
			msg = fmt.Sprintf("Giống %s đã có trên web lúc %s", d.Ref, at.In(platform.VN).Format("15:04 02/01"))
			if d.Open {
				msg += map[bool]string{true: ", đơn này chưa thu tiền", false: ", phiếu này chưa hoàn tất"}[r.Sheet == "SALE"]
			}
			if r.Sheet == "ATT" {
				msg = "Web đã có công ngày này của người này. Cần đổi thì sửa ở 1101."
			}
		} else {
			// Ghi hai lần ngay trong sổ. Bán hàng không ghi giờ thì không kết luận được: một ngày bán nhiều ly giống nhau.
			kk, sure := twin(rs)
			_, timed := saleAt(rs)
			x := moved[r.Sheet+r.Hash]
			if r.Sheet == "SALE" && !timed && r.No == "" { // không giờ, không số thì phải đúng cả số dòng mới coi là chép sổ
				x = moved[fmt.Sprint(r.Sheet+r.Hash, "@", r.Row)]
			}
			if x != "" {
				msg, ref = "Dòng y hệt đã nạp từ sổ khác thành "+x, x
			} else if o := first[kk]; o == nil {
				first[kk] = rs
			} else if sure && (r.No == "" || o[0].No == "" || r.No == o[0].No) {
				msg = fmt.Sprintf("Giống dòng %d ở cùng trang", o[0].Row)
			}
		}
		if msg == "" || r.Force {
			continue
		}
		for _, x := range rs {
			x.State, x.Msg, x.Ref, x.Hard = "DUP", msg, ref, r.Sheet == "ATT"
		}
	}
	return nil
}
