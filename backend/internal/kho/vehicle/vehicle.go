// Package vehicle: 15xx kiểm kê xe hàng — tải ảnh phiếu cân, worker bóc tách, soát & xác nhận, báo cáo.
package vehicle

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"mime/multipart"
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
	DB              *pgxpool.Pool
	Files           *files.Service
	Extractor       Extractor
	Workers         int
	ZaloAppID       string
	ZaloOASecretKey string
	wake            chan struct{}
}

func (s *Service) Routes(r chi.Router) {
	r.Post("/vehicle/uploads", platform.H(s.upload))
	r.Get("/vehicle/uploads", platform.H(s.uploads))
	r.Post("/vehicle/uploads/{id}/retry", platform.H(s.retry))
	r.Post("/vehicle/uploads/extract", platform.H(s.extractWaiting))
	r.Get("/vehicle/tickets", platform.H(s.tickets))
	r.Get("/vehicle/tickets/{id}", platform.H(s.ticket))
	r.Put("/vehicle/tickets/{id}", platform.H(s.save))
	r.Post("/vehicle/tickets/{id}/confirm", platform.H(s.confirm))
	r.Post("/vehicle/tickets/{id}/reject", platform.H(s.reject))
	r.Post("/vehicle/tickets/{id}/create-trip", platform.H(s.createTrip))
	r.Get("/vehicle/report", platform.H(s.report))
	r.Put("/vehicle/uploads/{id}/driver", platform.H(s.driverInfo))
	r.Get("/vehicle/partners", platform.H(s.partners))
	r.Get("/vehicle/daily", platform.H(s.daily))
	r.Patch("/vehicle/tickets/{id}/quick", platform.H(s.quickSave))
	r.Post("/vehicle/daily/approve", platform.H(s.bulkApprove))
	r.Get("/vehicle/statement", platform.H(s.statement))
	r.Get("/vehicle/settlements", platform.H(s.settlements))
	r.Post("/vehicle/settlements", platform.H(s.closeSettlement))
	r.Post("/vehicle/settlements/{id}/cancel", platform.H(s.cancelSettlement))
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

// blankSQL: phiếu (t) còn chờ soát và chưa ai nhập gì, AI được phép điền vào.
const blankSQL = `(t.deleted_at IS NULL AND t.status = 'REVIEW' AND t.partner_id IS NULL AND COALESCE(t.wms_doc_no,'') = ''
	AND concat(t.ticket_no, t.vehicle_plate, t.driver_name, t.customer, t.goods_name) = '' AND t.weigh_time IS NULL
	AND COALESCE(t.gross_kg, t.tare_kg, t.net_kg, t.unit_price, t.amount) IS NULL)`

// waitingSQL: ảnh (u) đã lưu nhưng chưa bóc tách (lúc gửi AI tắt hoặc lỗi) và cũng chưa ai nhập tay.
const waitingSQL = `((u.status = 'FAILED' OR (u.status = 'REVIEW' AND COALESCE(u.model,'none') = 'none'))
	AND NOT EXISTS (SELECT 1 FROM vt_ticket t WHERE t.upload_id = u.id AND NOT ` + blankSQL + `))`

func (s *Service) aiOn() bool { return s.Extractor.Name() != "none" }

// processOne bóc tách một ảnh. Phân hệ 15 tắt thì không lấy việc; ảnh đang chờ được xử lý tiếp khi bật lại.
func (s *Service) processOne(ctx context.Context) bool {
	var id, fileID int64
	var attempts int
	err := s.DB.QueryRow(ctx, `UPDATE vt_upload SET status = 'EXTRACTING', attempts = attempts + 1
		WHERE id = (SELECT id FROM vt_upload WHERE status = 'QUEUED'
		  AND EXISTS (SELECT 1 FROM v_module_on WHERE code = '15') ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
		RETURNING id, file_id, attempts`).Scan(&id, &fileID, &attempts)
	if err != nil {
		return false
	}
	img, mime, err := s.Files.Read(ctx, fileID)
	var ex *TicketExtract
	if err == nil {
		ex, err = s.extract(ctx, img, mime)
	}
	if err != nil {
		slog.Warn("bóc tách lỗi", "upload", id, "attempt", attempts, "err", err)
		if attempts < maxAttempts {
			_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'QUEUED', error = $2 WHERE id = $1 AND status = 'EXTRACTING'`, id, err.Error())
			return true
		}
		// Hết lượt thử: FAILED + tạo phiếu trống để nhập tay
		_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'FAILED', error = $2, processed_at = now() WHERE id = $1 AND status = 'EXTRACTING'`, id, err.Error())
		s.blankTicket(ctx, id)
		return true
	}
	if err := s.createTicket(ctx, id, ex); err != nil {
		// vd AI đọc ra số quá lớn, không ghi được: vẫn phải có phiếu kèm ảnh để nhập tay
		slog.Error("tạo phiếu lỗi", "upload", id, "err", err)
		s.blankTicket(ctx, id)
		_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'FAILED', error = $2, processed_at = now() WHERE id = $1 AND status = 'EXTRACTING'`, id, err.Error())
		return true
	}
	var rawJSON any
	if len(ex.Raw) > 0 {
		rawJSON = string(ex.Raw)
	}
	_, _ = s.DB.Exec(ctx, `UPDATE vt_upload SET status = 'REVIEW', model = $2, raw_json = $3::jsonb, error = NULL, processed_at = now() WHERE id = $1 AND status = 'EXTRACTING'`,
		id, ex.Model, rawJSON)
	return true
}

// extract gọi bộ bóc tách; bộ này sập thì coi là một lần lỗi, không kéo sập cả app.
func (s *Service) extract(ctx context.Context, img []byte, mime string) (ex *TicketExtract, err error) {
	defer func() {
		if p := recover(); p != nil {
			ex, err = nil, fmt.Errorf("bộ bóc tách sập: %v", p)
		}
	}()
	ctx, cancel := context.WithTimeout(ctx, 3*time.Minute)
	defer cancel()
	ex, err = s.Extractor.Extract(ctx, img, mime)
	if err == nil && ex == nil {
		err = fmt.Errorf("bộ bóc tách không trả kết quả")
	}
	return ex, err
}

// blankTicket: phiếu trống kèm ảnh để người soát nhập tay.
func (s *Service) blankTicket(ctx context.Context, uploadID int64) {
	if err := s.createTicket(ctx, uploadID, &TicketExtract{Fields: map[string]FieldValue{}, PriceUnit: "TON"}); err != nil {
		slog.Error("tạo phiếu trống lỗi", "upload", uploadID, "err", err)
	}
}

func (s *Service) createTicket(ctx context.Context, uploadID int64, ex *TicketExtract) error {
	t, conf := ToTicket(ex)
	if t.Customer != nil {
		if pid := s.matchPartner(ctx, *t.Customer); pid != nil {
			ApplyPartner(t, s.loadPartner(ctx, *pid))
		}
	}
	return platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		// Khóa dòng ảnh: lái xe sửa số lồ cùng lúc thì một bên chờ bên kia (driverInfo cũng khóa dòng này)
		var drvLo *float64
		if err := tx.QueryRow(ctx, `SELECT driver_lo_count::float8 FROM vt_upload WHERE id = $1 FOR UPDATE`, uploadID).Scan(&drvLo); err != nil {
			return err
		}
		// Ảnh từng để chờ thì đã có phiếu trống: điền vào phiếu đó. Phiếu đã có người nhập thì giữ nguyên.
		var tid int64
		var blank bool
		var curLo *float64
		err := tx.QueryRow(ctx, `SELECT t.id, t.lo_count::float8, `+blankSQL+` FROM vt_ticket t WHERE t.upload_id = $1 ORDER BY t.id LIMIT 1 FOR UPDATE`, uploadID).Scan(&tid, &curLo, &blank)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if tid != 0 && (!blank || len(ex.Fields) == 0) {
			return nil
		}
		if curLo != nil {
			t.LoCount = curLo
		}
		if drvLo != nil { // số lồ lái xe khai được ưu tiên hơn số AI đọc
			t.LoCount = drvLo
		}
		Compute(t)
		cj, _ := json.Marshal(conf)
		ij, _ := json.Marshal(s.issues(ctx, tid, t))
		if tid == 0 {
			if err := tx.QueryRow(ctx, `INSERT INTO vt_ticket (upload_id) VALUES ($1) RETURNING id`, uploadID).Scan(&tid); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE vt_ticket SET ticket_no=$2, weigh_time=$3, vehicle_plate=$4, driver_name=$5, customer=$6, goods_name=$7,
			gross_kg=$8, tare_kg=$9, net_kg=$10, unit_price=$11, price_unit=$12, amount=$13, confidence=$14::jsonb, issues=$15::jsonb, touched='[]'::jsonb,
			partner_id=$16, lo_count=$17, lo_kg_each=$18, lo_kg=$19, net_after_kg=$20, lo_amount=$21, amount_after=$22, note=COALESCE(NULLIF(note,''), NULLIF($23,''))
			WHERE id = $1`,
			tid, t.TicketNo, t.WeighTime, t.VehiclePlate, t.DriverName, t.Customer, t.GoodsName,
			t.GrossKg, t.TareKg, t.NetKg, t.UnitPrice, t.PriceUnit, t.Amount, string(cj), string(ij),
			t.PartnerID, t.LoCount, t.LoKgEach, t.LoKg, t.NetAfterKg, t.LoAmount, t.AmountAfter, handNote(ex.Note))
		return err
	})
}

