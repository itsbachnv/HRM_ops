// Package vehicle: 15xx kiểm kê xe hàng — tải ảnh phiếu cân, worker bóc tách, soát & xác nhận, báo cáo.
package vehicle

import (
	"context"
	"encoding/json"
	"log/slog"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/files"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct {
	DB        *pgxpool.Pool
	Files     *files.Service
	Extractor Extractor
	Workers   int
	wake      chan struct{}
}

func (s *Service) Routes(r chi.Router) {
	r.Post("/vehicle/uploads", platform.H(s.upload))
	r.Get("/vehicle/uploads", platform.H(s.uploads))
	r.Post("/vehicle/uploads/{id}/retry", platform.H(s.retry))
	r.Get("/vehicle/tickets", platform.H(s.tickets))
	r.Get("/vehicle/tickets/{id}", platform.H(s.ticket))
	r.Put("/vehicle/tickets/{id}", platform.H(s.save))
	r.Post("/vehicle/tickets/{id}/confirm", platform.H(s.confirm))
	r.Post("/vehicle/tickets/{id}/reject", platform.H(s.reject))
	r.Post("/vehicle/tickets/{id}/create-trip", platform.H(s.createTrip))
	r.Get("/vehicle/report", platform.H(s.report))
}

// ===== Worker =====

// Start chạy pool worker đọc vt_upload QUEUED (FOR UPDATE SKIP LOCKED), không cần hàng đợi ngoài.
func (s *Service) Start(ctx context.Context) {
	s.wake = make(chan struct{}, 16)
	// phục hồi việc dang dở khi khởi động lại
	_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'QUEUED' WHERE status = 'EXTRACTING'`)
	n := s.Workers
	if n <= 0 {
		n = 2
	}
	for i := 0; i < n; i++ {
		go s.loop(ctx)
	}
}

func (s *Service) Wake() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}

func (s *Service) loop(ctx context.Context) {
	t := time.NewTicker(3 * time.Second)
	defer t.Stop()
	for {
		for s.processOne(ctx) {
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		case <-s.wake:
		}
	}
}

const maxAttempts = 3

func (s *Service) processOne(ctx context.Context) bool {
	var id, fileID int64
	var attempts int
	err := s.DB.QueryRow(ctx, `UPDATE vt_upload SET status = 'EXTRACTING', attempts = attempts + 1
		WHERE id = (SELECT id FROM vt_upload WHERE status = 'QUEUED' ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
		RETURNING id, file_id, attempts`).Scan(&id, &fileID, &attempts)
	if err != nil {
		return false
	}
	img, mime, err := s.Files.Read(ctx, fileID)
	var ex *TicketExtract
	if err == nil {
		cctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
		ex, err = s.Extractor.Extract(cctx, img, mime)
		cancel()
	}
	if err != nil {
		slog.Warn("bóc tách lỗi", "upload", id, "attempt", attempts, "err", err)
		if attempts < maxAttempts {
			_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'QUEUED', error = $2 WHERE id = $1`, id, err.Error())
			return true
		}
		// Hết lượt thử: FAILED + tạo phiếu trống để nhập tay
		_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'FAILED', error = $2, processed_at = now() WHERE id = $1`, id, err.Error())
		_ = s.createTicket(ctx, id, &TicketExtract{Fields: map[string]FieldValue{}, PriceUnit: "TON"})
		return true
	}
	if err := s.createTicket(ctx, id, ex); err != nil {
		slog.Error("tạo phiếu lỗi", "upload", id, "err", err)
		_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'FAILED', error = $2, processed_at = now() WHERE id = $1`, id, err.Error())
		return true
	}
	var rawJSON any
	if len(ex.Raw) > 0 {
		rawJSON = string(ex.Raw)
	}
	_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'REVIEW', model = $2, raw_json = $3::jsonb, error = NULL, processed_at = now() WHERE id = $1`,
		id, ex.Model, rawJSON)
	return true
}

func (s *Service) createTicket(ctx context.Context, uploadID int64, ex *TicketExtract) error {
	t, conf := ToTicket(ex)
	issues := s.issues(ctx, 0, t)
	cj, _ := json.Marshal(conf)
	ij, _ := json.Marshal(issues)
	_, err := s.DB.Exec(ctx, `INSERT INTO vt_ticket (upload_id, ticket_no, weigh_time, vehicle_plate, driver_name, customer, goods_name,
		gross_kg, tare_kg, net_kg, unit_price, price_unit, amount, confidence, issues, touched)
		SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,'[]'::jsonb
		WHERE NOT EXISTS (SELECT 1 FROM vt_ticket WHERE upload_id = $1)`,
		uploadID, t.TicketNo, t.WeighTime, t.VehiclePlate, t.DriverName, t.Customer, t.GoodsName,
		t.GrossKg, t.TareKg, t.NetKg, t.UnitPrice, t.PriceUnit, t.Amount, string(cj), string(ij))
	return err
}

// issues: quy tắc thuần + kiểm tra trùng trong DB.
func (s *Service) issues(ctx context.Context, ticketID int64, t *Ticket) []Issue {
	maxAge := int(platform.ParamFloat(ctx, s.DB, "VT_MAX_AGE_DAYS", 30))
	out := Check(t, time.Now(), maxAge)
	if t.TicketNo != nil && *t.TicketNo != "" {
		var dup bool
		_ = s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM vt_ticket WHERE ticket_no = $1 AND status = 'CONFIRMED' AND deleted_at IS NULL AND id <> $2)`,
			*t.TicketNo, ticketID).Scan(&dup)
		if dup {
			out = append(out, Issue{Field: "ticket_no", Rule: "DUPLICATE", Message: "Mã phiếu cân đã có trong hệ thống", Hard: true})
		}
	}
	if t.VehiclePlate != nil && t.WeighTime != nil {
		var near *string
		_ = s.DB.QueryRow(ctx, `SELECT ticket_no FROM vt_ticket WHERE vehicle_plate = $1 AND id <> $2 AND deleted_at IS NULL AND status <> 'REJECTED'
			AND weigh_time BETWEEN $3::timestamptz - interval '10 minutes' AND $3::timestamptz + interval '10 minutes' LIMIT 1`,
			*t.VehiclePlate, ticketID, *t.WeighTime).Scan(&near)
		if near != nil {
			out = append(out, Issue{Field: "vehicle_plate", Rule: "NEAR_DUPLICATE", Message: "Cùng biển số, giờ cân gần (±10 phút) với phiếu " + *near})
		}
	}
	if out == nil {
		out = []Issue{}
	}
	return out
}

