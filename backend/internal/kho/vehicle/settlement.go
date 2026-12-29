package vehicle

// 1505 Duyệt phiếu cuối ngày · 1506 Bảng kê & hạch toán · lái xe bổ sung số lồ.

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/xuri/excelize/v2"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Ngày của phiếu: ngày giờ cân in trên phiếu, chưa có thì lấy lúc gửi ảnh.
const dayExpr = `(COALESCE(t.weigh_time, t.created_at) AT TIME ZONE 'Asia/Ho_Chi_Minh')::date`

func hardIssue(issues []Issue) error {
	for _, is := range issues {
		if is.Hard {
			return platform.BadRequest("Chưa xác nhận được: %s", is.Message)
		}
	}
	return nil
}

// markConfirmed chốt số tiền và chuyển phiếu sang CONFIRMED (trong giao dịch).
func markConfirmed(ctx context.Context, tx pgx.Tx, userID, id int64, t *Ticket) error {
	if t.Amount == nil && t.NetKg != nil && t.UnitPrice != nil {
		a := ExpectedAmount(*t.NetKg, *t.UnitPrice, t.PriceUnit)
		t.Amount = &a
	}
	Compute(t)
	ct, err := tx.Exec(ctx, `UPDATE vt_ticket SET status = 'CONFIRMED', confirmed_by = $2, confirmed_at = now(),
		amount = $3, lo_kg = $4, net_after_kg = $5, lo_amount = $6, amount_after = $7
		WHERE id = $1 AND status = 'REVIEW'`, id, userID, t.Amount, t.LoKg, t.NetAfterKg, t.LoAmount, t.AmountAfter)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return platform.BadRequest("Phiếu không ở trạng thái chờ duyệt")
	}
	_, err = tx.Exec(ctx, `UPDATE vt_upload SET status = 'DONE' WHERE id = (SELECT upload_id FROM vt_ticket WHERE id = $1)`, id)
	return err
}

// ===== Lái xe bổ sung số lồ / ghi chú cho ảnh đã gửi =====

func (s *Service) driverInfo(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		LoCount *float64 `json:"lo_count"`
		Note    *string  `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.LoCount != nil && *in.LoCount < 0 {
		return platform.BadRequest("Số lồ không được âm")
	}
	var owner *int64
	var tst *string
	if err := s.DB.QueryRow(ctx, `SELECT u.uploaded_by, t.status FROM vt_upload u LEFT JOIN vt_ticket t ON t.upload_id = u.id AND t.deleted_at IS NULL
		WHERE u.id = $1`, id).Scan(&owner, &tst); err != nil {
		return platform.NotFound("Không tìm thấy ảnh")
	}
	mine := owner != nil && *owner == p.UserID && p.Can("1501", rbac.Add)
	if !mine && !p.Can("1502", rbac.Edit) && !p.Can("1505", rbac.Edit) {
		return platform.Forbidden("Chỉ người gửi ảnh hoặc người soát phiếu được sửa")
	}
	if tst != nil && *tst != "REVIEW" {
		return platform.BadRequest("Phiếu đã được duyệt, không sửa được nữa")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		// UPDATE khóa dòng ảnh; nếu worker đang tạo phiếu thì chờ xong rồi mới tìm phiếu
		if _, err := tx.Exec(ctx, `UPDATE vt_upload SET driver_lo_count = $2, driver_note = NULLIF($3,'') WHERE id = $1`, id, in.LoCount, deref(in.Note)); err != nil {
			return err
		}
		var tid *int64
		var st string
		_ = tx.QueryRow(ctx, `SELECT id, status FROM vt_ticket WHERE upload_id = $1 AND deleted_at IS NULL`, id).Scan(&tid, &st)
		if tid != nil && st != "REVIEW" {
			return platform.BadRequest("Phiếu đã được duyệt, không sửa được nữa")
		}
		if tid == nil {
			return nil // chưa bóc tách xong: số lồ sẽ được lấy khi tạo phiếu
		}
		cur, err := s.loadTicket(ctx, *tid)
		if err != nil {
			return err
		}
		si := saveInput{Ticket: cur.Ticket, WMSDocNo: cur.WMSDocNo, Note: cur.Note}
		si.LoCount = in.LoCount
		_, err = s.applySave(ctx, tx, p, *tid, &si)
		return err
	})
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// ===== Danh mục công ty (nhẹ, cho ô chọn) =====

func (s *Service) partners(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if !p.Can("1502", rbac.View) && !p.Can("1505", rbac.View) && !p.Can("1506", rbac.View) && !p.Can("1507", rbac.View) {
		return platform.Forbidden("Không có quyền xem danh mục công ty")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id, code, name, lo_mode, lo_kg_each::float8, lo_percent::float8, unit_price::float8, price_unit
		FROM vt_partner WHERE deleted_at IS NULL AND is_active ORDER BY name`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []Partner{}
	for rows.Next() {
		var pt Partner
		if err := rows.Scan(&pt.ID, &pt.Code, &pt.Name, &pt.LoMode, &pt.LoKgEach, &pt.LoPercent, &pt.UnitPrice, &pt.PriceUnit); err != nil {
			return err
		}
		out = append(out, pt)
	}
	platform.OK(w, out)
	return nil
}