// matchPartner tìm công ty theo tên in trên phiếu: trùng tên / mã, hoặc chứa tên khác (aliases), không phân biệt dấu.
func (s *Service) matchPartner(ctx context.Context, customer string) *int64 {
	customer = strings.TrimSpace(customer)
	if customer == "" {
		return nil
	}
	var id *int64
	_ = s.DB.QueryRow(ctx, `SELECT id FROM vt_partner p WHERE deleted_at IS NULL AND is_active AND (
		  f_unaccent(name) = f_unaccent($1) OR lower(code) = lower($1)
		  OR f_unaccent($1) LIKE '%' || f_unaccent(name) || '%'
		  OR EXISTS (SELECT 1 FROM unnest(string_to_array(COALESCE(p.aliases, ''), ';')) a
		             WHERE length(trim(a)) >= 2 AND f_unaccent($1) LIKE '%' || f_unaccent(trim(a)) || '%'))
		ORDER BY (f_unaccent(name) = f_unaccent($1) OR lower(code) = lower($1)) DESC, length(name) DESC LIMIT 1`, customer).Scan(&id)
	return id
}

func (s *Service) loadPartner(ctx context.Context, id int64) *Partner {
	p := &Partner{}
	err := s.DB.QueryRow(ctx, `SELECT id, code, name, lo_mode, lo_kg_each::float8, lo_percent::float8, unit_price::float8, price_unit
		FROM vt_partner WHERE id = $1 AND deleted_at IS NULL`, id).Scan(&p.ID, &p.Code, &p.Name, &p.LoMode, &p.LoKgEach, &p.LoPercent, &p.UnitPrice, &p.PriceUnit)
	if err != nil {
		return nil
	}
	return p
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
		} else {
			// Lái xe gửi 2 lần cùng 1 phiếu (chụp lại nên ảnh khác nhau): trùng mã với phiếu đang chờ duyệt
			var otherID int64
			var by *string
			var at time.Time
			if s.DB.QueryRow(ctx, `SELECT t.id, us.username, t.created_at FROM vt_ticket t LEFT JOIN vt_upload u ON u.id = t.upload_id
				LEFT JOIN sys_user us ON us.id = u.uploaded_by
				WHERE t.ticket_no = $1 AND t.status = 'REVIEW' AND t.deleted_at IS NULL AND t.id <> $2 ORDER BY t.id LIMIT 1`,
				*t.TicketNo, ticketID).Scan(&otherID, &by, &at) == nil && (ticketID == 0 || otherID < ticketID) {
				who := ""
				if by != nil {
					who = " bởi " + *by
				}
				out = append(out, Issue{Field: "ticket_no", Rule: "DUPLICATE", Hard: true,
					Message: fmt.Sprintf("Trùng mã phiếu với phiếu #%d (gửi lúc %s%s) — có thể đã gửi 2 lần, hãy từ chối phiếu này", otherID, at.In(platform.VN).Format("15:04 02/01"), who)})
			}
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
	var loCount *float64
	if v := strings.TrimSpace(r.FormValue("lo_count")); v != "" {
		if n, ok := ParseNumberVN(v); ok && n >= 0 {
			loCount = &n
		}
	}
	note := strings.TrimSpace(r.FormValue("note"))
	out := []map[string]any{}
	dups := []map[string]any{}
	bad := []map[string]any{} // tệp không phải ảnh: bỏ riêng tệp đó, vẫn nhận các ảnh còn lại
	seen := map[string]string{}
	total := 0
	for _, fhs := range r.MultipartForm.File {
		for _, fh := range fhs {
			total++
			// Ảnh y hệt ảnh đã gửi (cùng sha256) → báo trùng, không nhận
			hash, err := fileHash(fh)
			if err != nil {
				return err
			}
			if first, ok := seen[hash]; ok {
				dups = append(dups, map[string]any{"name": fh.Filename, "message": "Trùng với ảnh " + first + " trong cùng lần gửi"})
				continue
			}
			seen[hash] = fh.Filename
			if d := s.findDupUpload(ctx, hash); d != nil {
				d["name"] = fh.Filename
				dups = append(dups, d)
				continue
			}
			if !files.IsImage(fh) {
				bad = append(bad, map[string]any{"name": fh.Filename, "message": "Tệp này không phải ảnh nên không nhận"})
				continue
			}
			st, _, err := s.Files.Save(ctx, fh, p.UserID)
			if err != nil {
				return err
			}
			var id int64
			if err := s.DB.QueryRow(ctx, `INSERT INTO vt_upload (file_id, source, uploaded_by, driver_lo_count, driver_note) VALUES ($1,$2,$3,$4,NULLIF($5,'')) RETURNING id`,
				st.ID, source, p.UserID, loCount, note).Scan(&id); err != nil {
				return err
			}
			out = append(out, map[string]any{"id": id, "file_id": st.ID, "name": st.Name})
		}
	}
	if total == 0 {
		return platform.BadRequest("Chưa chọn ảnh")
	}
	if len(out) == 0 && len(dups) == 0 {
		return platform.BadRequest("%s: %s", bad[0]["name"], bad[0]["message"])
	}
	if len(out) == 0 {
		msg := "Ảnh đã được gửi trước đó"
		if len(dups) > 0 {
			msg = fmt.Sprint(dups[0]["message"])
		}
		return platform.Err(409, "DUPLICATE_IMAGE", "%s", msg)
	}
	s.Wake()
	platform.Audit(ctx, s.DB, p.UserID, "1501", "UPLOAD", "vt_upload", "", nil, map[string]any{"count": len(out), "duplicates": len(dups)}, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"created": out, "duplicates": append(dups, bad...), "extract": s.aiOn()})
	return nil
}

