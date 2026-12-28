// Package loading: 14xx bốc xếp theo chuyến — chuyến hàng, đơn giá, chia tiền, tổng hợp, chi trả.
package loading

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct{ DB *pgxpool.Pool }

func (s *Service) Routes(r chi.Router) {
	r.Get("/loading/trips", platform.H(s.list))
	r.Post("/loading/trips", platform.H(s.create))
	r.Get("/loading/trips/{id}", platform.H(s.get))
	r.Put("/loading/trips/{id}", platform.H(s.update))
	r.Delete("/loading/trips/{id}", platform.H(s.delete))
	r.Post("/loading/trips/{id}/confirm", platform.H(s.confirm))
	r.Post("/loading/trips/{id}/cancel", platform.H(s.cancel))
	r.Post("/loading/split-preview", platform.H(s.splitPreview))
	r.Get("/loading/rates/lookup", platform.H(s.rateLookup))
	r.Get("/loading/summary", platform.H(s.summary))
	r.Get("/loading/unpaid", platform.H(s.unpaid))
	r.Get("/loading/payments", platform.H(s.payments))
	r.Post("/loading/payments", platform.H(s.pay))
}

// ===== Chia tiền (có unit test) =====

// Split chia total cho n người theo tỷ lệ (EQUAL: bỏ qua tỷ lệ), làm tròn đến roundTo, phần lẻ dồn cho người đầu danh sách.
// Tổng các phần luôn bằng total.
func Split(total float64, ratios []float64, method string, roundTo float64) []float64 {
	n := len(ratios)
	out := make([]float64, n)
	if n == 0 {
		return out
	}
	if roundTo <= 0 {
		roundTo = 1
	}
	weights := make([]float64, n)
	sum := 0.0
	for i, r := range ratios {
		w := 1.0
		if method == "RATIO" {
			w = r
			if w < 0 {
				w = 0
			}
		}
		weights[i] = w
		sum += w
	}
	if sum == 0 {
		for i := range weights {
			weights[i] = 1
		}
		sum = float64(n)
	}
	allocated := 0.0
	for i := 1; i < n; i++ {
		v := math.Floor(total*weights[i]/sum/roundTo) * roundTo
		out[i] = v
		allocated += v
	}
	out[0] = total - allocated
	return out
}

type worker struct {
	EmployeeID int64   `json:"employee_id"`
	Ratio      float64 `json:"ratio"`
}

type tripInput struct {
	TripDate     string   `json:"trip_date"`
	Direction    string   `json:"direction"`
	VehiclePlate string   `json:"vehicle_plate"`
	DriverName   string   `json:"driver_name"`
	CargoTypeID  *int64   `json:"cargo_type_id"`
	Quantity     float64  `json:"quantity"`
	Unit         string   `json:"unit"`
	UnitPrice    *float64 `json:"unit_price"`
	OverrideNote string   `json:"price_override_reason"`
	SplitMethod  string   `json:"split_method"`
	PayMethod    string   `json:"pay_method"`
	Workers      []worker `json:"workers"`
	VTTicketID   *int64   `json:"vt_ticket_id"`
	WMSDocNo     string   `json:"wms_doc_no"`
	Note         string   `json:"note"`
}

// RateLookup trả đơn giá hiệu lực.
func RateLookup(ctx context.Context, q platform.Querier, cargo int64, dir, unit string, d time.Time) (int64, float64, error) {
	var id int64
	var price float64
	err := q.QueryRow(ctx, `SELECT id, unit_price::float8 FROM ld_rate WHERE deleted_at IS NULL AND cargo_type_id = $1 AND direction = $2 AND unit = $3
		AND effective_from <= $4 AND (effective_to IS NULL OR effective_to >= $4) ORDER BY effective_from DESC LIMIT 1`, cargo, dir, unit, d).Scan(&id, &price)
	return id, price, err
}

func (s *Service) rateLookup(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1401", rbac.View); err != nil {
		return err
	}
	q := r.URL.Query()
	cargo, _ := strconv.ParseInt(q.Get("cargo"), 10, 64)
	d, err := platform.QDate(r, "date", platform.Today())
	if err != nil {
		return err
	}
	id, price, err := RateLookup(r.Context(), s.DB, cargo, q.Get("dir"), q.Get("unit"), d)
	if err == pgx.ErrNoRows {
		platform.OK(w, map[string]any{"rate_id": nil, "unit_price": nil})
		return nil
	}
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"rate_id": id, "unit_price": price})
	return nil
}