// ===== 1505 Duyệt phiếu cuối ngày =====

type dayRow struct {
	ID             int64      `json:"id"`
	FileID         *int64     `json:"file_id"`
	Status         string     `json:"status"`
	Ticket                    // các trường phiếu
	PartnerName    *string    `json:"partner_name"`
	Issues         []Issue    `json:"issues"`
	LowConf        []string   `json:"low_conf"` // trường AI đọc kém chưa ai kiểm tra
	UploadedBy     *string    `json:"uploaded_by"`
	DriverNote     *string    `json:"driver_note"`
	Note           *string    `json:"note"`
	SettlementCode *string    `json:"settlement_code"`
	ConfirmedBy    *string    `json:"confirmed_by"`
	ConfirmedAt    *time.Time `json:"confirmed_at"`
	CreatedAt      time.Time  `json:"created_at"`
	Waiting        bool       `json:"waiting"` // ảnh chưa bóc tách, chưa ai nhập
	CanExtract     bool       `json:"can_extract"`
}

type ticketFilter struct {
	From, To  time.Time
	Status    []string
	PartnerID *int64 // 0 = chưa gán công ty
	Open      bool   // chỉ phiếu chưa hạch toán
	SettleID  *int64
}

func (s *Service) queryRows(ctx context.Context, f ticketFilter) ([]dayRow, error) {
	args := []any{f.From, f.To, f.Status}
	where := dayExpr + ` BETWEEN $1 AND $2 AND t.status = ANY($3)`
	if f.SettleID != nil {
		args = []any{*f.SettleID}
		where = `t.settlement_id = $1`
	} else {
		if f.PartnerID != nil {
			if *f.PartnerID == 0 {
				where += ` AND t.partner_id IS NULL`
			} else {
				args = append(args, *f.PartnerID)
				where += fmt.Sprintf(` AND t.partner_id = $%d`, len(args))
			}
		}
		if f.Open {
			where += ` AND t.settlement_id IS NULL`
		}
	}
	rows, err := s.DB.Query(ctx, `SELECT t.id, u.file_id, t.status, t.ticket_no, t.weigh_time, t.vehicle_plate, t.driver_name, t.customer, t.goods_name,
		t.gross_kg::float8, t.tare_kg::float8, t.net_kg::float8, t.unit_price::float8, COALESCE(t.price_unit,'TON'), t.amount::float8,
		t.partner_id, t.lo_count::float8, t.lo_kg_each::float8, t.lo_kg::float8, t.net_after_kg::float8, t.lo_amount::float8, t.amount_after::float8,
		pt.name, COALESCE(t.issues,'[]'), COALESCE(t.confidence,'{}'), COALESCE(t.touched,'[]'), us.username, u.driver_note, t.note, st.code,
		cu.username, t.confirmed_at, t.created_at, COALESCE(`+waitingSQL+`, false)
		FROM vt_ticket t LEFT JOIN vt_upload u ON u.id = t.upload_id LEFT JOIN vt_partner pt ON pt.id = t.partner_id
		LEFT JOIN sys_user us ON us.id = u.uploaded_by LEFT JOIN sys_user cu ON cu.id = t.confirmed_by
		LEFT JOIN vt_settlement st ON st.id = t.settlement_id
		WHERE t.deleted_at IS NULL AND `+where+`
		ORDER BY pt.name NULLS FIRST, COALESCE(t.weigh_time, t.created_at), t.id LIMIT 3000`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	yellow := platform.ParamFloat(ctx, s.DB, "VT_CONF_YELLOW", 0.6)
	out := []dayRow{}
	for rows.Next() {
		var d dayRow
		var issues, conf, touched []byte
		if err := rows.Scan(&d.ID, &d.FileID, &d.Status, &d.TicketNo, &d.WeighTime, &d.VehiclePlate, &d.DriverName, &d.Customer, &d.GoodsName,
			&d.GrossKg, &d.TareKg, &d.NetKg, &d.UnitPrice, &d.PriceUnit, &d.Amount,
			&d.PartnerID, &d.LoCount, &d.LoKgEach, &d.LoKg, &d.NetAfterKg, &d.LoAmount, &d.AmountAfter,
			&d.PartnerName, &issues, &conf, &touched, &d.UploadedBy, &d.DriverNote, &d.Note, &d.SettlementCode,
			&d.ConfirmedBy, &d.ConfirmedAt, &d.CreatedAt, &d.Waiting); err != nil {
			return nil, err
		}
		d.CanExtract = d.Waiting && s.aiOn()
		_ = json.Unmarshal(issues, &d.Issues)
		var cm map[string]float64
		var tl []string
		_ = json.Unmarshal(conf, &cm)
		_ = json.Unmarshal(touched, &tl)
		tm := map[string]bool{}
		for _, x := range tl {
			tm[x] = true
		}
		d.LowConf = []string{}
		if d.Status == "REVIEW" && len(cm) > 0 {
			for _, fl := range []string{"ticket_no", "vehicle_plate", "net_kg", "unit_price", "amount"} {
				if c, ok := cm[fl]; ok && c < yellow && !tm[fl] {
					d.LowConf = append(d.LowConf, fl)
				}
			}
		}
		out = append(out, d)
	}
	rows.Close()
	// Phiếu chờ duyệt: kiểm tra lại quy tắc (trùng phiếu có thể phát sinh sau)
	for i := range out {
		if out[i].Status == "REVIEW" {
			out[i].Issues = s.issues(ctx, out[i].ID, &out[i].Ticket)
		}
		if out[i].Issues == nil {
			out[i].Issues = []Issue{}
		}
	}
	return out, nil
}

func qRange(r *http.Request) (time.Time, time.Time, error) {
	today := platform.Today()
	from, err := platform.QDate(r, "from", today)
	if err != nil {
		return from, from, err
	}
	to, err := platform.QDate(r, "to", from)
	if err != nil {
		return from, to, err
	}
	if to.Before(from) {
		return from, to, platform.BadRequest("Khoảng ngày không hợp lệ")
	}
	return from, to, nil
}

func qPartner(r *http.Request) *int64 {
	v := r.URL.Query().Get("partner_id")
	if v == "" {
		return nil
	}
	var id int64
	if _, err := fmt.Sscan(v, &id); err != nil {
		return nil
	}
	return &id
}

// blockers: những thứ phải xử lý xong trước khi chốt hạch toán khoảng ngày này.
type blockers struct {
	Review    int `json:"review"`     // phiếu chờ duyệt
	Pending   int `json:"pending"`    // ảnh đang chờ / đang bóc tách
	NoPartner int `json:"no_partner"` // phiếu đã duyệt nhưng chưa gán công ty
	NoAmount  int `json:"no_amount"`  // phiếu đã duyệt nhưng thiếu khối lượng / thành tiền
}

func (b blockers) Any() bool { return b.Review+b.Pending+b.NoPartner+b.NoAmount > 0 }

func (b blockers) Message() string {
	parts := []string{}
	if b.Review > 0 {
		parts = append(parts, fmt.Sprintf("%d phiếu chưa duyệt", b.Review))
	}
	if b.Pending > 0 {
		parts = append(parts, fmt.Sprintf("%d ảnh đang bóc tách", b.Pending))
	}
	if b.NoPartner > 0 {
		parts = append(parts, fmt.Sprintf("%d phiếu chưa gán công ty", b.NoPartner))
	}
	if b.NoAmount > 0 {
		parts = append(parts, fmt.Sprintf("%d phiếu thiếu khối lượng / thành tiền", b.NoAmount))
	}
	return strings.Join(parts, ", ")
}

func (s *Service) blockers(ctx context.Context, q platform.Querier, from, to time.Time, partnerID *int64) (blockers, error) {
	var b blockers
	pcond := "TRUE"
	args := []any{from, to}
	if partnerID != nil && *partnerID > 0 {
		args = append(args, *partnerID)
		pcond = "(t.partner_id = $3 OR t.partner_id IS NULL)" // phiếu chưa gán công ty có thể là của công ty này
	}
	if err := q.QueryRow(ctx, `SELECT count(*) FILTER (WHERE t.status = 'REVIEW'),
		count(*) FILTER (WHERE t.status = 'CONFIRMED' AND t.partner_id IS NULL AND t.settlement_id IS NULL),
		count(*) FILTER (WHERE t.status = 'CONFIRMED' AND t.settlement_id IS NULL AND (t.net_kg IS NULL OR t.amount IS NULL))
		FROM vt_ticket t WHERE t.deleted_at IS NULL AND `+dayExpr+` BETWEEN $1 AND $2 AND `+pcond, args...).Scan(&b.Review, &b.NoPartner, &b.NoAmount); err != nil {
		return b, err
	}
	err := q.QueryRow(ctx, `SELECT count(*) FROM vt_upload u WHERE u.status IN ('QUEUED','EXTRACTING')
		AND (u.created_at AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1::date - 1 AND $2::date + 1`, from, to).Scan(&b.Pending)
	return b, err
}

func (s *Service) daily(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1505", rbac.View); err != nil {
		return err
	}
	from, to, err := qRange(r)
	if err != nil {
		return err
	}
	st := r.URL.Query().Get("status")
	if st == "" {
		st = "REVIEW,CONFIRMED,REJECTED"
	}
	rows, err := s.queryRows(ctx, ticketFilter{From: from, To: to, Status: strings.Split(st, ","), PartnerID: qPartner(r)})
	if err != nil {
		return err
	}
	// Phiếu chờ duyệt của những ngày trước (để không bỏ sót)
	var older int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM vt_ticket t WHERE t.deleted_at IS NULL AND t.status = 'REVIEW' AND `+dayExpr+` < $1`, from).Scan(&older)
	b, err := s.blockers(ctx, s.DB, from, to, nil)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"from": from.Format("2006-01-02"), "to": to.Format("2006-01-02"), "rows": rows,
		"blockers": b, "older_review": older})
	return nil
}

// quickSave: sửa nhanh vài ô ngay trên bảng duyệt (công ty, số lồ, kg/lồ, đơn giá…).
func (s *Service) quickSave(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1505", rbac.Edit) && !p.Can("1502", rbac.Edit) && !p.Can("1502", rbac.Approve) {
		return platform.Forbidden("Không có quyền sửa phiếu")
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var raw map[string]json.RawMessage
	if err := platform.Decode(r, &raw); err != nil {
		return err
	}
	var out *ticketRow
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		cur, err := s.loadTicket(ctx, id)
		if err != nil {
			return platform.NotFound("Không tìm thấy phiếu")
		}
		si := saveInput{Ticket: cur.Ticket, WMSDocNo: cur.WMSDocNo, Note: cur.Note}
		t := &si.Ticket
		num := func(k string, dst **float64) error {
			if v, ok := raw[k]; ok {
				var x *float64
				if err := json.Unmarshal(v, &x); err != nil {
					return platform.BadRequest("Giá trị %s không hợp lệ", k)
				}
				*dst = x
				si.Touched = append(si.Touched, k)
			}
			return nil
		}
		str := func(k string, dst **string) error {
			if v, ok := raw[k]; ok {
				var x *string
				if err := json.Unmarshal(v, &x); err != nil {
					return platform.BadRequest("Giá trị %s không hợp lệ", k)
				}
				*dst = x
				si.Touched = append(si.Touched, k)
			}
			return nil
		}
		for k, dst := range map[string]**float64{"lo_count": &t.LoCount, "lo_kg_each": &t.LoKgEach, "lo_kg": &t.LoKg, "net_kg": &t.NetKg,
			"gross_kg": &t.GrossKg, "tare_kg": &t.TareKg, "unit_price": &t.UnitPrice, "amount": &t.Amount} {
			if err := num(k, dst); err != nil {
				return err
			}
		}
		for k, dst := range map[string]**string{"ticket_no": &t.TicketNo, "customer": &t.Customer, "vehicle_plate": &t.VehiclePlate,
			"goods_name": &t.GoodsName, "driver_name": &t.DriverName, "note": &si.Note} {
			if err := str(k, dst); err != nil {
				return err
			}
		}
		if v, ok := raw["partner_id"]; ok {
			var x *int64
			if err := json.Unmarshal(v, &x); err != nil {
				return platform.BadRequest("Công ty không hợp lệ")
			}
			if x == nil {
				t.PartnerID = nil
			} else if t.PartnerID == nil || *t.PartnerID != *x {
				// đổi công ty: lấy lại mặc định kg/lồ của công ty mới (trừ khi gửi kèm)
				t.PartnerID = x
				if _, ok := raw["lo_kg_each"]; !ok {
					t.LoKgEach = nil
				}
			}
		}
		if v, ok := raw["price_unit"]; ok {
			_ = json.Unmarshal(v, &t.PriceUnit)
		}
		// lo_kg nhập tay chỉ có nghĩa khi không dùng số lồ × kg/lồ
		if _, ok := raw["lo_kg"]; ok {
			if _, ok2 := raw["lo_count"]; !ok2 {
				t.LoCount = nil
			}
		}
		out, err = s.applySave(ctx, tx, p, id, &si)
		return err
	})
	if err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

// bulkApprove: duyệt nhiều phiếu (đã chọn, hoặc tất cả phiếu chờ duyệt trong khoảng ngày).
// Phiếu có lỗi cứng / chưa có công ty / thiếu số liệu thì bỏ qua và trả lý do.
func (s *Service) bulkApprove(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1505", rbac.Approve); err != nil {
		return err
	}
	var in struct {
		IDs  []int64 `json:"ids"`
		All  bool    `json:"all"`
		From string  `json:"from"`
		To   string  `json:"to"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	ids := in.IDs
	if in.All {
		from, err := platform.ParseDate(in.From)
		if err != nil {
			return platform.BadRequest("Thiếu ngày")
		}
		to, err := platform.ParseDate(in.To)
		if err != nil {
			to = from
		}
		rows, err := s.DB.Query(ctx, `SELECT t.id FROM vt_ticket t WHERE t.deleted_at IS NULL AND t.status = 'REVIEW' AND `+dayExpr+` BETWEEN $1 AND $2 ORDER BY t.id`, from, to)
		if err != nil {
			return err
		}
		ids, err = pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil {
			return err
		}
	}
	if len(ids) == 0 {
		return platform.BadRequest("Chưa chọn phiếu nào")
	}
	type skip struct {
		ID       int64  `json:"id"`
		TicketNo string `json:"ticket_no"`
		Reason   string `json:"reason"`
	}
	approved := 0
	skipped := []skip{}
	for _, id := range ids {
		t, err := s.loadTicket(ctx, id)
		if err != nil {
			skipped = append(skipped, skip{ID: id, Reason: "Không tìm thấy phiếu"})
			continue
		}
		no := deref(t.TicketNo)
		if t.Waiting {
			skipped = append(skipped, skip{ID: id, Reason: "Ảnh chưa bóc tách, chưa nhập số liệu"})
			continue
		}
		if t.Status != "REVIEW" {
			continue // đã duyệt / từ chối rồi
		}
		reason := ""
		for _, is := range s.issues(ctx, id, &t.Ticket) {
			if is.Hard {
				reason = is.Message
				break
			}
		}
		switch {
		case reason != "":
		case t.PartnerID == nil:
			reason = "Chưa chọn công ty"
		case t.NetKg == nil:
			reason = "Thiếu khối lượng hàng"
		case t.Amount == nil && t.UnitPrice == nil:
			reason = "Thiếu đơn giá / thành tiền"
		}
		if reason != "" {
			skipped = append(skipped, skip{ID: id, TicketNo: no, Reason: reason})
			continue
		}
		err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error { return markConfirmed(ctx, tx, p.UserID, id, &t.Ticket) })
		if err != nil {
			msg := err.Error()
			if strings.Contains(msg, "vt_ticket_no_uq") {
				msg = "Mã phiếu cân đã được duyệt trước đó"
			}
			skipped = append(skipped, skip{ID: id, TicketNo: no, Reason: msg})
			continue
		}
		approved++
	}
	platform.Audit(ctx, s.DB, p.UserID, "1505", "BULK_CONFIRM", "vt_ticket", "", nil, map[string]any{"approved": approved, "skipped": len(skipped)}, platform.ClientIP(r))
	platform.OK(w, map[string]any{"approved": approved, "skipped": skipped})
	return nil
}