func fileHash(fh *multipart.FileHeader) (string, error) {
	f, err := fh.Open()
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, io.LimitReader(f, 25<<20)); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

// findDupUpload: ảnh cùng nội dung đã gửi làm phiếu cân (trừ phiếu đã từ chối / xóa).
func (s *Service) findDupUpload(ctx context.Context, hash string) map[string]any {
	var uid int64
	var tid *int64
	var tno, by *string
	var at time.Time
	err := s.DB.QueryRow(ctx, `SELECT u.id, t.id, t.ticket_no, us.username, u.created_at
		FROM vt_upload u JOIN sys_file f ON f.id = u.file_id
		LEFT JOIN vt_ticket t ON t.upload_id = u.id AND t.deleted_at IS NULL
		LEFT JOIN sys_user us ON us.id = u.uploaded_by
		WHERE f.sha256 = $1 AND COALESCE(t.status, '') <> 'REJECTED' ORDER BY u.id LIMIT 1`, hash).Scan(&uid, &tid, &tno, &by, &at)
	if err != nil {
		return nil
	}
	what := fmt.Sprintf("ảnh #%d", uid)
	if tid != nil {
		what = fmt.Sprintf("phiếu #%d", *tid)
		if tno != nil && *tno != "" {
			what = "phiếu " + *tno
		}
	}
	who := ""
	if by != nil {
		who = " bởi " + *by
	}
	return map[string]any{"upload_id": uid, "ticket_id": tid, "ticket_no": tno,
		"message": fmt.Sprintf("Ảnh này đã gửi lúc %s%s (%s) — không gửi lại", at.In(platform.VN).Format("15:04 02/01/2006"), who, what)}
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
	// Lái xe (phạm vi SELF) chỉ thấy ảnh mình gửi
	if p.Scope("1501") == "SELF" {
		args = append(args, p.UserID)
		where += fmt.Sprintf(" AND u.uploaded_by = $%d", len(args))
	}
	rows, err := s.DB.Query(r.Context(), `SELECT u.id, u.file_id, f.name, u.source, u.status, u.attempts, COALESCE(u.model,''), COALESCE(u.error,''),
		u.created_at, u.processed_at, COALESCE(us.username,''), t.id, t.status, t.ticket_no,
		COALESCE(t.lo_count, u.driver_lo_count)::float8, u.driver_note, p.name,
		COALESCE(t.issues @> '[{"rule":"DUPLICATE"}]'::jsonb, false), COALESCE(u.uploaded_by = $`+fmt.Sprint(len(args)+1)+`, false), `+waitingSQL+`
		FROM vt_upload u JOIN sys_file f ON f.id = u.file_id LEFT JOIN sys_user us ON us.id = u.uploaded_by
		LEFT JOIN vt_ticket t ON t.upload_id = u.id AND t.deleted_at IS NULL
		LEFT JOIN vt_partner p ON p.id = t.partner_id
		WHERE `+where+` ORDER BY u.id DESC LIMIT 200`, append(args, p.UserID)...)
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
		var nm, dnote, pname *string
		var lo *float64
		var dup, mine, waiting bool
		if err := rows.Scan(&id, &fid, &nm, &src, &st, &att, &model, &er, &created, &processed, &by, &tid, &tst, &tno, &lo, &dnote, &pname, &dup, &mine, &waiting); err != nil {
			return err
		}
		if nm != nil {
			name = *nm
		}
		out = append(out, map[string]any{"id": id, "file_id": fid, "name": name, "source": src, "status": st, "attempts": att, "model": model,
			"error": er, "created_at": created, "processed_at": processed, "uploaded_by": by, "ticket_id": tid, "ticket_status": tst, "ticket_no": tno,
			"lo_count": lo, "driver_note": dnote, "partner_name": pname, "duplicate": dup, "mine": mine, "waiting": waiting, "can_extract": waiting && s.aiOn()})
	}
	platform.OK(w, out)
	return nil
}