func (s *Service) prepare(ctx context.Context, p *rbac.Principal, in *tripInput) (time.Time, *int64, float64, float64, []float64, error) {
	var zero time.Time
	d, err := platform.ParseDate(in.TripDate)
	if err != nil {
		return zero, nil, 0, 0, nil, err
	}
	if in.Direction != "IN" && in.Direction != "OUT" {
		return zero, nil, 0, 0, nil, platform.BadRequest("Chiều phải là Nhập hoặc Xuất")
	}
	if in.Unit != "TON" && in.Unit != "PACKAGE" && in.Unit != "TRIP" {
		return zero, nil, 0, 0, nil, platform.BadRequest("Đơn vị không hợp lệ")
	}
	if in.Quantity <= 0 {
		return zero, nil, 0, 0, nil, platform.BadRequest("Khối lượng phải lớn hơn 0")
	}
	if in.SplitMethod == "" {
		in.SplitMethod = "EQUAL"
	}
	if in.PayMethod == "" {
		in.PayMethod = "PAYROLL"
		if !p.ModuleOn("16") {
			in.PayMethod = "CASH"
		}
	}
	if len(in.Workers) == 0 {
		return zero, nil, 0, 0, nil, platform.BadRequest("Cần chọn đội bốc xếp")
	}
	seen := map[int64]bool{}
	for _, wk := range in.Workers {
		if seen[wk.EmployeeID] {
			return zero, nil, 0, 0, nil, platform.BadRequest("Người bốc xếp bị trùng")
		}
		seen[wk.EmployeeID] = true
		if in.SplitMethod == "RATIO" && wk.Ratio <= 0 {
			return zero, nil, 0, 0, nil, platform.BadRequest("Tỷ lệ phải lớn hơn 0")
		}
	}
	var rateID *int64
	ratePrice := -1.0
	if in.CargoTypeID != nil {
		if id, pr, err := RateLookup(ctx, s.DB, *in.CargoTypeID, in.Direction, in.Unit, d); err == nil {
			rateID, ratePrice = &id, pr
		}
	}
	price := ratePrice
	if in.UnitPrice != nil && (ratePrice < 0 || *in.UnitPrice != ratePrice) {
		if ratePrice >= 0 {
			if !p.Can("1401", rbac.Edit) {
				return zero, nil, 0, 0, nil, platform.Forbidden("Không có quyền sửa đơn giá")
			}
			if strings.TrimSpace(in.OverrideNote) == "" {
				return zero, nil, 0, 0, nil, platform.BadRequest("Sửa đơn giá khác bảng giá phải ghi lý do")
			}
		}
		price = *in.UnitPrice
	} else {
		in.OverrideNote = ""
	}
	if price < 0 {
		return zero, nil, 0, 0, nil, platform.BadRequest("Chưa có đơn giá cho loại hàng / chiều / đơn vị này — nhập đơn giá và lý do")
	}
	roundTo := platform.ParamFloat(ctx, s.DB, "LD_ROUND_TO", 1000)
	amount := math.Round(in.Quantity * price)
	ratios := make([]float64, len(in.Workers))
	for i, wk := range in.Workers {
		ratios[i] = wk.Ratio
		if ratios[i] <= 0 {
			ratios[i] = 1
		}
	}
	return d, rateID, price, amount, Split(amount, ratios, in.SplitMethod, roundTo), nil
}

func (s *Service) splitPreview(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1401", rbac.View); err != nil {
		return err
	}
	var in tripInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	_, rateID, price, amount, parts, err := s.prepare(r.Context(), p, &in)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"rate_id": rateID, "unit_price": price, "amount": amount, "parts": parts})
	return nil
}