// ===== 1506 Bảng kê & hạch toán =====

type sumRow struct {
	PartnerID   *int64  `json:"partner_id"`
	PartnerName string  `json:"partner_name"`
	Tickets     int     `json:"tickets"`
	NetKg       float64 `json:"net_kg"`
	LoKg        float64 `json:"lo_kg"`
	NetAfterKg  float64 `json:"net_after_kg"`
	Amount      float64 `json:"amount"`
	LoAmount    float64 `json:"lo_amount"`
	AmountAfter float64 `json:"amount_after"`
}

func f0(p *float64) float64 {
	if p == nil {
		return 0
	}
	return *p
}

func summarize(rows []dayRow) ([]sumRow, sumRow) {
	idx := map[string]int{}
	out := []sumRow{}
	tot := sumRow{PartnerName: "TỔNG CỘNG"}
	for _, d := range rows {
		name := "(chưa gán công ty)"
		if d.PartnerName != nil {
			name = *d.PartnerName
		}
		i, ok := idx[name]
		if !ok {
			i = len(out)
			idx[name] = i
			out = append(out, sumRow{PartnerID: d.PartnerID, PartnerName: name})
		}
		for _, g := range []*sumRow{&out[i], &tot} {
			g.Tickets++
			g.NetKg += f0(d.NetKg)
			g.LoKg += f0(d.LoKg)
			g.NetAfterKg += f0(d.NetAfterKg)
			g.Amount += f0(d.Amount)
			g.LoAmount += f0(d.LoAmount)
			g.AmountAfter += f0(d.AmountAfter)
		}
	}
	return out, tot
}