// requeue đưa ảnh chưa bóc tách vào hàng đợi AI; id = 0 là mọi ảnh đang chờ trong phạm vi người bấm.
func (s *Service) requeue(r *http.Request, id int64) (int64, error) {
	p := rbac.From(r.Context())
	if !p.Can("1501", rbac.Add) && !p.Can("1502", rbac.Edit) {
		return 0, platform.Forbidden("Bạn không có quyền bóc tách ảnh phiếu")
	}
	if !s.aiOn() {
		return 0, platform.BadRequest("AI bóc tách đang tắt. Ảnh vẫn được giữ, có thể nhập tay")
	}
	// Lái xe (phạm vi SELF) chỉ bóc tách ảnh mình gửi
	self := !p.Can("1502", rbac.Edit) && p.Scope("1501") == "SELF"
	ct, err := s.DB.Exec(r.Context(), `UPDATE vt_upload u SET status = 'QUEUED', attempts = 0, error = NULL
		WHERE ($1 = 0 OR u.id = $1) AND (NOT $2 OR u.uploaded_by = $3) AND `+waitingSQL, id, self, p.UserID)
	if err != nil {
		return 0, err
	}
	if ct.RowsAffected() > 0 {
		s.Wake()
	}
	return ct.RowsAffected(), nil
}