// ===== API =====

func (s *Service) upload(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1501", rbac.Add); err != nil {
		return err
	}
	if err := r.ParseMultipartForm(128 << 20); err != nil {
		return platform.BadRequest("Không đọc được file")
	}
	source := r.FormValue("source")
	if source != "MOBILE" {
		source = "WEB"
	}
	out := []map[string]any{}
	for _, fhs := range r.MultipartForm.File {
		for _, fh := range fhs {
			st, _, err := s.Files.Save(ctx, fh, p.UserID)
			if err != nil {
				return err
			}
			if !strings.HasPrefix(st.Mime, "image/") {
				return platform.BadRequest("File %s không phải ảnh", fh.Filename)
			}
			var id int64
			if err := s.DB.QueryRow(ctx, `INSERT INTO vt_upload (file_id, source, uploaded_by) VALUES ($1,$2,$3) RETURNING id`, st.ID, source, p.UserID).Scan(&id); err != nil {
				return err
			}
			out = append(out, map[string]any{"id": id, "file_id": st.ID, "name": st.Name})
		}
	}
	if len(out) == 0 {
		return platform.BadRequest("Chưa chọn ảnh")
	}
	s.Wake()
	platform.Audit(ctx, s.DB, p.UserID, "1501", "UPLOAD", "vt_upload", "", nil, map[string]any{"count": len(out)}, platform.ClientIP(r))
	platform.JSON(w, 201, out)
	return nil
}

