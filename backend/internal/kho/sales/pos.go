package sales

import (
	"context"
	"math"
	"net/http"
	"strconv"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/kho/wms"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// ===== 2004 Bán tại quầy: đơn đang mở, bàn, ca =====

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	if p.Can("2010", rbac.Approve) {
		var n int
		if s.DB.QueryRow(ctx, `SELECT count(*) FROM sl_sale WHERE kind = 'ORDER' AND status = 'WAIT'`).Scan(&n) == nil && n > 0 {
			out["2010"] = n
		}
	}
	if p.Can("2007", rbac.View) {
		var n int
		if s.DB.QueryRow(ctx, `SELECT count(*) FROM sl_sale_line l JOIN sl_sale s ON s.id = l.sale_id WHERE l.sent_at IS NOT NULL AND l.made_at IS NULL AND s.status IN ('TICKET','DONE')`).Scan(&n) == nil && n > 0 {
			out["2007"] = n
		}
	}
}

func (s *Service) posState(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2004", rbac.View); err != nil {
		return err
	}
	shop := platform.QInt(r, "shop_id", 0)
	tickets, err := wms.List(ctx, s.DB, `SELECT s.id, s.code, s.rev, s.table_id, COALESCE(s.label,'') AS label, s.customer_id, c.name AS customer, s.promo_id, s.discount, s.points_used, s.vat_percent, COALESCE(s.note,'') AS note, s.total, s.created_at, u.username AS created_by,
		(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',l.id,'sku_id',l.sku_id,'name',l.name,'unit',l.unit,'qty',l.qty,'price',l.price,'options',l.options,'manual',l.manual,'serials',l.serials,'note',COALESCE(l.note,''),'sent',l.sent_at IS NOT NULL,'made',l.made_at IS NOT NULL) ORDER BY l.seq),'[]') FROM sl_sale_line l WHERE l.sale_id = s.id) AS lines
		FROM sl_sale s JOIN sys_user u ON u.id = s.created_by LEFT JOIN crm_customer c ON c.id = s.customer_id WHERE s.kind = 'POS' AND s.status = 'TICKET' AND s.shop_id = $1 ORDER BY s.created_at`, shop)
	if err != nil {
		return err
	}
	shift, err := wms.List(ctx, s.DB, `SELECT h.id, h.opened_at, h.open_cash, COALESCE(sum(x.amount) FILTER (WHERE x.method = 'CASH'),0) AS cash, COALESCE(sum(x.amount) FILTER (WHERE x.method = 'BANK'),0) AS bank, count(DISTINCT x.sale_id) AS bills
		FROM sl_shift h LEFT JOIN sl_pay x ON x.shift_id = h.id WHERE h.shop_id = $1 AND h.user_id = $2 AND h.closed_at IS NULL GROUP BY h.id`, shop, p.UserID)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"tickets": tickets, "shift": shift})
	return nil
}

func sameOptions(a []option, b []option) bool {
	if len(a) != len(b) {
		return false
	}
	m := map[string]int{}
	for i := range a {
		m[a[i].Group+"|"+a[i].Name]++
		m[b[i].Group+"|"+b[i].Name]--
	}
	for _, n := range m {
		if n != 0 {
			return false
		}
	}
	return true
}

// cutSent: món đã gửi pha chế thì chỉ người có quyền Duyệt, kèm lý do, mới bớt hoặc bỏ được.
func cutSent(p *rbac.Principal, old *saleT, in *saleIn) error {
	at := map[int64]*lineIn{}
	for _, l := range in.Lines {
		if l.ID > 0 {
			at[l.ID] = l
		}
	}
	cut := ""
	for _, o := range old.Lines {
		if !o.Sent {
			continue
		}
		l := at[o.ID]
		if l == nil || l.Qty < o.Qty-q9 {
			cut = o.Name
		}
		if l != nil && (l.Sku != o.Sku || l.Unit != o.Unit || l.Qty > o.Qty+q9 || !sameOptions(l.opts, o.Options)) {
			return platform.Conflict("%s đã gửi pha chế, gọi thêm thì thêm dòng mới", o.Name)
		}
	}
	if cut == "" {
		return nil
	}
	if !p.Can("2004", rbac.Approve) {
		return platform.Forbidden("%s đã gửi pha chế, bớt hoặc bỏ cần người có quyền Duyệt màn 2004", cut)
	}
	if err := trimMax(&in.Why, 300, "Lý do"); err != nil {
		return err
	}
	if in.Why == "" {
		return platform.Err(422, "NEED_REASON", cut+" đã gửi pha chế, ghi lý do bớt món")
	}
	return nil
}