func (s *Service) retry(w http.ResponseWriter, r *http.Request) error {
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	n, err := s.requeue(r, id)
	if err != nil {
		return err
	}
	if n == 0 {
		return platform.BadRequest("Ảnh này đã bóc tách hoặc đã có người nhập tay")
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) extractWaiting(w http.ResponseWriter, r *http.Request) error {
	n, err := s.requeue(r, 0)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"count": n})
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
		jsonb_array_length(COALESCE(t.issues,'[]'::jsonb)), u.status, COALESCE(`+waitingSQL+`, false)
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
		var waiting bool
		if err := rows.Scan(&id, &no, &plate, &wt, &status, &created, &nIssues, &ust, &waiting); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "ticket_no": no, "vehicle_plate": plate, "weigh_time": wt, "status": status,
			"created_at": created, "issue_count": nIssues, "upload_status": ust, "waiting": waiting})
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
	// Công ty, lái xe khai, kỳ hạch toán
	PartnerName    *string  `json:"partner_name"`
	DriverLoCount  *float64 `json:"driver_lo_count"`
	DriverNote     *string  `json:"driver_note"`
	UploadedBy     *string  `json:"uploaded_by"`
	SettlementID   *int64   `json:"settlement_id"`
	SettlementCode *string  `json:"settlement_code"`
	UploadStatus   *string  `json:"upload_status"`
	Waiting        bool     `json:"waiting"`     // ảnh chưa bóc tách, chưa ai nhập
	CanExtract     bool     `json:"can_extract"` // đang chờ và AI đang bật
}