func (s *Service) writeWorkers(ctx context.Context, tx pgx.Tx, tripID int64, in *tripInput, parts []float64) error {
	if _, err := tx.Exec(ctx, `DELETE FROM ld_trip_worker WHERE trip_id = $1`, tripID); err != nil {
		return err
	}
	for i, wk := range in.Workers {
		ratio := wk.Ratio
		if ratio <= 0 {
			ratio = 1
		}
		if _, err := tx.Exec(ctx, `INSERT INTO ld_trip_worker (trip_id, employee_id, ratio, amount) VALUES ($1,$2,$3,$4)`,
			tripID, wk.EmployeeID, ratio, parts[i]); err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) create(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.Add); err != nil {
		return err
	}
	var in tripInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	d, rateID, price, amount, parts, err := s.prepare(ctx, p, &in)
	if err != nil {
		return err
	}
	if in.PayMethod == "PAYROLL" && !p.ModuleOn("16") {
		return platform.BadRequest("Phân hệ Lương đang tắt — chọn trả tiền mặt")
	}
	var id int64
	var no string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var err error
		if no, err = platform.NextNo(ctx, tx, "BX", d); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `INSERT INTO ld_trip (trip_no, trip_date, direction, vehicle_plate, driver_name, cargo_type_id, quantity, unit, rate_id,
			unit_price, price_override_reason, amount, split_method, pay_method, vt_ticket_id, wms_doc_no, note, created_by)
			VALUES ($1,$2,$3,NULLIF($4,''),NULLIF($5,''),$6,$7,$8,$9,$10,NULLIF($11,''),$12,$13,$14,$15,NULLIF($16,''),NULLIF($17,''),$18) RETURNING id`,
			no, d, in.Direction, strings.ToUpper(strings.TrimSpace(in.VehiclePlate)), in.DriverName, in.CargoTypeID, in.Quantity, in.Unit, rateID,
			price, in.OverrideNote, amount, in.SplitMethod, in.PayMethod, in.VTTicketID, in.WMSDocNo, in.Note, p.UserID).Scan(&id); err != nil {
			return err
		}
		if in.VTTicketID != nil {
			ct, err := tx.Exec(ctx, `UPDATE vt_ticket SET ld_trip_id = $1 WHERE id = $2 AND ld_trip_id IS NULL AND status = 'CONFIRMED'`, id, *in.VTTicketID)
			if err != nil {
				return err
			}
			if ct.RowsAffected() == 0 {
				return platform.Conflict("Phiếu cân đã được nối chuyến khác hoặc chưa xác nhận")
			}
		}
		return s.writeWorkers(ctx, tx, id, &in, parts)
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1401", "INSERT", "ld_trip", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"id": id, "trip_no": no})
	return nil
}

func (s *Service) tripStatus(ctx context.Context, q platform.Querier, id int64) (string, error) {
	var st string
	err := q.QueryRow(ctx, `SELECT status FROM ld_trip WHERE id = $1 AND deleted_at IS NULL`, id).Scan(&st)
	return st, err
}