func (s *Service) savePOS(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	id := platform.QInt(r, "id", 0)
	if err := p.Require("2004", map[bool]byte{true: rbac.Add, false: rbac.Edit}[id == 0]); err != nil {
		return err
	}
	var in saleIn
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if !has([]string{"save", "send", "pay"}, in.Do) {
		return platform.BadRequest("Yêu cầu không hợp lệ")
	}
	in.ShipTo, in.Plate, in.Driver = "", "", ""
	var out map[string]any
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		shop, err := loadShop(ctx, tx, in.Shop)
		if err != nil {
			return err
		}
		if !shop.on("quay") {
			return platform.BadRequest("Điểm bán chưa bật bán tại quầy (2009)")
		}
		var old *saleT
		if id == 0 {
			was, err := seen(ctx, tx, "sl_sale", in.Key)
			if err != nil {
				return err
			}
			if was > 0 {
				id, out = was, map[string]any{"id": was}
				return tx.QueryRow(ctx, `SELECT status FROM sl_sale WHERE id = $1`, was).Scan(new(string))
			}
		} else {
			if old, err = lockSale(ctx, tx, p, "2004", id); err != nil {
				return err
			}
			if old.Kind != "POS" || old.Status != "TICKET" || *old.Shop != shop.ID {
				return platform.Err(409, "STALE", "Đơn này đã thanh toán hoặc đã hủy")
			}
			if old.Rev != in.Rev {
				return platform.Err(409, "STALE", "Đơn vừa được máy khác sửa, màn hình đã tải lại")
			}
		}
		if in.Table != nil {
			var ok bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sl_table WHERE id = $1 AND shop_id = $2 AND is_active)`, *in.Table, shop.ID).Scan(&ok); err != nil {
				return err
			}
			if !ok || !shop.on("ban") {
				return platform.BadRequest("Bàn không còn dùng")
			}
		}
		t, err := price(ctx, tx, p, "2004", shop, &in, old)
		if err != nil {
			return err
		}
		if old != nil {
			if err := cutSent(p, old, &in); err != nil {
				return err
			}
		}
		if id == 0 {
			no, err := platform.NextNo(ctx, tx, "HD", platform.DayOf(ctx))
			if err != nil {
				return err
			}
			if in.Table != nil {
				var busy bool
				if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sl_sale WHERE table_id = $1 AND status = 'TICKET')`, *in.Table).Scan(&busy); err != nil {
					return err
				}
				if busy {
					return platform.Err(409, "STALE", "Bàn vừa có người khác mở đơn, màn hình đã tải lại")
				}
			}
			if err := tx.QueryRow(ctx, `INSERT INTO sl_sale (kind,status,code,client_key,shop_id,sale_date,created_by) VALUES ('POS','TICKET',$1,NULLIF($2,''),$3,$4,$5) RETURNING id`, no, in.Key, shop.ID, platform.DayOf(ctx), p.UserID).Scan(&id); err != nil {
				return err
			}
		}
		if err := putSale(ctx, tx, id, &in, t); err != nil {
			return err
		}
		_, late := platform.BookDay(ctx) // nạp từ sổ dự phòng: món đã pha, đã giao rồi
		if shop.on("bep") && in.Do != "save" && !late {
			ids := []int64{}
			for _, l := range in.Lines {
				if l.sku.Kitchen {
					ids = append(ids, l.ID)
				}
			}
			if _, err := tx.Exec(ctx, `UPDATE sl_sale_line SET sent_at = now() WHERE id = ANY($1) AND sent_at IS NULL`, ids); err != nil {
				return err
			}
		}
		out = map[string]any{"id": id, "total": t.total}
		if in.Do != "pay" {
			return nil
		}
		return s.settle(ctx, tx, p, shop, id, &in, t, out)
	})
	if err != nil {
		return err
	}
	if in.Do == "pay" || in.Why != "" || in.Discount > 0 {
		platform.Audit(ctx, s.DB, p.UserID, "2004", map[bool]string{true: "PAY", false: "UPDATE"}[in.Do == "pay"], "sl_sale", id, nil, in, platform.ClientIP(r))
	}
	platform.OK(w, out)
	return nil
}