func (s *Service) uploads(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1501", rbac.View); err != nil {
		return err
	}
	args := []any{}
	where := "TRUE"
	if st := r.URL.Query().Get("status"); st != "" {
		args = append(args, strings.Split(st, ","))
		where = "u.status = ANY($1)"
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id, u.file_id, f.name, u.source, u.status, u.attempts, COALESCE(u.model,''), COALESCE(u.error,''),
		u.created_at, u.processed_at, COALESCE(us.username,''), t.id, t.status, t.ticket_no
		FROM vt_upload u JOIN sys_file f ON f.id = u.file_id LEFT JOIN sys_user us ON us.id = u.uploaded_by
		LEFT JOIN vt_ticket t ON t.upload_id = u.id AND t.deleted_at IS NULL
		WHERE `+where+` ORDER BY u.id DESC LIMIT 200`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, fid int64
		var name, src, st, model, er, by string
		var att int
		var created time.Time
		var processed *time.Time
		var tid *int64
		var tst, tno *string
		var nm *string
		if err := rows.Scan(&id, &fid, &nm, &src, &st, &att, &model, &er, &created, &processed, &by, &tid, &tst, &tno); err != nil {
			return err
		}
		if nm != nil {
			name = *nm
		}
		out = append(out, map[string]any{"id": id, "file_id": fid, "name": name, "source": src, "status": st, "attempts": att, "model": model,
			"error": er, "created_at": created, "processed_at": processed, "uploaded_by": by, "ticket_id": tid, "ticket_status": tst, "ticket_no": tno})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) retry(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1501", rbac.Add); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ct, err := s.DB.Exec(r.Context(), `UPDATE vt_upload u SET status = 'QUEUED', attempts = 0, error = NULL WHERE id = $1 AND status = 'FAILED'
		AND NOT EXISTS (SELECT 1 FROM vt_ticket t WHERE t.upload_id = u.id AND t.status <> 'REVIEW')`, id)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return platform.BadRequest("Chỉ thử lại được ảnh bóc tách lỗi")
	}
	_, _ = s.DB.Exec(r.Context(), `DELETE FROM vt_ticket WHERE upload_id = $1 AND status = 'REVIEW'`, id)
	s.Wake()
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) tickets(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1502", rbac.View); err != nil {
		return err
	}
	st := r.URL.Query().Get("status")
	if st == "" {
		st = "REVIEW"
	}
	rows, err := s.DB.Query(r.Context(), `SELECT t.id, COALESCE(t.ticket_no,''), COALESCE(t.vehicle_plate,''), t.weigh_time, t.status, t.created_at,
		jsonb_array_length(COALESCE(t.issues,'[]'::jsonb)), u.status
		FROM vt_ticket t LEFT JOIN vt_upload u ON u.id = t.upload_id
		WHERE t.deleted_at IS NULL AND t.status = ANY($1) ORDER BY t.id DESC LIMIT 300`, strings.Split(st, ","))
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var no, plate, status string
		var wt *time.Time
		var created time.Time
		var nIssues int
		var ust *string
		if err := rows.Scan(&id, &no, &plate, &wt, &status, &created, &nIssues, &ust); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "ticket_no": no, "vehicle_plate": plate, "weigh_time": wt, "status": status,
			"created_at": created, "issue_count": nIssues, "upload_status": ust})
	}
	platform.OK(w, out)
	return nil
}

type ticketRow struct {
	ID         int64              `json:"id"`
	UploadID   *int64             `json:"upload_id"`
	FileID     *int64             `json:"file_id"`
	Ticket                        // các trường phiếu
	Confidence map[string]float64 `json:"confidence"`
	Issues     []Issue            `json:"issues"`
	Touched    []string           `json:"touched"`
	Status     string             `json:"status"`
	LdTripID   *int64             `json:"ld_trip_id"`
	TripNo     *string            `json:"trip_no"`
	WMSDocNo   *string            `json:"wms_doc_no"`
	Note       *string            `json:"note"`
	Model      *string            `json:"model"`
	UploadErr  *string            `json:"upload_error"`
	Thresholds map[string]float64 `json:"thresholds"`
}

func (s *Service) loadTicket(ctx context.Context, id int64) (*ticketRow, error) {
	t := &ticketRow{}
	var conf, issues, touched []byte
	err := s.DB.QueryRow(ctx, `SELECT t.id, t.upload_id, u.file_id, t.ticket_no, t.weigh_time, t.vehicle_plate, t.driver_name, t.customer, t.goods_name,
		t.gross_kg::float8, t.tare_kg::float8, t.net_kg::float8, t.unit_price::float8, COALESCE(t.price_unit,'TON'), t.amount::float8,
		COALESCE(t.confidence,'{}'), COALESCE(t.issues,'[]'), COALESCE(t.touched,'[]'), t.status, t.ld_trip_id, l.trip_no, t.wms_doc_no, t.note, u.model, u.error
		FROM vt_ticket t LEFT JOIN vt_upload u ON u.id = t.upload_id LEFT JOIN ld_trip l ON l.id = t.ld_trip_id
		WHERE t.id = $1 AND t.deleted_at IS NULL`, id).Scan(&t.ID, &t.UploadID, &t.FileID, &t.TicketNo, &t.WeighTime, &t.VehiclePlate, &t.DriverName,
		&t.Customer, &t.GoodsName, &t.GrossKg, &t.TareKg, &t.NetKg, &t.UnitPrice, &t.PriceUnit, &t.Amount, &conf, &issues, &touched,
		&t.Status, &t.LdTripID, &t.TripNo, &t.WMSDocNo, &t.Note, &t.Model, &t.UploadErr)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(conf, &t.Confidence)
	_ = json.Unmarshal(issues, &t.Issues)
	_ = json.Unmarshal(touched, &t.Touched)
	if t.Touched == nil {
		t.Touched = []string{}
	}
	t.Thresholds = map[string]float64{
		"green":  platform.ParamFloat(ctx, s.DB, "VT_CONF_GREEN", 0.9),
		"yellow": platform.ParamFloat(ctx, s.DB, "VT_CONF_YELLOW", 0.6),
	}
	return t, nil
}

func (s *Service) ticket(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1502", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	t, err := s.loadTicket(r.Context(), id)
	if err != nil {
		return err
	}
	if t.Status == "REVIEW" {
		t.Issues = s.issues(r.Context(), id, &t.Ticket)
	}
	platform.OK(w, t)
	return nil
}

type saveInput struct {
	Ticket
	WeighTimeStr *string  `json:"weigh_time_str"`
	Touched      []string `json:"touched"`
	WMSDocNo     *string  `json:"wms_doc_no"`
	Note         *string  `json:"note"`
}

func (s *Service) applySave(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id int64, in *saveInput) (*ticketRow, error) {
	cur, err := s.loadTicket(ctx, id)
	if err != nil {
		return nil, err
	}
	if cur.Status != "REVIEW" {
		return nil, platform.BadRequest("Phiếu đã xử lý, không sửa được")
	}
	if in.WeighTimeStr != nil {
		if *in.WeighTimeStr == "" {
			in.WeighTime = nil
		} else if t, ok := ParseTimeVN(*in.WeighTimeStr); ok {
			in.WeighTime = t
		} else {
			return nil, platform.BadRequest("Ngày giờ cân không hợp lệ")
		}
	}
	if in.VehiclePlate != nil {
		pl := NormalizePlate(*in.VehiclePlate)
		in.VehiclePlate = &pl
	}
	if in.PriceUnit != "KG" {
		in.PriceUnit = "TON"
	}
	touched := map[string]bool{}
	for _, f := range cur.Touched {
		touched[f] = true
	}
	for _, f := range in.Touched {
		touched[f] = true
	}
	tl := []string{}
	for f := range touched {
		tl = append(tl, f)
	}
	issues := s.issues(ctx, id, &in.Ticket)
	ij, _ := json.Marshal(issues)
	tj, _ := json.Marshal(tl)
	_, err = tx.Exec(ctx, `UPDATE vt_ticket SET ticket_no=NULLIF($2,''), weigh_time=$3, vehicle_plate=NULLIF($4,''), driver_name=NULLIF($5,''),
		customer=NULLIF($6,''), goods_name=NULLIF($7,''), gross_kg=$8, tare_kg=$9, net_kg=$10, unit_price=$11, price_unit=$12, amount=$13,
		issues=$14::jsonb, touched=$15::jsonb, wms_doc_no=NULLIF($16,''), note=NULLIF($17,''), updated_at=now(), updated_by=$18 WHERE id=$1`,
		id, deref(in.TicketNo), in.WeighTime, deref(in.VehiclePlate), deref(in.DriverName), deref(in.Customer), deref(in.GoodsName),
		in.GrossKg, in.TareKg, in.NetKg, in.UnitPrice, in.PriceUnit, in.Amount, string(ij), string(tj), deref(in.WMSDocNo), deref(in.Note), p.UserID)
	if err != nil {
		return nil, err
	}
	cur.Ticket = in.Ticket
	cur.Issues = issues
	cur.Touched = tl
	return cur, nil
}

func deref(s *string) string {
	if s == nil {
		return ""
	}
	return strings.TrimSpace(*s)
}

func (s *Service) save(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1502", rbac.Edit) && !p.Can("1502", rbac.Approve) {
		return platform.Forbidden("Không có quyền sửa phiếu")
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in saveInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	var out *ticketRow
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var err error
		out, err = s.applySave(ctx, tx, p, id, &in)
		return err
	})
	if err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

// MustTouch: các trường cần người soát chạm vào (đỏ): tin cậy < ngưỡng vàng, rỗng, hoặc sai quy tắc.
func MustTouch(conf map[string]float64, issues []Issue, yellow float64, t *Ticket) []string {
	need := map[string]bool{}
	for _, f := range Fields {
		if conf[f] < yellow {
			need[f] = true
		}
	}
	for _, is := range issues {
		need[is.Field] = true
	}
	out := []string{}
	for _, f := range Fields {
		if need[f] {
			out = append(out, f)
		}
	}
	return out
}

func (s *Service) confirm(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1502", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in saveInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		t, err := s.applySave(ctx, tx, p, id, &in)
		if err != nil {
			return err
		}
		for _, is := range t.Issues {
			if is.Hard {
				return platform.BadRequest("Chưa xác nhận được: %s", is.Message)
			}
		}
		touched := map[string]bool{}
		for _, f := range t.Touched {
			touched[f] = true
		}
		missing := []string{}
		for _, f := range MustTouch(t.Confidence, t.Issues, t.Thresholds["yellow"], &t.Ticket) {
			if !touched[f] {
				missing = append(missing, f)
			}
		}
		if len(missing) > 0 {
			return platform.Err(400, "MUST_TOUCH", "Cần kiểm tra các trường đỏ trước khi xác nhận: %s", strings.Join(missing, ", "))
		}
		if t.Amount == nil && t.NetKg != nil && t.UnitPrice != nil {
			a := ExpectedAmount(*t.NetKg, *t.UnitPrice, t.PriceUnit)
			if _, err := tx.Exec(ctx, `UPDATE vt_ticket SET amount = $2 WHERE id = $1`, id, a); err != nil {
				return err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE vt_ticket SET status = 'CONFIRMED', confirmed_by = $2, confirmed_at = now() WHERE id = $1`, id, p.UserID); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE vt_upload SET status = 'DONE' WHERE id = (SELECT upload_id FROM vt_ticket WHERE id = $1)`, id)
		return err
	})
	if err != nil {
		if strings.Contains(err.Error(), "vt_ticket_no_uq") {
			return platform.Conflict("Mã phiếu cân đã được xác nhận trước đó")
		}
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1502", "CONFIRM", "vt_ticket", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) reject(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1502", rbac.Approve); err != nil {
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
	ct, err := s.DB.Exec(ctx, `UPDATE vt_ticket SET status = 'REJECTED', note = COALESCE(NULLIF($2,''), note), confirmed_by = $3, confirmed_at = now()
		WHERE id = $1 AND status = 'REVIEW'`, id, in.Note, p.UserID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return platform.BadRequest("Phiếu không ở trạng thái chờ soát")
	}
	_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'DONE' WHERE id = (SELECT upload_id FROM vt_ticket WHERE id = $1)`, id)
	platform.Audit(ctx, s.DB, p.UserID, "1502", "REJECT", "vt_ticket", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// createTrip trả dữ liệu gợi ý để mở form chuyến bốc xếp từ phiếu (form gửi POST /loading/trips với vt_ticket_id).
func (s *Service) createTrip(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1401", rbac.Add); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	t, err := s.loadTicket(ctx, id)
	if err != nil {
		return err
	}
	if t.Status != "CONFIRMED" {
		return platform.BadRequest("Phiếu chưa xác nhận")
	}
	if t.LdTripID != nil {
		return platform.Conflict("Phiếu đã nối chuyến %s", deref(t.TripNo))
	}
	var cargo *int64
	if t.GoodsName != nil {
		_ = s.DB.QueryRow(ctx, `SELECT id FROM ld_cargo_type WHERE deleted_at IS NULL AND ($1 ILIKE '%' || name || '%' OR name ILIKE '%' || $1 || '%'
			OR $1 ILIKE '%' || code || '%') ORDER BY length(name) DESC LIMIT 1`, *t.GoodsName).Scan(&cargo)
	}
	d := platform.Today()
	if t.WeighTime != nil {
		d = t.WeighTime.In(platform.VN)
	}
	qty := 0.0
	if t.NetKg != nil {
		qty = math.Round(*t.NetKg) / 1000
	}
	platform.OK(w, map[string]any{"vt_ticket_id": id, "trip_date": d.Format("2006-01-02"), "vehicle_plate": deref(t.VehiclePlate),
		"driver_name": deref(t.DriverName), "cargo_type_id": cargo, "quantity": qty, "unit": "TON", "direction": "IN",
		"wms_doc_no": deref(t.WMSDocNo), "goods_name": deref(t.GoodsName)})
	return nil
}

func (s *Service) report(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1504", rbac.View); err != nil {
		return err
	}
	today := platform.Today()
	from, err := platform.QDate(r, "from", today.AddDate(0, 0, -6))
	if err != nil {
		return err
	}
	to, err := platform.QDate(r, "to", today)
	if err != nil {
		return err
	}
	group := r.URL.Query().Get("group")
	key := "to_char(t.weigh_time AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD')"
	switch group {
	case "customer":
		key = "COALESCE(t.customer, '(không rõ)')"
	case "goods":
		key = "COALESCE(t.goods_name, '(không rõ)')"
	default:
		group = "day"
	}
	rows, err := s.DB.Query(ctx, `SELECT `+key+` AS k, count(*), count(DISTINCT t.vehicle_plate), COALESCE(sum(t.net_kg),0)::float8 / 1000, COALESCE(sum(t.amount),0)::float8,
		count(*) FILTER (WHERE t.ld_trip_id IS NULL)
		FROM vt_ticket t WHERE t.status = 'CONFIRMED' AND t.deleted_at IS NULL
		AND (t.weigh_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`, from, to)
	if err != nil {
		return err
	}
	out := []map[string]any{}
	lines := [][]any{}
	for rows.Next() {
		var k string
		var n, nv, unlinked int
		var tons, amount float64
		if err := rows.Scan(&k, &n, &nv, &tons, &amount, &unlinked); err != nil {
			rows.Close()
			return err
		}
		out = append(out, map[string]any{"key": k, "tickets": n, "vehicles": nv, "tons": tons, "amount": amount, "unlinked": unlinked})
		lines = append(lines, []any{k, n, nv, tons, amount, unlinked})
	}
	rows.Close()
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("1504", rbac.Export); err != nil {
			return err
		}
		return meta.WriteXLSX(w, "Bao-cao-xe-hang-"+from.Format("20060102")+"-"+to.Format("20060102")+".xlsx", "Bao cao",
			[]string{map[string]string{"day": "Ngày", "customer": "Khách hàng", "goods": "Hàng hóa"}[group], "Số phiếu", "Số xe", "Tổng tấn", "Tổng tiền", "Chưa nối chuyến BX"},
			lines, []float64{24, 10, 10, 12, 16, 16})
	}
	ul, err := s.DB.Query(ctx, `SELECT t.id, COALESCE(t.ticket_no,''), COALESCE(t.vehicle_plate,''), t.weigh_time, COALESCE(t.goods_name,''), t.net_kg::float8, t.amount::float8
		FROM vt_ticket t WHERE t.status = 'CONFIRMED' AND t.deleted_at IS NULL AND t.ld_trip_id IS NULL
		AND (t.weigh_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1 AND $2 ORDER BY t.weigh_time DESC LIMIT 200`, from, to)
	if err != nil {
		return err
	}
	defer ul.Close()
	unlinked := []map[string]any{}
	for ul.Next() {
		var id int64
		var no, plate, goods string
		var wt *time.Time
		var net, amount *float64
		if err := ul.Scan(&id, &no, &plate, &wt, &goods, &net, &amount); err != nil {
			return err
		}
		unlinked = append(unlinked, map[string]any{"id": id, "ticket_no": no, "vehicle_plate": plate, "weigh_time": wt, "goods_name": goods, "net_kg": net, "amount": amount})
	}
	platform.OK(w, map[string]any{"from": from.Format("2006-01-02"), "to": to.Format("2006-01-02"), "group": group, "rows": out, "unlinked": unlinked})
	return nil
}