func (s *Service) update(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in tripInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	d, rateID, price, amount, parts, err := s.prepare(ctx, p, &in)
	if err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		st, err := s.tripStatus(ctx, tx, id)
		if err != nil {
			return err
		}
		if st != "DRAFT" {
			return platform.BadRequest("Chỉ sửa được chuyến ở trạng thái Nháp")
		}
		if _, err := tx.Exec(ctx, `UPDATE ld_trip SET trip_date=$2, direction=$3, vehicle_plate=NULLIF($4,''), driver_name=NULLIF($5,''), cargo_type_id=$6,
			quantity=$7, unit=$8, rate_id=$9, unit_price=$10, price_override_reason=NULLIF($11,''), amount=$12, split_method=$13, pay_method=$14,
			wms_doc_no=NULLIF($15,''), note=NULLIF($16,''), updated_at=now(), updated_by=$17 WHERE id=$1`,
			id, d, in.Direction, strings.ToUpper(strings.TrimSpace(in.VehiclePlate)), in.DriverName, in.CargoTypeID, in.Quantity, in.Unit, rateID,
			price, in.OverrideNote, amount, in.SplitMethod, in.PayMethod, in.WMSDocNo, in.Note, p.UserID); err != nil {
			return err
		}
		return s.writeWorkers(ctx, tx, id, &in, parts)
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1401", "UPDATE", "ld_trip", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) delete(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	st, err := s.tripStatus(ctx, s.DB, id)
	if err != nil {
		return err
	}
	if st != "DRAFT" {
		return platform.BadRequest("Chỉ xóa được chuyến Nháp")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE vt_ticket SET ld_trip_id = NULL WHERE ld_trip_id = $1`, id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE ld_trip SET deleted_at = now(), deleted_by = $2 WHERE id = $1`, id, p.UserID)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1401", "DELETE", "ld_trip", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) confirm(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ct, err := s.DB.Exec(ctx, `UPDATE ld_trip SET status = 'CONFIRMED', confirmed_by = $2, confirmed_at = now() WHERE id = $1 AND status = 'DRAFT' AND deleted_at IS NULL`, id, p.UserID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return platform.BadRequest("Chuyến không ở trạng thái Nháp")
	}
	platform.Audit(ctx, s.DB, p.UserID, "1401", "CONFIRM", "ld_trip", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) cancel(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var paid int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM ld_trip_worker WHERE trip_id = $1 AND (paid_status = 'PAID' OR payment_id IS NOT NULL OR payroll_line_id IS NOT NULL)`, id).Scan(&paid); err != nil {
			return err
		}
		if paid > 0 {
			return platform.BadRequest("Chuyến đã có người được trả tiền, không hủy được")
		}
		ct, err := tx.Exec(ctx, `UPDATE ld_trip SET status = 'CANCEL', updated_at = now(), updated_by = $2 WHERE id = $1 AND status IN ('DRAFT','CONFIRMED')`, id, p.UserID)
		if err != nil {
			return err
		}
		if ct.RowsAffected() == 0 {
			return platform.BadRequest("Không hủy được chuyến ở trạng thái hiện tại")
		}
		_, err = tx.Exec(ctx, `UPDATE vt_ticket SET ld_trip_id = NULL WHERE ld_trip_id = $1`, id)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1401", "CANCEL", "ld_trip", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// scopeTrip: MANAGER phạm vi DEPT chỉ thấy chuyến có người trong phòng ban hoặc do mình tạo.
func (s *Service) scopeTrip(ctx context.Context, p *rbac.Principal, args *[]any) string {
	if p.Scope("1401") == "ALL" {
		return "TRUE"
	}
	*args = append(*args, p.UserID)
	n := len(*args)
	inner := p.ScopeSQL(ctx, s.DB, "1401", "xw.employee_id", "xe.dept_id", args)
	return fmt.Sprintf("(t.created_by = $%d OR EXISTS (SELECT 1 FROM ld_trip_worker xw JOIN hr_employee xe ON xe.id = xw.employee_id WHERE xw.trip_id = t.id AND %s))", n, inner)
}

func (s *Service) list(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.View); err != nil {
		return err
	}
	q := r.URL.Query()
	args := []any{}
	where := []string{"t.deleted_at IS NULL", s.scopeTrip(ctx, p, &args)}
	if v := q.Get("from"); v != "" {
		args = append(args, v)
		where = append(where, "t.trip_date >= $"+strconv.Itoa(len(args))+"::date")
	}
	if v := q.Get("to"); v != "" {
		args = append(args, v)
		where = append(where, "t.trip_date <= $"+strconv.Itoa(len(args))+"::date")
	}
	if v := q.Get("status"); v != "" {
		args = append(args, strings.Split(v, ","))
		where = append(where, "t.status = ANY($"+strconv.Itoa(len(args))+")")
	}
	if v := strings.TrimSpace(q.Get("q")); v != "" {
		args = append(args, "%"+v+"%")
		n := strconv.Itoa(len(args))
		where = append(where, "(t.trip_no ILIKE $"+n+" OR t.vehicle_plate ILIKE $"+n+" OR t.driver_name ILIKE $"+n+")")
	}
	rows, err := s.DB.Query(ctx, `SELECT t.id, t.trip_no, t.trip_date::text, t.direction, COALESCE(t.vehicle_plate,''), COALESCE(t.driver_name,''),
		COALESCE(c.name,''), t.quantity::float8, t.unit, t.unit_price::float8, t.amount::float8, t.split_method, t.pay_method, t.status,
		(SELECT count(*) FROM ld_trip_worker w WHERE w.trip_id = t.id), COALESCE(vt.ticket_no,''), t.price_override_reason IS NOT NULL
		FROM ld_trip t LEFT JOIN ld_cargo_type c ON c.id = t.cargo_type_id LEFT JOIN vt_ticket vt ON vt.id = t.vt_ticket_id
		WHERE `+strings.Join(where, " AND ")+` ORDER BY t.trip_date DESC, t.id DESC LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var no, d, dir, plate, driver, cargo, unit, sm, pm, st, ticket string
		var qty, price, amount float64
		var n int
		var override bool
		if err := rows.Scan(&id, &no, &d, &dir, &plate, &driver, &cargo, &qty, &unit, &price, &amount, &sm, &pm, &st, &n, &ticket, &override); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "trip_no": no, "trip_date": d, "direction": dir, "vehicle_plate": plate, "driver_name": driver,
			"cargo_name": cargo, "quantity": qty, "unit": unit, "unit_price": price, "amount": amount, "split_method": sm, "pay_method": pm,
			"status": st, "worker_count": n, "ticket_no": ticket, "price_overridden": override})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) get(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	args := []any{id}
	cond := s.scopeTrip(ctx, p, &args)
	var t struct {
		ID           int64            `json:"id"`
		TripNo       string           `json:"trip_no"`
		TripDate     string           `json:"trip_date"`
		Direction    string           `json:"direction"`
		VehiclePlate *string          `json:"vehicle_plate"`
		DriverName   *string          `json:"driver_name"`
		CargoTypeID  *int64           `json:"cargo_type_id"`
		CargoName    *string          `json:"cargo_name"`
		Quantity     float64          `json:"quantity"`
		Unit         string           `json:"unit"`
		RateID       *int64           `json:"rate_id"`
		UnitPrice    float64          `json:"unit_price"`
		OverrideNote *string          `json:"price_override_reason"`
		Amount       float64          `json:"amount"`
		SplitMethod  string           `json:"split_method"`
		PayMethod    string           `json:"pay_method"`
		VTTicketID   *int64           `json:"vt_ticket_id"`
		TicketNo     *string          `json:"ticket_no"`
		WMSDocNo     *string          `json:"wms_doc_no"`
		Status       string           `json:"status"`
		Note         *string          `json:"note"`
		ConfirmedBy  *string          `json:"confirmed_by"`
		ConfirmedAt  *time.Time       `json:"confirmed_at"`
		Workers      []map[string]any `json:"workers"`
	}
	err = s.DB.QueryRow(ctx, `SELECT t.id, t.trip_no, t.trip_date::text, t.direction, t.vehicle_plate, t.driver_name, t.cargo_type_id, c.name,
		t.quantity::float8, t.unit, t.rate_id, t.unit_price::float8, t.price_override_reason, t.amount::float8, t.split_method, t.pay_method,
		t.vt_ticket_id, vt.ticket_no, t.wms_doc_no, t.status, t.note, u.username, t.confirmed_at
		FROM ld_trip t LEFT JOIN ld_cargo_type c ON c.id = t.cargo_type_id LEFT JOIN vt_ticket vt ON vt.id = t.vt_ticket_id
		LEFT JOIN sys_user u ON u.id = t.confirmed_by
		WHERE t.id = $1 AND t.deleted_at IS NULL AND `+cond, args...).Scan(&t.ID, &t.TripNo, &t.TripDate, &t.Direction, &t.VehiclePlate, &t.DriverName,
		&t.CargoTypeID, &t.CargoName, &t.Quantity, &t.Unit, &t.RateID, &t.UnitPrice, &t.OverrideNote, &t.Amount, &t.SplitMethod, &t.PayMethod,
		&t.VTTicketID, &t.TicketNo, &t.WMSDocNo, &t.Status, &t.Note, &t.ConfirmedBy, &t.ConfirmedAt)
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(ctx, `SELECT w.id, w.employee_id, e.emp_code, e.full_name, w.ratio::float8, w.amount::float8, w.paid_status, p.pay_no, w.payroll_line_id
		FROM ld_trip_worker w JOIN hr_employee e ON e.id = w.employee_id LEFT JOIN ld_payment p ON p.id = w.payment_id WHERE w.trip_id = $1 ORDER BY w.id`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	t.Workers = []map[string]any{}
	for rows.Next() {
		var wid, eid int64
		var code, name, ps string
		var ratio, amount float64
		var payNo *string
		var pl *int64
		if err := rows.Scan(&wid, &eid, &code, &name, &ratio, &amount, &ps, &payNo, &pl); err != nil {
			return err
		}
		t.Workers = append(t.Workers, map[string]any{"id": wid, "employee_id": eid, "emp_code": code, "full_name": name, "ratio": ratio,
			"amount": amount, "paid_status": ps, "pay_no": payNo, "via_payroll": pl != nil})
	}
	platform.OK(w, t)
	return nil
}

// ===== Tổng hợp & chi trả =====

func periodRange(r *http.Request) (time.Time, time.Time, error) {
	q := r.URL.Query()
	if per := q.Get("period"); per != "" {
		t, err := platform.ValidPeriod(per)
		return t, t.AddDate(0, 1, -1), err
	}
	today := platform.Today()
	from, err := platform.QDate(r, "from", time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, platform.VN))
	if err != nil {
		return from, from, err
	}
	to, err := platform.QDate(r, "to", from.AddDate(0, 1, -1))
	return from, to, err
}