// settle thanh toán: thu tiền, trừ kho, ghi nợ phần thiếu, tích điểm. Tất cả trong một giao dịch.
func (s *Service) settle(ctx context.Context, tx pgx.Tx, p *rbac.Principal, shop *shopT, id int64, in *saleIn, t sums, out map[string]any) error {
	money := func(v float64) string { return strconv.FormatFloat(v, 'f', 0, 64) }
	if math.Abs(in.Total-t.total) >= 1 {
		return platform.Conflict("Giá vừa thay đổi, tổng tiền mới là %s đ. Kiểm tra lại rồi thu.", money(t.total))
	}
	paid := 0.0
	for _, x := range in.Pays {
		if !(x.Amount > 0) || !isVND(x.Amount) {
			return platform.BadRequest("Số tiền thu không hợp lệ")
		}
		paid += x.Amount
	}
	if paid > t.total {
		return platform.BadRequest("Tiền ghi thu lớn hơn hóa đơn")
	}
	if owe := t.total - paid; owe > 0 {
		if in.Customer == nil {
			return platform.BadRequest("Còn thiếu %s đ. Bán nợ thì phải chọn khách.", money(owe))
		}
		if !shop.on("congno") {
			return platform.BadRequest("Còn thiếu %s đ, điểm bán chưa bật bán nợ", money(owe))
		}
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('sl-credit'), $1::int)`, *in.Customer); err != nil {
			return err
		}
		debt, limit, err := debtOf(ctx, tx, *in.Customer)
		if err != nil {
			return err
		}
		if limit != nil && debt+owe > *limit && !p.Can("2004", rbac.Approve) {
			return platform.Forbidden("Khách đang nợ %s đ, hạn mức %s đ. Bán nợ thêm cần người có quyền Duyệt màn 2004.", money(debt), money(*limit))
		}
	}
	var shift *int64
	if err := tx.QueryRow(ctx, `SELECT max(id) FROM sl_shift WHERE shop_id = $1 AND user_id = $2 AND closed_at IS NULL`, shop.ID, p.UserID).Scan(&shift); err != nil {
		return err
	}
	_, late := platform.BookDay(ctx)
	if shop.on("ca") && shift == nil && !late {
		return platform.Conflict("Mở ca trước khi bán")
	}
	if !shop.on("ca") || late { // tiền ghi trong sổ dự phòng không thuộc ca đang mở
		shift = nil
	}
	for _, x := range in.Pays {
		if err := addPay(ctx, tx, p.UserID, id, "", shift, x.Method, x.Amount, ""); err != nil {
			return err
		}
	}
	docs := []int64{}
	if shop.stock {
		ms := []moved{}
		for _, l := range in.Lines {
			if l.sku.Serial {
				if err := enoughSerials(l.sku.Name, r4(l.Qty*l.u.Factor), l.Serials); err != nil {
					return err
				}
			}
			ms = append(ms, moved{l.Sku, l.Qty * l.u.Factor, l.Serials})
		}
		ws, err := wants(ctx, tx, shop, ms, false)
		if err != nil {
			return err
		}
		var code, cus string
		if err := tx.QueryRow(ctx, `SELECT s.code, COALESCE(c.name,'Khách lẻ') FROM sl_sale s LEFT JOIN crm_customer c ON c.id = s.customer_id WHERE s.id = $1`, id).Scan(&code, &cus); err != nil {
			return err
		}
		d, miss, err := wms.Sell(ctx, tx, p.UserID, shop.Sites, id, code, cus, platform.DayOf(ctx).Format("2006-01-02"), ws, true, shop.on("banam"))
		if err != nil {
			return err
		}
		docs, out["short"] = append(docs, d...), miss
	}
	earned := 0
	if shop.on("diem") && in.Customer != nil {
		earned = int(math.Min(t.total/shop.EarnPer, 1e9))
		if d := earned - in.Points; d != 0 {
			if _, err := tx.Exec(ctx, `INSERT INTO sl_point (customer_id, sale_id, delta) VALUES ($1,$2,$3)`, *in.Customer, id, d); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE sl_sale SET status='DONE', done_at=now(), sale_date=$2, out_docs=$3, points_earned=$4, updated_by=$5 WHERE id=$1`, id, platform.DayOf(ctx), docs, earned, p.UserID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE sl_sale_line SET delivered = qty WHERE sale_id = $1`, id)
	out["done"] = true
	return err
}

func (s *Service) ticket(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id int64) (*saleT, error) {
	x, err := lockSale(ctx, tx, p, "2004", id)
	if err == nil && (x.Kind != "POS" || x.Status != "TICKET") {
		err = platform.Err(409, "STALE", "Đơn này đã thanh toán hoặc đã hủy")
	}
	return x, err
}

func (s *Service) voidTicket(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2004", rbac.Edit); err != nil {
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
		x, err := s.ticket(ctx, tx, p, id)
		if err != nil {
			return err
		}
		for _, l := range x.Lines {
			if l.Sent && !p.Can("2004", rbac.Approve) {
				return platform.Forbidden("Đơn có món đã gửi pha chế, hủy cần người có quyền Duyệt màn 2004")
			}
		}
		_, err = tx.Exec(ctx, `UPDATE sl_sale SET status='CANCEL', cancelled_by=$2, cancelled_at=now(), cancel_note=$3, rev=rev+1 WHERE id=$1`, id, p.UserID, note)
		return err
	}); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2004", "CANCEL", "sl_sale", id, nil, note, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id})
	return nil
}

// moveTicket chuyển bàn; bàn đến đang có khách thì gộp vào đơn của bàn đó.
func (s *Service) moveTicket(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2004", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Table int64 `json:"table_id"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	to := id
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var shop int64
		if err := tx.QueryRow(ctx, `SELECT shop_id FROM sl_table WHERE id = $1 AND is_active FOR UPDATE`, in.Table).Scan(&shop); err != nil {
			return platform.BadRequest("Bàn không còn dùng")
		}
		x, err := s.ticket(ctx, tx, p, id)
		if err != nil {
			return err
		}
		if *x.Shop != shop {
			return platform.BadRequest("Bàn thuộc điểm bán khác")
		}
		err = tx.QueryRow(ctx, `SELECT id FROM sl_sale WHERE table_id = $1 AND status = 'TICKET'`, in.Table).Scan(&to)
		if err == pgx.ErrNoRows {
			_, err = tx.Exec(ctx, `UPDATE sl_sale SET table_id = $2, rev = rev+1 WHERE id = $1`, id, in.Table)
			return err
		}
		if err != nil {
			return err
		}
		if to == id {
			return nil
		}
		y, err := s.ticket(ctx, tx, p, to)
		if err != nil {
			return err
		}
		if x.Customer != nil && y.Customer != nil && *x.Customer != *y.Customer {
			return platform.Conflict("Hai bàn đang gắn hai khách khác nhau, bỏ khách ở một bàn rồi gộp")
		}
		if _, err := tx.Exec(ctx, `UPDATE sl_sale_line SET sale_id = $2, seq = seq + 1000 WHERE sale_id = $1`, id, to); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `WITH a AS (SELECT sum(amount) g FROM sl_sale_line WHERE sale_id = $2), b AS (SELECT discount FROM sl_sale WHERE id = $1)
			UPDATE sl_sale s SET gross = a.g, discount = s.discount + b.discount, promo_id = NULL, promo_name = NULL, promo_amount = 0, points_used = 0, points_amount = 0, customer_id = COALESCE(s.customer_id, $3),
				vat_amount = round((a.g - s.discount - b.discount) * s.vat_percent / 100), total = a.g - s.discount - b.discount + round((a.g - s.discount - b.discount) * s.vat_percent / 100), rev = s.rev + 1 FROM a, b WHERE s.id = $2`, id, to, x.Customer); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE sl_sale SET status='CANCEL', cancelled_by=$2, cancelled_at=now(), cancel_note='Gộp vào '||$3, gross=0, discount=0, promo_amount=0, points_used=0, points_amount=0, vat_amount=0, total=0, rev=rev+1 WHERE id=$1`, id, p.UserID, y.Code)
		return err
	}); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2004", "MOVE", "sl_sale", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": to})
	return nil
}

func (s *Service) openShift(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2004", rbac.Add); err != nil {
		return err
	}
	var in struct {
		Shop int64   `json:"shop_id"`
		Cash float64 `json:"open_cash"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.Cash < 0 || !isVND(in.Cash) {
		return platform.BadRequest("Tiền đầu ca không hợp lệ")
	}
	if _, err := loadShop(ctx, s.DB, in.Shop); err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO sl_shift (shop_id, user_id, open_cash) VALUES ($1,$2,$3) ON CONFLICT (shop_id, user_id) WHERE closed_at IS NULL DO NOTHING`, in.Shop, p.UserID, in.Cash); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) closeShift(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2004", rbac.Add); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Cash float64 `json:"count_cash"`
		Note string  `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := trimMax(&in.Note, 300, "Ghi chú"); err != nil {
		return err
	}
	if in.Cash < 0 || !isVND(in.Cash) {
		return platform.BadRequest("Tiền đếm được không hợp lệ")
	}
	var expect float64
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `SELECT open_cash::float8 FROM sl_shift WHERE id = $1 AND user_id = $2 AND closed_at IS NULL FOR UPDATE`, id, p.UserID).Scan(&expect); err != nil {
			return platform.Conflict("Ca đã đóng hoặc của người khác")
		}
		var cash float64
		if err := tx.QueryRow(ctx, `SELECT COALESCE(sum(amount),0)::float8 FROM sl_pay WHERE shift_id = $1 AND method = 'CASH'`, id).Scan(&cash); err != nil {
			return err
		}
		expect += cash
		if expect != in.Cash && in.Note == "" {
			return platform.BadRequest("Tiền đếm lệch %s đ so với sổ, ghi lý do", strconv.FormatFloat(in.Cash-expect, 'f', 0, 64))
		}
		_, err := tx.Exec(ctx, `UPDATE sl_shift SET closed_at = now(), count_cash = $2, expect_cash = $3, note = NULLIF($4,'') WHERE id = $1`, id, in.Cash, expect, in.Note)
		return err
	}); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "2004", "CLOSE", "sl_shift", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"expect": expect})
	return nil
}