func (s *Service) statement(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1506", rbac.View); err != nil {
		return err
	}
	f := ticketFilter{Status: []string{"CONFIRMED"}}
	title := ""
	var from, to time.Time
	if sid := platform.QInt(r, "settlement_id", 0); sid > 0 {
		f.SettleID = &sid
		var code string
		if err := s.DB.QueryRow(ctx, `SELECT code, date_from, date_to FROM vt_settlement WHERE id = $1`, sid).Scan(&code, &from, &to); err != nil {
			return platform.NotFound("Không tìm thấy kỳ hạch toán")
		}
		title = code
	} else {
		var err error
		from, to, err = qRange(r)
		if err != nil {
			return err
		}
		f.From, f.To, f.PartnerID = from, to, qPartner(r)
		f.Open = r.URL.Query().Get("settled") != "all"
	}
	rows, err := s.queryRows(ctx, f)
	if err != nil {
		return err
	}
	groups, total := summarize(rows)
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("1506", rbac.Export); err != nil {
			return err
		}
		name := "Bang-ke-phieu-can-" + from.Format("20060102") + "-" + to.Format("20060102")
		if title != "" {
			name = "Bang-ke-" + title
		}
		return writeStatementXLSX(w, name+".xlsx", from, to, title, rows, groups, total)
	}
	out := map[string]any{"from": from.Format("2006-01-02"), "to": to.Format("2006-01-02"), "rows": rows, "groups": groups, "total": total}
	if f.SettleID == nil {
		b, err := s.blockers(ctx, s.DB, from, to, f.PartnerID)
		if err != nil {
			return err
		}
		out["blockers"] = b
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) settlements(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1506", rbac.View); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT st.id, st.code, st.partner_id, pt.name, st.date_from, st.date_to, st.ticket_count,
		st.net_kg::float8, st.lo_kg::float8, st.net_after_kg::float8, st.amount::float8, st.lo_amount::float8, st.amount_after::float8,
		st.note, st.status, st.created_at, cu.username, st.cancelled_at, xu.username, st.cancel_note
		FROM vt_settlement st LEFT JOIN vt_partner pt ON pt.id = st.partner_id
		LEFT JOIN sys_user cu ON cu.id = st.created_by LEFT JOIN sys_user xu ON xu.id = st.cancelled_by
		ORDER BY st.id DESC LIMIT 300`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, status string
		var pid *int64
		var pname, note, by, xby, xnote *string
		var df, dt, created time.Time
		var cancelled *time.Time
		var n int
		var net, lo, na, am, la, aa float64
		if err := rows.Scan(&id, &code, &pid, &pname, &df, &dt, &n, &net, &lo, &na, &am, &la, &aa, &note, &status, &created, &by, &cancelled, &xby, &xnote); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "code": code, "partner_id": pid, "partner_name": pname, "date_from": df.Format("2006-01-02"),
			"date_to": dt.Format("2006-01-02"), "ticket_count": n, "net_kg": net, "lo_kg": lo, "net_after_kg": na, "amount": am, "lo_amount": la,
			"amount_after": aa, "note": note, "status": status, "created_at": created, "created_by": by, "cancelled_at": cancelled,
			"cancelled_by": xby, "cancel_note": xnote})
	}
	platform.OK(w, out)
	return nil
}

// closeSettlement chốt hạch toán: chỉ được khi mọi phiếu trong khoảng ngày đã duyệt xong.
func (s *Service) closeSettlement(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1506", rbac.Approve); err != nil {
		return err
	}
	var in struct {
		From      string `json:"from"`
		To        string `json:"to"`
		PartnerID *int64 `json:"partner_id"`
		Note      string `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	from, err := platform.ParseDate(in.From)
	if err != nil {
		return platform.BadRequest("Ngày bắt đầu không hợp lệ")
	}
	to, err := platform.ParseDate(in.To)
	if err != nil || to.Before(from) {
		return platform.BadRequest("Ngày kết thúc không hợp lệ")
	}
	if in.PartnerID != nil && *in.PartnerID <= 0 {
		in.PartnerID = nil
	}
	var id int64
	var code string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		// khóa để 2 người không chốt trùng cùng lúc
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(15060001)`); err != nil {
			return err
		}
		b, err := s.blockers(ctx, tx, from, to, in.PartnerID)
		if err != nil {
			return err
		}
		if b.Any() {
			return platform.Err(400, "NOT_READY", "Chưa chốt được — còn %s trong khoảng ngày này. Hãy duyệt hết ở 1505 trước.", b.Message())
		}
		if err := tx.QueryRow(ctx, `INSERT INTO vt_settlement (code, partner_id, date_from, date_to, note, created_by)
			VALUES (left('tmp-' || gen_random_uuid()::text, 30), $1, $2, $3, NULLIF($4,''), $5) RETURNING id`, in.PartnerID, from, to, strings.TrimSpace(in.Note), p.UserID).Scan(&id); err != nil {
			return err
		}
		code = fmt.Sprintf("HT%s-%04d", to.Format("0601"), id)
		args := []any{id, from, to}
		pcond := ""
		if in.PartnerID != nil {
			args = append(args, *in.PartnerID)
			pcond = " AND t.partner_id = $4"
		}
		ct, err := tx.Exec(ctx, `UPDATE vt_ticket t SET settlement_id = $1 WHERE t.deleted_at IS NULL AND t.status = 'CONFIRMED'
			AND t.settlement_id IS NULL AND `+dayExpr+` BETWEEN $2 AND $3`+pcond, args...)
		if err != nil {
			return err
		}
		if ct.RowsAffected() == 0 {
			return platform.BadRequest("Không có phiếu nào chưa hạch toán trong khoảng ngày này")
		}
		_, err = tx.Exec(ctx, `UPDATE vt_settlement st SET code = $2, ticket_count = x.n, net_kg = x.net, lo_kg = x.lo, net_after_kg = x.na,
			amount = x.am, lo_amount = x.la, amount_after = x.aa
			FROM (SELECT count(*) n, COALESCE(sum(net_kg),0) net, COALESCE(sum(lo_kg),0) lo, COALESCE(sum(net_after_kg),0) na,
			        COALESCE(sum(amount),0) am, COALESCE(sum(lo_amount),0) la, COALESCE(sum(amount_after),0) aa
			      FROM vt_ticket WHERE settlement_id = $1) x WHERE st.id = $1`, id, code)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1506", "SETTLE", "vt_settlement", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id, "code": code})
	return nil
}

func (s *Service) cancelSettlement(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1506", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Note string `json:"note"`
	}
	_ = platform.Decode(r, &in)
	if strings.TrimSpace(in.Note) == "" {
		return platform.BadRequest("Nhập lý do hủy chốt")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		ct, err := tx.Exec(ctx, `UPDATE vt_settlement SET status = 'CANCELLED', cancelled_at = now(), cancelled_by = $2, cancel_note = $3
			WHERE id = $1 AND status = 'CLOSED'`, id, p.UserID, strings.TrimSpace(in.Note))
		if err != nil {
			return err
		}
		if ct.RowsAffected() == 0 {
			return platform.BadRequest("Kỳ hạch toán không ở trạng thái đã chốt")
		}
		_, err = tx.Exec(ctx, `UPDATE vt_ticket SET settlement_id = NULL WHERE settlement_id = $1`, id)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1506", "UNSETTLE", "vt_settlement", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// ===== Excel bảng kê =====

var reSheetBad = regexp.MustCompile(`[\[\]\:\*\?\/\\]`)

func sheetName(s string, used map[string]bool) string {
	s = strings.TrimSpace(reSheetBad.ReplaceAllString(s, " "))
	if s == "" {
		s = "Sheet"
	}
	r := []rune(s)
	if len(r) > 28 {
		r = r[:28]
	}
	base := string(r)
	name := base
	for i := 2; used[strings.ToLower(name)]; i++ {
		name = fmt.Sprintf("%s %d", base, i)
	}
	used[strings.ToLower(name)] = true
	return name
}

var detailHeader = []string{"STT", "Ngày cân", "Giờ", "Mã phiếu", "Công ty", "Khách hàng (trên phiếu)", "Biển số", "Lái xe", "Hàng hóa",
	"KL tổng (kg)", "KL bì (kg)", "KL cân tổng (kg)", "Số lồ", "Kg/lồ", "Trừ lồ (kg)", "KL sau trừ lồ (kg)",
	"Đơn giá", "ĐV giá", "Thành tiền gốc", "Tiền lồ", "Thành tiền sau trừ lồ", "Người gửi", "Người duyệt", "Kỳ hạch toán", "Ghi chú"}
var detailWidth = []float64{5, 11, 7, 14, 24, 24, 12, 16, 18, 12, 11, 14, 8, 8, 11, 15, 11, 7, 15, 13, 17, 12, 12, 14, 24}

func writeStatementXLSX(w http.ResponseWriter, filename string, from, to time.Time, title string, rows []dayRow, groups []sumRow, total sumRow) error {
	x := excelize.NewFile()
	defer x.Close()
	used := map[string]bool{}
	hdr, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, Fill: excelize.Fill{Type: "pattern", Color: []string{"#B8F5D0"}, Pattern: 1},
		Alignment: &excelize.Alignment{WrapText: true, Vertical: "center", Horizontal: "center"},
		Border:    []excelize.Border{{Type: "left", Color: "999999", Style: 1}, {Type: "right", Color: "999999", Style: 1}, {Type: "top", Color: "999999", Style: 1}, {Type: "bottom", Color: "999999", Style: 1}}})
	ttl, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true, Size: 14}})
	money, _ := x.NewStyle(&excelize.Style{CustomNumFmt: strPtr("#,##0")})
	kg, _ := x.NewStyle(&excelize.Style{CustomNumFmt: strPtr("#,##0.##")})
	boldMoney, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, CustomNumFmt: strPtr("#,##0"), Fill: excelize.Fill{Type: "pattern", Color: []string{"#F2F2F2"}, Pattern: 1}})
	boldKg, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, CustomNumFmt: strPtr("#,##0.##"), Fill: excelize.Fill{Type: "pattern", Color: []string{"#F2F2F2"}, Pattern: 1}})
	bold, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, Fill: excelize.Fill{Type: "pattern", Color: []string{"#F2F2F2"}, Pattern: 1}})
	period := fmt.Sprintf("Từ %s đến %s", from.Format("02/01/2006"), to.Format("02/01/2006"))
	if title != "" {
		period = "Kỳ hạch toán " + title + " · " + period
	}
	cell := func(c, r int) string { s, _ := excelize.CoordinatesToCellName(c, r); return s }

	// --- Tổng hợp ---
	sum := sheetName("Tổng hợp", used)
	x.SetSheetName("Sheet1", sum)
	x.SetCellValue(sum, "A1", "BẢNG TỔNG HỢP PHIẾU CÂN THEO CÔNG TY")
	x.SetCellStyle(sum, "A1", "A1", ttl)
	x.SetCellValue(sum, "A2", period)
	sh := []string{"Công ty", "Số phiếu", "KL cân tổng (kg)", "Trừ lồ (kg)", "KL sau trừ lồ (kg)", "Thành tiền gốc", "Tiền lồ", "Thành tiền sau trừ lồ"}
	for i, h := range sh {
		x.SetCellValue(sum, cell(i+1, 4), h)
		col, _ := excelize.ColumnNumberToName(i + 1)
		x.SetColWidth(sum, col, col, []float64{32, 10, 16, 14, 18, 18, 15, 20}[i])
	}
	x.SetCellStyle(sum, "A4", cell(len(sh), 4), hdr)
	sumLine := func(r int, g sumRow, b bool) {
		vals := []any{g.PartnerName, g.Tickets, g.NetKg, g.LoKg, g.NetAfterKg, g.Amount, g.LoAmount, g.AmountAfter}
		for i, v := range vals {
			x.SetCellValue(sum, cell(i+1, r), v)
		}
		if b {
			x.SetCellStyle(sum, cell(1, r), cell(2, r), bold)
			x.SetCellStyle(sum, cell(3, r), cell(5, r), boldKg)
			x.SetCellStyle(sum, cell(6, r), cell(8, r), boldMoney)
		} else {
			x.SetCellStyle(sum, cell(3, r), cell(5, r), kg)
			x.SetCellStyle(sum, cell(6, r), cell(8, r), money)
		}
	}
	for i, g := range groups {
		sumLine(5+i, g, false)
	}
	sumLine(5+len(groups), total, true)

	// --- Chi tiết + từng công ty ---
	writeDetail := func(sheet string, list []dayRow, withSubtotal bool) {
		x.SetCellValue(sheet, "A1", "BẢNG KÊ CHI TIẾT PHIẾU CÂN")
		x.SetCellStyle(sheet, "A1", "A1", ttl)
		x.SetCellValue(sheet, "A2", period)
		for i, h := range detailHeader {
			x.SetCellValue(sheet, cell(i+1, 4), h)
			col, _ := excelize.ColumnNumberToName(i + 1)
			x.SetColWidth(sheet, col, col, detailWidth[i])
		}
		x.SetCellStyle(sheet, "A4", cell(len(detailHeader), 4), hdr)
		x.SetRowHeight(sheet, 4, 32)
		x.SetPanes(sheet, &excelize.Panes{Freeze: true, YSplit: 4, XSplit: 4, TopLeftCell: "E5", ActivePane: "bottomRight"})
		r := 5
		stt := 0
		var grp sumRow
		cur := ""
		subtotal := func(g sumRow, label string) {
			x.SetCellValue(sheet, cell(1, r), label)
			x.MergeCell(sheet, cell(1, r), cell(9, r))
			for c, v := range map[int]float64{12: g.NetKg, 15: g.LoKg, 16: g.NetAfterKg, 19: g.Amount, 20: g.LoAmount, 21: g.AmountAfter} {
				x.SetCellValue(sheet, cell(c, r), v)
			}
			x.SetCellStyle(sheet, cell(1, r), cell(11, r), bold)
			x.SetCellStyle(sheet, cell(12, r), cell(16, r), boldKg)
			x.SetCellStyle(sheet, cell(17, r), cell(len(detailHeader), r), boldMoney)
			r++
		}
		for _, d := range list {
			name := "(chưa gán công ty)"
			if d.PartnerName != nil {
				name = *d.PartnerName
			}
			if withSubtotal && name != cur && stt > 0 {
				subtotal(grp, fmt.Sprintf("Cộng %s (%d phiếu)", cur, grp.Tickets))
				grp = sumRow{}
			}
			cur = name
			stt++
			wt := d.CreatedAt
			if d.WeighTime != nil {
				wt = *d.WeighTime
			}
			wt = wt.In(platform.VN)
			pu := "đ/tấn"
			if d.PriceUnit == "KG" {
				pu = "đ/kg"
			}
			vals := []any{stt, wt.Format("02/01/2006"), wt.Format("15:04"), deref(d.TicketNo), name, deref(d.Customer), deref(d.VehiclePlate), deref(d.DriverName),
				deref(d.GoodsName), nz(d.GrossKg), nz(d.TareKg), nz(d.NetKg), nz(d.LoCount), nz(d.LoKgEach), nz(d.LoKg), nz(d.NetAfterKg),
				nz(d.UnitPrice), pu, nz(d.Amount), nz(d.LoAmount), nz(d.AmountAfter), deref(d.UploadedBy), deref(d.ConfirmedBy), deref(d.SettlementCode), deref(d.Note)}
			for i, v := range vals {
				x.SetCellValue(sheet, cell(i+1, r), v)
			}
			x.SetCellStyle(sheet, cell(10, r), cell(16, r), kg)
			x.SetCellStyle(sheet, cell(17, r), cell(17, r), money)
			x.SetCellStyle(sheet, cell(19, r), cell(21, r), money)
			r++
			grp.Tickets++
			grp.NetKg += f0(d.NetKg)
			grp.LoKg += f0(d.LoKg)
			grp.NetAfterKg += f0(d.NetAfterKg)
			grp.Amount += f0(d.Amount)
			grp.LoAmount += f0(d.LoAmount)
			grp.AmountAfter += f0(d.AmountAfter)
		}
		if withSubtotal && stt > 0 {
			subtotal(grp, fmt.Sprintf("Cộng %s (%d phiếu)", cur, grp.Tickets))
		}
		_, t := summarize(list)
		subtotal(t, fmt.Sprintf("TỔNG CỘNG (%d phiếu)", t.Tickets))
		x.AutoFilter(sheet, "A4:"+cell(len(detailHeader), 4), nil)
	}
	det := sheetName("Chi tiết", used)
	x.NewSheet(det)
	writeDetail(det, rows, true)
	// mỗi công ty một sheet để gửi đối chiếu
	byPartner := map[string][]dayRow{}
	order := []string{}
	for _, d := range rows {
		name := "(chưa gán công ty)"
		if d.PartnerName != nil {
			name = *d.PartnerName
		}
		if _, ok := byPartner[name]; !ok {
			order = append(order, name)
		}
		byPartner[name] = append(byPartner[name], d)
	}
	for _, name := range order {
		sn := sheetName(name, used)
		x.NewSheet(sn)
		writeDetail(sn, byPartner[name], false)
	}
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, filename, url.PathEscape(filename)))
	return x.Write(w)
}

func strPtr(s string) *string { return &s }

// nz: ô trống thay vì 0 khi không có số.
func nz(p *float64) any {
	if p == nil {
		return ""
	}
	return *p
}