func (s *Service) summary(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1403", rbac.View); err != nil {
		return err
	}
	from, to, err := periodRange(r)
	if err != nil {
		return err
	}
	args := []any{from, to}
	cond := p.ScopeSQL(ctx, s.DB, "1403", "e.id", "e.dept_id", &args)
	rows, err := s.DB.Query(ctx, `SELECT e.id, e.emp_code, e.full_name, count(DISTINCT t.id), COALESCE(sum(t.quantity / NULLIF((SELECT count(*) FROM ld_trip_worker x WHERE x.trip_id = t.id),0)),0)::float8,
		COALESCE(sum(w.amount),0)::float8, COALESCE(sum(w.amount) FILTER (WHERE w.paid_status = 'PAID'),0)::float8,
		COALESCE(sum(w.amount) FILTER (WHERE w.paid_status = 'UNPAID'),0)::float8
		FROM ld_trip_worker w JOIN ld_trip t ON t.id = w.trip_id JOIN hr_employee e ON e.id = w.employee_id
		WHERE t.deleted_at IS NULL AND t.status IN ('CONFIRMED','PAID') AND t.trip_date BETWEEN $1 AND $2 AND `+cond+`
		GROUP BY e.id, e.emp_code, e.full_name ORDER BY e.emp_code`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	lines := [][]any{}
	for rows.Next() {
		var id int64
		var code, name string
		var trips int
		var qty, total, paid, unpaid float64
		if err := rows.Scan(&id, &code, &name, &trips, &qty, &total, &paid, &unpaid); err != nil {
			return err
		}
		out = append(out, map[string]any{"employee_id": id, "emp_code": code, "full_name": name, "trips": trips, "quantity": qty,
			"total": total, "paid": paid, "unpaid": unpaid})
		lines = append(lines, []any{code, name, trips, qty, total, paid, unpaid})
	}
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("1403", rbac.Export); err != nil {
			return err
		}
		return meta.WriteXLSX(w, fmt.Sprintf("Tong-hop-boc-xep-%s-%s.xlsx", from.Format("20060102"), to.Format("20060102")), "Tong hop",
			[]string{"Mã NV", "Họ tên", "Số chuyến", "Khối lượng (chia đầu người)", "Tổng tiền", "Đã trả", "Còn nợ"}, lines, []float64{10, 24, 10, 14, 14, 14, 14})
	}
	platform.OK(w, map[string]any{"from": from.Format("2006-01-02"), "to": to.Format("2006-01-02"), "rows": out})
	return nil
}