func (s *Service) loadTicket(ctx context.Context, id int64) (*ticketRow, error) {
	t := &ticketRow{}
	var conf, issues, touched []byte
	err := s.DB.QueryRow(ctx, `SELECT t.id, t.upload_id, u.file_id, t.ticket_no, t.weigh_time, t.vehicle_plate, t.driver_name, t.customer, t.goods_name,
		t.gross_kg::float8, t.tare_kg::float8, t.net_kg::float8, t.unit_price::float8, COALESCE(t.price_unit,'TON'), t.amount::float8,
		COALESCE(t.confidence,'{}'), COALESCE(t.issues,'[]'), COALESCE(t.touched,'[]'), t.status, t.ld_trip_id, l.trip_no, t.wms_doc_no, t.note, u.model, u.error,
		t.partner_id, t.lo_count::float8, t.lo_kg_each::float8, t.lo_kg::float8, t.net_after_kg::float8, t.lo_amount::float8, t.amount_after::float8,
		pt.name, u.driver_lo_count::float8, u.driver_note, us.username, t.settlement_id, st.code, u.status, COALESCE(`+waitingSQL+`, false)
		FROM vt_ticket t LEFT JOIN vt_upload u ON u.id = t.upload_id LEFT JOIN ld_trip l ON l.id = t.ld_trip_id
		LEFT JOIN vt_partner pt ON pt.id = t.partner_id LEFT JOIN sys_user us ON us.id = u.uploaded_by
		LEFT JOIN vt_settlement st ON st.id = t.settlement_id
		WHERE t.id = $1 AND t.deleted_at IS NULL`, id).Scan(&t.ID, &t.UploadID, &t.FileID, &t.TicketNo, &t.WeighTime, &t.VehiclePlate, &t.DriverName,
		&t.Customer, &t.GoodsName, &t.GrossKg, &t.TareKg, &t.NetKg, &t.UnitPrice, &t.PriceUnit, &t.Amount, &conf, &issues, &touched,
		&t.Status, &t.LdTripID, &t.TripNo, &t.WMSDocNo, &t.Note, &t.Model, &t.UploadErr,
		&t.PartnerID, &t.LoCount, &t.LoKgEach, &t.LoKg, &t.NetAfterKg, &t.LoAmount, &t.AmountAfter,
		&t.PartnerName, &t.DriverLoCount, &t.DriverNote, &t.UploadedBy, &t.SettlementID, &t.SettlementCode, &t.UploadStatus, &t.Waiting)
	if err != nil {
		return nil, err
	}
	t.CanExtract = t.Waiting && s.aiOn()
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
	// Công ty: chưa chọn thì thử nhận diện theo tên khách hàng; chọn rồi thì điền mặc định trừ lồ / đơn giá vào chỗ trống
	if in.PartnerID == nil && in.Customer != nil {
		in.PartnerID = s.matchPartner(ctx, *in.Customer)
	}
	if in.PartnerID != nil {
		pt := s.loadPartner(ctx, *in.PartnerID)
		if pt == nil {
			return nil, platform.BadRequest("Công ty không tồn tại")
		}
		ApplyPartner(&in.Ticket, pt)
	}
	Compute(&in.Ticket)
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
		issues=$14::jsonb, touched=$15::jsonb, wms_doc_no=NULLIF($16,''), note=NULLIF($17,''), updated_at=now(), updated_by=$18,
		partner_id=$19, lo_count=$20, lo_kg_each=$21, lo_kg=$22, net_after_kg=$23, lo_amount=$24, amount_after=$25 WHERE id=$1`,
		id, deref(in.TicketNo), in.WeighTime, deref(in.VehiclePlate), deref(in.DriverName), deref(in.Customer), deref(in.GoodsName),
		in.GrossKg, in.TareKg, in.NetKg, in.UnitPrice, in.PriceUnit, in.Amount, string(ij), string(tj), deref(in.WMSDocNo), deref(in.Note), p.UserID,
		in.PartnerID, in.LoCount, in.LoKgEach, in.LoKg, in.NetAfterKg, in.LoAmount, in.AmountAfter)
	if err != nil {
		return nil, err
	}
	cur.Ticket = in.Ticket
	if in.PartnerID != nil {
		if pt := s.loadPartner(ctx, *in.PartnerID); pt != nil {
			cur.PartnerName = &pt.Name
		}
	} else {
		cur.PartnerName = nil
	}
	cur.Issues = issues
	cur.Touched = tl
	cur.Waiting = false // nhập tay rồi thì hết chờ; chỉ mới ghi số lồ thì vẫn chờ
	if cur.UploadID != nil {
		if err := tx.QueryRow(ctx, `SELECT `+waitingSQL+` FROM vt_upload u WHERE u.id = $1`, *cur.UploadID).Scan(&cur.Waiting); err != nil {
			return nil, err
		}
	}
	cur.CanExtract = cur.Waiting && s.aiOn()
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
		if err := hardIssue(t.Issues); err != nil {
			return err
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
		return markConfirmed(ctx, tx, p.UserID, id, &t.Ticket)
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
	case "partner":
		key = "COALESCE(pp.name, '(chưa gán công ty)')"
	case "goods":
		key = "COALESCE(t.goods_name, '(không rõ)')"
	default:
		group = "day"
	}
	rows, err := s.DB.Query(ctx, `SELECT `+key+` AS k, count(*), count(DISTINCT t.vehicle_plate), COALESCE(sum(t.net_kg),0)::float8 / 1000, COALESCE(sum(t.amount),0)::float8,
		COALESCE(sum(t.lo_kg),0)::float8 / 1000, COALESCE(sum(t.amount_after),0)::float8,
		count(*) FILTER (WHERE t.ld_trip_id IS NULL)
		FROM vt_ticket t LEFT JOIN vt_partner pp ON pp.id = t.partner_id WHERE t.status = 'CONFIRMED' AND t.deleted_at IS NULL
		AND (t.weigh_time AT TIME ZONE 'Asia/Ho_Chi_Minh')::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`, from, to)
	if err != nil {
		return err
	}
	out := []map[string]any{}
	lines := [][]any{}
	for rows.Next() {
		var k string
		var n, nv, unlinked int
		var tons, amount, loTons, after float64
		if err := rows.Scan(&k, &n, &nv, &tons, &amount, &loTons, &after, &unlinked); err != nil {
			rows.Close()
			return err
		}
		out = append(out, map[string]any{"key": k, "tickets": n, "vehicles": nv, "tons": tons, "amount": amount, "lo_tons": loTons, "amount_after": after, "unlinked": unlinked})
		lines = append(lines, []any{k, n, nv, tons, loTons, amount, after, unlinked})
	}
	rows.Close()
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("1504", rbac.Export); err != nil {
			return err
		}
		return meta.WriteXLSX(w, "Bao-cao-xe-hang-"+from.Format("20060102")+"-"+to.Format("20060102")+".xlsx", "Bao cao",
			[]string{map[string]string{"day": "Ngày", "customer": "Khách hàng", "partner": "Công ty", "goods": "Hàng hóa"}[group], "Số phiếu", "Số xe", "Tổng tấn", "Trừ lồ (tấn)", "Thành tiền gốc", "Sau trừ lồ", "Chưa nối chuyến BX"},
			lines, []float64{24, 10, 10, 12, 12, 16, 16, 16})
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

// handNote: chữ viết tay AI đọc được, ghi vào ghi chú phiếu để người duyệt đối chiếu.
func handNote(s string) string {
	if s = strings.TrimSpace(s); s == "" {
		return ""
	}
	return "Viết tay trên phiếu: " + s
}