// ===== 2007 Pha chế =====

func (s *Service) kitchen(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2007", rbac.View); err != nil {
		return err
	}
	b, err := wms.List(ctx, s.DB, `SELECT l.id, l.name, l.qty, l.unit, l.options, COALESCE(l.note,'') AS note, l.sent_at, l.made_at, s.id AS sale_id, s.code, COALESCE(t.name, s.label, '') AS place, COALESCE(s.note,'') AS bill_note, s.shop_id
		FROM sl_sale_line l JOIN sl_sale s ON s.id = l.sale_id LEFT JOIN sl_table t ON t.id = s.table_id
		WHERE l.sent_at IS NOT NULL AND (l.made_at IS NULL OR l.made_at > now() - interval '20 minutes') AND s.status IN ('TICKET','DONE') AND ($1 = 0 OR s.shop_id = $1) ORDER BY l.sent_at, l.id`, platform.QInt(r, "shop_id", 0))
	if err == nil {
		platform.OK(w, b)
	}
	return err
}

func (s *Service) kitchenDone(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("2007", rbac.Edit); err != nil {
		return err
	}
	var in struct {
		IDs  []int64 `json:"ids"`
		Undo bool    `json:"undo"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `UPDATE sl_sale_line SET made_at = CASE WHEN $2 THEN NULL ELSE now() END, made_by = $3 WHERE id = ANY($1) AND sent_at IS NOT NULL AND (made_at IS NULL) <> $2`, in.IDs, in.Undo, p.UserID); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