// effPay: người thời vụ (1605) không vào bảng lương 1603 nên tiền bốc xếp “vào lương” của họ được chi tiền mặt ở đây.
const effPay = `CASE WHEN EXISTS (SELECT 1 FROM tv_worker x WHERE x.employee_id = w.employee_id) THEN 'CASH' ELSE t.pay_method END`

func (s *Service) unpaid(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1404", rbac.View); err != nil {
		return err
	}
	args := []any{}
	where := []string{"t.deleted_at IS NULL", "t.status = 'CONFIRMED'", "w.paid_status = 'UNPAID'", "w.payroll_line_id IS NULL",
		p.ScopeSQL(ctx, s.DB, "1404", "e.id", "e.dept_id", &args)}
	if e := r.URL.Query().Get("employee_id"); e != "" {
		args = append(args, e)
		where = append(where, "w.employee_id = $"+strconv.Itoa(len(args))+"::bigint")
	}
	if pm := r.URL.Query().Get("pay_method"); pm != "" {
		args = append(args, pm)
		where = append(where, effPay+" = $"+strconv.Itoa(len(args)))
	}
	rows, err := s.DB.Query(ctx, `SELECT w.id, w.employee_id, e.emp_code, e.full_name, t.trip_no, t.trip_date::text, t.direction, COALESCE(c.name,''),
		w.amount::float8, `+effPay+`
		FROM ld_trip_worker w JOIN ld_trip t ON t.id = w.trip_id JOIN hr_employee e ON e.id = w.employee_id
		LEFT JOIN ld_cargo_type c ON c.id = t.cargo_type_id
		WHERE `+strings.Join(where, " AND ")+` ORDER BY e.emp_code, t.trip_date, t.id`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, eid int64
		var code, name, no, d, dir, cargo, pm string
		var amount float64
		if err := rows.Scan(&id, &eid, &code, &name, &no, &d, &dir, &cargo, &amount, &pm); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "employee_id": eid, "emp_code": code, "full_name": name, "trip_no": no, "trip_date": d,
			"direction": dir, "cargo_name": cargo, "amount": amount, "pay_method": pm})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) payments(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1404", rbac.View); err != nil {
		return err
	}
	args := []any{}
	cond := p.ScopeSQL(ctx, s.DB, "1404", "e.id", "e.dept_id", &args)
	rows, err := s.DB.Query(ctx, `SELECT p.id, p.pay_no, e.emp_code, e.full_name, p.total::float8, p.paid_at, COALESCE(u.username,''), COALESCE(p.note,''),
		(SELECT count(*) FROM ld_trip_worker w WHERE w.payment_id = p.id)
		FROM ld_payment p JOIN hr_employee e ON e.id = p.employee_id LEFT JOIN sys_user u ON u.id = p.paid_by
		WHERE `+cond+` ORDER BY p.id DESC LIMIT 200`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var no, code, name, by, note string
		var total float64
		var at time.Time
		var n int
		if err := rows.Scan(&id, &no, &code, &name, &total, &at, &by, &note, &n); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "pay_no": no, "emp_code": code, "full_name": name, "total": total, "paid_at": at, "paid_by": by, "note": note, "lines": n})
	}
	platform.OK(w, out)
	return nil
}

// pay: trả ngay tiền mặt cho 1 người, các dòng chưa trả.
func (s *Service) pay(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1404", rbac.Add) && !p.Can("1404", rbac.Approve) {
		return platform.Forbidden("Không có quyền chi trả")
	}
	var in struct {
		EmployeeID int64   `json:"employee_id"`
		LineIDs    []int64 `json:"worker_line_ids"`
		Note       string  `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if len(in.LineIDs) == 0 {
		return platform.BadRequest("Chưa chọn dòng nào")
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1404", in.EmployeeID) {
		return platform.Forbidden("Nhân viên ngoài phạm vi")
	}
	var id int64
	var no string
	var total float64
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*), COALESCE(sum(w.amount),0)::float8 FROM ld_trip_worker w JOIN ld_trip t ON t.id = w.trip_id
			WHERE w.id = ANY($1) AND w.employee_id = $2 AND w.paid_status = 'UNPAID' AND w.payroll_line_id IS NULL AND w.payment_id IS NULL
			  AND t.status = 'CONFIRMED' AND t.deleted_at IS NULL`, in.LineIDs, in.EmployeeID).Scan(&n, &total); err != nil {
			return err
		}
		if n != len(in.LineIDs) {
			return platform.Conflict("Có dòng đã được trả, chưa xác nhận hoặc không thuộc nhân viên này. Tải lại danh sách.")
		}
		var err error
		if no, err = platform.NextNo(ctx, tx, "PC", time.Now()); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `INSERT INTO ld_payment (pay_no, employee_id, total, paid_by, note) VALUES ($1,$2,$3,$4,NULLIF($5,'')) RETURNING id`,
			no, in.EmployeeID, total, p.UserID, in.Note).Scan(&id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE ld_trip_worker SET paid_status = 'PAID', payment_id = $1 WHERE id = ANY($2)`, id, in.LineIDs); err != nil {
			return err
		}
		return MarkPaidTrips(ctx, tx)
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1404", "PAY", "ld_payment", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"id": id, "pay_no": no, "total": total})
	return nil
}

// MarkPaidTrips chuyển chuyến sang PAID khi mọi dòng đã trả.
func MarkPaidTrips(ctx context.Context, tx pgx.Tx) error {
	_, err := tx.Exec(ctx, `UPDATE ld_trip t SET status = 'PAID' WHERE t.status = 'CONFIRMED'
		AND NOT EXISTS (SELECT 1 FROM ld_trip_worker w WHERE w.trip_id = t.id AND w.paid_status = 'UNPAID')`)
	return err
}
