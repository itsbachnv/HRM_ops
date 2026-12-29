// Package attendance: 11xx chấm công — điểm danh, chấm công bù, duyệt, bảng công, khóa kỳ.
package attendance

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
	r.Get("/attendance/daily", platform.H(s.daily))
	r.Put("/attendance/daily", platform.H(s.saveDaily))
	r.Post("/attendance/check-in", platform.H(s.checkIn))
	r.Post("/attendance/check-out", platform.H(s.checkOut))
	r.Get("/attendance/me", platform.H(s.myHistory))
	r.Get("/attendance/leave-balance", platform.H(s.hLeaveBalance))
	r.Get("/attendance/adjust", platform.H(s.listAdjust))
	r.Post("/attendance/adjust", platform.H(s.createAdjust))
	r.Post("/attendance/adjust/{id}/approve", platform.H(s.approve))
	r.Post("/attendance/adjust/{id}/reject", platform.H(s.reject))
	r.Get("/attendance/timesheet", platform.H(s.timesheet))
	r.Get("/attendance/periods", platform.H(s.periods))
	r.Post("/attendance/periods/{period}/lock", platform.H(s.lock))
	r.Post("/attendance/periods/{period}/unlock", platform.H(s.unlock))
}

var validStatus = map[string]bool{"PRESENT": true, "HALF": true, "ABSENT": true, "LEAVE": true}

// WorkValue tính số công theo trạng thái.
func WorkValue(status string, shiftValue, leaveValue float64) float64 {
	switch status {
	case "PRESENT":
		if shiftValue > 0 {
			return shiftValue
		}
		return 1
	case "HALF":
		if shiftValue > 0 {
			return shiftValue / 2
		}
		return 0.5
	case "LEAVE":
		return leaveValue
	}
	return 0
}

// OTFromCheckout: số giờ OT tự tính khi tan ca muộn hơn giờ kết thúc ca, làm tròn xuống 0,5 giờ, bỏ qua dưới 30 phút.
func OTFromCheckout(shiftEnd, checkout time.Time) float64 {
	d := checkout.Sub(shiftEnd)
	if d < 30*time.Minute {
		return 0
	}
	return math.Floor(d.Hours()*2) / 2
}

func (s *Service) leaveValue(ctx context.Context) float64 {
	return platform.ParamFloat(ctx, s.DB, "LEAVE_WORK_VALUE", 1)
}

// Editable: ngày d có sửa công được không (dùng chung với chấm công thời vụ). direct = áp quy định chỉ sửa trong ngày.
func (s *Service) Editable(ctx context.Context, d time.Time, direct bool) error {
	return s.ensureEditable(ctx, d, direct)
}

func (s *Service) ensureEditable(ctx context.Context, d time.Time, direct bool) error {
	if locked, _ := platform.PeriodLocked(ctx, s.DB, d); locked {
		return platform.BadRequest("Kỳ công %s đã khóa", d.Format("01/2006"))
	}
	if direct && platform.Param(ctx, s.DB, "ATT_EDIT_SAME_DAY", "1") == "1" && !d.Equal(platform.Today()) {
		return platform.BadRequest("Chỉ sửa điểm danh trực tiếp trong ngày. Ngày khác hãy khai báo chấm công bù (1102)")
	}
	if d.After(platform.Today()) {
		return platform.BadRequest("Không điểm danh cho ngày tương lai")
	}
	return nil
}

func (s *Service) daily(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1101", rbac.View); err != nil {
		return err
	}
	d, err := platform.QDate(r, "date", platform.Today())
	if err != nil {
		return err
	}
	args := []any{d}
	cond := p.ScopeSQL(ctx, s.DB, "1101", "e.id", "e.dept_id", &args)
	sql := `SELECT e.id, e.emp_code, e.full_name, COALESCE(dp.name,''), e.emp_type,
		sh.id, sh.code, to_char(sh.start_time,'HH24:MI'), to_char(sh.end_time,'HH24:MI'), sc.id IS NOT NULL AND sc.shift_id IS NULL,
		a.status, to_char(a.check_in,'HH24:MI'), to_char(a.check_out,'HH24:MI'), a.work_value::float8, a.ot_hours::float8, a.source, a.note,
		a.in_geo, a.in_dist_m, si.name, a.out_geo, a.out_dist_m, so.name
		FROM hr_employee e
		LEFT JOIN hr_department dp ON dp.id = e.dept_id
		LEFT JOIN wk_schedule sc ON sc.employee_id = e.id AND sc.work_date = $1
		LEFT JOIN wk_shift sh ON sh.id = sc.shift_id
		LEFT JOIN att_record a ON a.employee_id = e.id AND a.work_date = $1
		LEFT JOIN att_site si ON si.id = a.in_site_id
		LEFT JOIN att_site so ON so.id = a.out_site_id
		WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND (e.join_date IS NULL OR e.join_date <= $1) AND ` + cond
	if dept := r.URL.Query().Get("dept_id"); dept != "" {
		args = append(args, dept)
		sql += ` AND e.dept_id IN (WITH RECURSIVE t AS (SELECT id FROM hr_department WHERE id = $` + strconv.Itoa(len(args)) + `::bigint
			UNION SELECT c.id FROM hr_department c JOIN t ON c.parent_id = t.id) SELECT id FROM t)`
	}
	sql += " ORDER BY dp.name NULLS LAST, e.emp_code"
	rows, err := s.DB.Query(ctx, sql, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, dept, typ string
		var shID *int64
		var shCode, shStart, shEnd, st, ci, co, src, note *string
		var off bool
		var wv, ot *float64
		var inGeo, inSite, outGeo, outSite *string
		var inDist, outDist *int
		if err := rows.Scan(&id, &code, &name, &dept, &typ, &shID, &shCode, &shStart, &shEnd, &off, &st, &ci, &co, &wv, &ot, &src, &note,
			&inGeo, &inDist, &inSite, &outGeo, &outDist, &outSite); err != nil {
			return err
		}
		out = append(out, map[string]any{"employee_id": id, "emp_code": code, "full_name": name, "dept_name": dept, "emp_type": typ,
			"shift_id": shID, "shift_code": shCode, "shift_start": shStart, "shift_end": shEnd, "day_off": off,
			"status": st, "check_in": ci, "check_out": co, "work_value": wv, "ot_hours": ot, "source": src, "note": note,
			"geo": map[string]any{"in": inGeo, "in_dist": inDist, "in_site": inSite, "out": outGeo, "out_dist": outDist, "out_site": outSite}})
	}
	editErr := s.ensureEditable(ctx, d, true)
	locked, _ := platform.PeriodLocked(ctx, s.DB, d)
	platform.OK(w, map[string]any{"date": d.Format("2006-01-02"), "editable": editErr == nil, "locked": locked,
		"reason": errText(editErr), "server_time": time.Now().In(platform.VN).Format(time.RFC3339), "rows": out})
	return nil
}

func errText(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// combine ghép ngày + "HH:MM" thành timestamptz giờ VN.
func combine(d time.Time, hm string) (*time.Time, error) {
	hm = strings.TrimSpace(hm)
	if hm == "" {
		return nil, nil
	}
	t, err := time.ParseInLocation("15:04", hm[:min(5, len(hm))], platform.VN)
	if err != nil {
		return nil, platform.BadRequest("Giờ %q không hợp lệ (HH:MM)", hm)
	}
	v := time.Date(d.Year(), d.Month(), d.Day(), t.Hour(), t.Minute(), 0, 0, platform.VN)
	return &v, nil
}

func (s *Service) shiftValue(ctx context.Context, q platform.Querier, emp int64, d time.Time) (float64, *time.Time, *time.Time) {
	var wv *float64
	var st, et *string
	var night *bool
	_ = q.QueryRow(ctx, `SELECT sh.work_value::float8, to_char(sh.start_time,'HH24:MI'), to_char(sh.end_time,'HH24:MI'), sh.is_night FROM wk_schedule sc
		JOIN wk_shift sh ON sh.id = sc.shift_id WHERE sc.employee_id = $1 AND sc.work_date = $2`, emp, d).Scan(&wv, &st, &et, &night)
	if wv == nil {
		return 1, nil, nil
	}
	start, _ := combine(d, *st)
	end, _ := combine(d, *et)
	if night != nil && *night && end != nil && start != nil && !end.After(*start) {
		e := end.Add(24 * time.Hour)
		end = &e
	}
	return *wv, start, end
}

type dailyItem struct {
	EmployeeID int64   `json:"employee_id"`
	Status     string  `json:"status"`
	CheckIn    string  `json:"check_in"`
	CheckOut   string  `json:"check_out"`
	OTHours    float64 `json:"ot_hours"`
	Note       string  `json:"note"`
}

func (s *Service) saveDaily(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1101", rbac.Add) && !p.Can("1101", rbac.Edit) {
		return platform.Forbidden("Không có quyền điểm danh")
	}
	var in struct {
		Date  string      `json:"date"`
		Items []dailyItem `json:"items"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	d, err := platform.ParseDate(in.Date)
	if err != nil {
		return err
	}
	if err := s.ensureEditable(ctx, d, true); err != nil {
		return err
	}
	lv := s.leaveValue(ctx)
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		for _, it := range in.Items {
			if !validStatus[it.Status] {
				return platform.BadRequest("Trạng thái không hợp lệ cho nhân viên %d", it.EmployeeID)
			}
			if !p.CanAccessEmployee(ctx, s.DB, "1101", it.EmployeeID) {
				return platform.Forbidden("Nhân viên %d ngoài phạm vi điểm danh của bạn", it.EmployeeID)
			}
			if it.OTHours < 0 || it.OTHours > 16 {
				return platform.BadRequest("Giờ OT không hợp lệ")
			}
			sv, _, _ := s.shiftValue(ctx, tx, it.EmployeeID, d)
			ci, err := combine(d, it.CheckIn)
			if err != nil {
				return err
			}
			co, err := combine(d, it.CheckOut)
			if err != nil {
				return err
			}
			if ci != nil && co != nil && co.Before(*ci) {
				c := co.Add(24 * time.Hour) // tan ca sau nửa đêm
				co = &c
			}
			if it.Status == "ABSENT" || it.Status == "LEAVE" {
				ci, co, it.OTHours = nil, nil, 0
			}
			src := "MANAGER"
			if it.EmployeeID == p.EmpID() {
				src = "SELF"
			}
			if _, err := tx.Exec(ctx, `INSERT INTO att_record (employee_id, work_date, status, check_in, check_out, work_value, ot_hours, source, note, created_by)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,''),$10)
				ON CONFLICT (employee_id, work_date) DO UPDATE SET status=EXCLUDED.status, check_in=EXCLUDED.check_in, check_out=EXCLUDED.check_out,
				  work_value=EXCLUDED.work_value, ot_hours=EXCLUDED.ot_hours, source=EXCLUDED.source, note=EXCLUDED.note, updated_at=now(), updated_by=$10`,
				it.EmployeeID, d, it.Status, ci, co, WorkValue(it.Status, sv, lv), it.OTHours, src, it.Note, p.UserID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1101", "DAILY", "att_record", d.Format("2006-01-02"), nil, map[string]any{"count": len(in.Items)}, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true, "count": len(in.Items)})
	return nil
}

func (s *Service) checkIn(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1101", rbac.Add); err != nil {
		return err
	}
	if p.EmployeeID == nil {
		return platform.BadRequest("Tài khoản chưa gắn nhân viên")
	}
	d := platform.Today()
	if err := s.ensureEditable(ctx, d, false); err != nil {
		return err
	}
	sv, _, _ := s.shiftValue(ctx, s.DB, *p.EmployeeID, d)
	var existing *time.Time
	_ = s.DB.QueryRow(ctx, `SELECT check_in FROM att_record WHERE employee_id = $1 AND work_date = $2`, *p.EmployeeID, d).Scan(&existing)
	if existing != nil {
		return platform.Conflict("Bạn đã vào ca lúc %s", existing.In(platform.VN).Format("15:04"))
	}
	geo, err := s.checkGeo(r)
	if err != nil {
		return err
	}
	var at time.Time
	err = s.DB.QueryRow(ctx, `INSERT INTO att_record (employee_id, work_date, status, check_in, work_value, source, created_by,
			in_lat, in_lng, in_acc_m, in_dist_m, in_site_id, in_geo)
		VALUES ($1,$2,'PRESENT',now(),$3,'SELF',$4,$5,$6,$7,$8,$9,$10)
		ON CONFLICT (employee_id, work_date) DO UPDATE SET status='PRESENT', check_in=now(), work_value=EXCLUDED.work_value, source='SELF', updated_at=now(), updated_by=$4,
			in_lat=EXCLUDED.in_lat, in_lng=EXCLUDED.in_lng, in_acc_m=EXCLUDED.in_acc_m, in_dist_m=EXCLUDED.in_dist_m, in_site_id=EXCLUDED.in_site_id, in_geo=EXCLUDED.in_geo
		RETURNING check_in`, *p.EmployeeID, d, sv, p.UserID, geo.Lat, geo.Lng, geo.AccM, geo.DistM, geo.SiteID, nilIfEmpty(geo.Status)).Scan(&at)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"check_in": at.In(platform.VN).Format("15:04"), "geo": geo})
	return nil
}

func (s *Service) checkOut(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1101", rbac.Add); err != nil {
		return err
	}
	if p.EmployeeID == nil {
		return platform.BadRequest("Tài khoản chưa gắn nhân viên")
	}
	d := platform.Today()
	if err := s.ensureEditable(ctx, d, false); err != nil {
		return err
	}
	var ci *time.Time
	if err := s.DB.QueryRow(ctx, `SELECT check_in FROM att_record WHERE employee_id = $1 AND work_date = $2`, *p.EmployeeID, d).Scan(&ci); err != nil || ci == nil {
		return platform.BadRequest("Bạn chưa vào ca hôm nay")
	}
	_, _, end := s.shiftValue(ctx, s.DB, *p.EmployeeID, d)
	now := time.Now().In(platform.VN)
	ot := 0.0
	if end != nil {
		ot = OTFromCheckout(*end, now)
	}
	geo, err := s.checkGeo(r)
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `UPDATE att_record SET check_out = $3, ot_hours = GREATEST(ot_hours, $4), updated_at = now(), updated_by = $5,
			out_lat = $6, out_lng = $7, out_acc_m = $8, out_dist_m = $9, out_site_id = $10, out_geo = $11
		WHERE employee_id = $1 AND work_date = $2`, *p.EmployeeID, d, now, ot, p.UserID, geo.Lat, geo.Lng, geo.AccM, geo.DistM, geo.SiteID, nilIfEmpty(geo.Status)); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"check_out": now.Format("15:04"), "ot_hours": ot, "geo": geo})
	return nil
}

func (s *Service) myHistory(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1101", rbac.View); err != nil {
		return err
	}
	if p.EmployeeID == nil {
		platform.OK(w, map[string]any{"rows": []any{}, "today": nil})
		return nil
	}
	days := platform.QInt(r, "days", 5)
	rows, err := s.DB.Query(ctx, `SELECT d::date::text, a.status, to_char(a.check_in,'HH24:MI'), to_char(a.check_out,'HH24:MI'), a.work_value::float8, a.ot_hours::float8,
		(SELECT sh.code FROM wk_schedule sc JOIN wk_shift sh ON sh.id = sc.shift_id WHERE sc.employee_id = $1 AND sc.work_date = d::date),
		(SELECT ar.status FROM att_adjust_request ar WHERE ar.employee_id = $1 AND ar.work_date = d::date ORDER BY ar.id DESC LIMIT 1)
		FROM generate_series(current_date - ($2::int - 1), current_date, interval '1 day') d
		LEFT JOIN att_record a ON a.employee_id = $1 AND a.work_date = d::date ORDER BY d DESC`, *p.EmployeeID, days)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var d string
		var st, ci, co, sh, adj *string
		var wv, ot *float64
		if err := rows.Scan(&d, &st, &ci, &co, &wv, &ot, &sh, &adj); err != nil {
			return err
		}
		out = append(out, map[string]any{"date": d, "status": st, "check_in": ci, "check_out": co, "work_value": wv, "ot_hours": ot, "shift_code": sh, "adjust_status": adj})
	}
	var shiftLabel *string
	_ = s.DB.QueryRow(ctx, `SELECT sh.name || ' ' || to_char(sh.start_time,'HH24:MI') || '–' || to_char(sh.end_time,'HH24:MI') FROM wk_schedule sc
		JOIN wk_shift sh ON sh.id = sc.shift_id WHERE sc.employee_id = $1 AND sc.work_date = current_date`, *p.EmployeeID).Scan(&shiftLabel)
	lb, err := s.leaveBalance(ctx, *p.EmployeeID, time.Now().In(platform.VN).Year())
	if err != nil {
		return err
	}
	var hasSites bool
	_ = s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM att_site WHERE is_active AND deleted_at IS NULL)`).Scan(&hasSites)
	geoMode := platform.Param(ctx, s.DB, "ATT_GEO_MODE", "WARN")
	if !hasSites {
		geoMode = "OFF"
	}
	platform.OK(w, map[string]any{"rows": out, "today_shift": shiftLabel, "server_time": time.Now().In(platform.VN).Format(time.RFC3339),
		"leave": lb, "geo_mode": geoMode})
	return nil
}

// ===== Chấm công bù =====

func (s *Service) listAdjust(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	q := r.URL.Query()
	args := []any{}
	where := []string{"TRUE"}
	switch q.Get("view") {
	case "pending": // chờ tôi duyệt
		if err := p.Require("1103", rbac.Approve); err != nil {
			return err
		}
		args = append(args, p.UserID)
		where = append(where, "a.status = 'PENDING'", "a.created_by <> $1", p.ScopeSQL(ctx, s.DB, "1103", "a.employee_id", "e.dept_id", &args))
	case "decided":
		if err := p.Require("1103", rbac.View); err != nil {
			return err
		}
		where = append(where, "a.status <> 'PENDING'", p.ScopeSQL(ctx, s.DB, "1103", "a.employee_id", "e.dept_id", &args))
	default: // của tôi / tôi khai thay
		if err := p.Require("1102", rbac.View); err != nil {
			return err
		}
		args = append(args, p.EmpID(), p.UserID)
		where = append(where, "(a.employee_id = $1 OR a.created_by = $2)")
	}
	if st := q.Get("status"); st != "" {
		args = append(args, st)
		where = append(where, "a.status = $"+strconv.Itoa(len(args)))
	}
	rows, err := s.DB.Query(ctx, `SELECT a.id, a.req_no, a.employee_id, e.emp_code, e.full_name, COALESCE(d.name,''), a.work_date::text, a.status_req,
		to_char(a.check_in,'HH24:MI'), to_char(a.check_out,'HH24:MI'), a.work_value::float8, a.ot_hours::float8, a.reason, a.file_id,
		a.status, COALESCE(au.username,''), a.decided_at, a.reject_reason, a.created_at, COALESCE(cu.username,''),
		cur.status, cur.work_value::float8
		FROM att_adjust_request a JOIN hr_employee e ON e.id = a.employee_id
		LEFT JOIN hr_department d ON d.id = e.dept_id
		LEFT JOIN sys_user au ON au.id = a.approver_id
		LEFT JOIN sys_user cu ON cu.id = a.created_by
		LEFT JOIN att_record cur ON cur.employee_id = a.employee_id AND cur.work_date = a.work_date
		WHERE `+strings.Join(where, " AND ")+` ORDER BY a.id DESC LIMIT 300`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, emp int64
		var no, code, name, dept, wd, sreq, reason, st, approver, creator string
		var ci, co, rr, curSt *string
		var wv, ot float64
		var curWv *float64
		var fid *int64
		var decided *time.Time
		var created time.Time
		if err := rows.Scan(&id, &no, &emp, &code, &name, &dept, &wd, &sreq, &ci, &co, &wv, &ot, &reason, &fid, &st, &approver, &decided, &rr, &created, &creator, &curSt, &curWv); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "req_no": no, "employee_id": emp, "emp_code": code, "full_name": name, "dept_name": dept,
			"work_date": wd, "status_req": sreq, "check_in": ci, "check_out": co, "work_value": wv, "ot_hours": ot, "reason": reason, "file_id": fid,
			"status": st, "approver": approver, "decided_at": decided, "reject_reason": rr, "created_at": created, "created_by_name": creator,
			"current_status": curSt, "current_work_value": curWv})
	}
	platform.OK(w, out)
	return nil
}

type adjustInput struct {
	EmployeeID int64    `json:"employee_id"`
	WorkDate   string   `json:"work_date"`
	StatusReq  string   `json:"status_req"`
	CheckIn    string   `json:"check_in"`
	CheckOut   string   `json:"check_out"`
	WorkValue  *float64 `json:"work_value"`
	OTHours    float64  `json:"ot_hours"`
	Reason     string   `json:"reason"`
	FileID     *int64   `json:"file_id"`
}

func (s *Service) createAdjust(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1102", rbac.Add); err != nil {
		return err
	}
	var in adjustInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.EmployeeID == 0 {
		in.EmployeeID = p.EmpID()
	}
	if in.EmployeeID == 0 {
		return platform.BadRequest("Tài khoản chưa gắn nhân viên")
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1102", in.EmployeeID) {
		return platform.Forbidden("Không được khai báo thay nhân viên này")
	}
	if !validStatus[in.StatusReq] {
		return platform.BadRequest("Trạng thái không hợp lệ")
	}
	if strings.TrimSpace(in.Reason) == "" {
		return platform.BadRequest("Lý do là bắt buộc")
	}
	d, err := platform.ParseDate(in.WorkDate)
	if err != nil {
		return err
	}
	if err := s.ensureEditable(ctx, d, false); err != nil {
		return err
	}
	if in.OTHours < 0 || in.OTHours > 16 {
		return platform.BadRequest("Giờ OT không hợp lệ")
	}
	sv, _, _ := s.shiftValue(ctx, s.DB, in.EmployeeID, d)
	wv := WorkValue(in.StatusReq, sv, s.leaveValue(ctx))
	if in.WorkValue != nil && *in.WorkValue >= 0 && *in.WorkValue <= 3 {
		wv = *in.WorkValue
	}
	var ci, co any
	if in.CheckIn != "" {
		ci = in.CheckIn
	}
	if in.CheckOut != "" {
		co = in.CheckOut
	}
	if err := platform.OwnFile(ctx, s.DB, in.FileID, p.UserID); err != nil {
		return err
	}
	var id int64
	var no string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var err error
		if no, err = platform.NextNo(ctx, tx, "BC", time.Now()); err != nil {
			return err
		}
		return tx.QueryRow(ctx, `INSERT INTO att_adjust_request (req_no, employee_id, work_date, status_req, check_in, check_out, work_value, ot_hours, reason, file_id, created_by)
			VALUES ($1,$2,$3,$4,$5::time,$6::time,$7,$8,$9,$10,$11) RETURNING id`,
			no, in.EmployeeID, d, in.StatusReq, ci, co, wv, in.OTHours, strings.TrimSpace(in.Reason), in.FileID, p.UserID).Scan(&id)
	})
	if err != nil {
		if strings.Contains(err.Error(), "att_adjust_pending_uq") {
			return platform.Conflict("Ngày %s đã có đơn bù đang chờ duyệt", d.Format("02/01/2006"))
		}
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1102", "INSERT", "att_adjust_request", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"id": id, "req_no": no})
	return nil
}

func (s *Service) loadPending(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id int64) (*adjustInput, int64, time.Time, error) {
	var in adjustInput
	var createdBy int64
	var d time.Time
	var st string
	var ci, co *string
	err := tx.QueryRow(ctx, `SELECT employee_id, work_date, status_req, to_char(check_in,'HH24:MI'), to_char(check_out,'HH24:MI'), work_value::float8, ot_hours::float8, status, created_by
		FROM att_adjust_request WHERE id = $1 FOR UPDATE`, id).Scan(&in.EmployeeID, &d, &in.StatusReq, &ci, &co, &in.WorkValue, &in.OTHours, &st, &createdBy)
	if err != nil {
		return nil, 0, d, err
	}
	if ci != nil {
		in.CheckIn = *ci
	}
	if co != nil {
		in.CheckOut = *co
	}
	if st != "PENDING" {
		return nil, 0, d, platform.Conflict("Đơn đã được xử lý")
	}
	if createdBy == p.UserID {
		return nil, 0, d, platform.Forbidden("Người khai không được tự duyệt đơn của mình")
	}
	if p.EmployeeID != nil && in.EmployeeID == *p.EmployeeID {
		return nil, 0, d, platform.Forbidden("Không tự duyệt đơn chấm công của chính mình")
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1103", in.EmployeeID) {
		return nil, 0, d, platform.Forbidden("Nhân viên ngoài phạm vi duyệt của bạn")
	}
	d = time.Date(d.Year(), d.Month(), d.Day(), 0, 0, 0, 0, platform.VN)
	return &in, createdBy, d, nil
}

func (s *Service) approve(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1103", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		in, _, d, err := s.loadPending(ctx, tx, p, id)
		if err != nil {
			return err
		}
		if locked, _ := platform.PeriodLocked(ctx, tx, d); locked {
			return platform.BadRequest("Kỳ công đã khóa, không duyệt được")
		}
		ci, _ := combine(d, in.CheckIn)
		co, _ := combine(d, in.CheckOut)
		if ci != nil && co != nil && co.Before(*ci) {
			c := co.Add(24 * time.Hour)
			co = &c
		}
		if _, err := tx.Exec(ctx, `INSERT INTO att_record (employee_id, work_date, status, check_in, check_out, work_value, ot_hours, source, adjust_id, created_by)
			VALUES ($1,$2,$3,$4,$5,$6,$7,'ADJUST',$8,$9)
			ON CONFLICT (employee_id, work_date) DO UPDATE SET status=EXCLUDED.status, check_in=EXCLUDED.check_in, check_out=EXCLUDED.check_out,
			  work_value=EXCLUDED.work_value, ot_hours=EXCLUDED.ot_hours, source='ADJUST', adjust_id=EXCLUDED.adjust_id, updated_at=now(), updated_by=$9`,
			in.EmployeeID, d, in.StatusReq, ci, co, *in.WorkValue, in.OTHours, id, p.UserID); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE att_adjust_request SET status='APPROVED', approver_id=$2, decided_at=now() WHERE id=$1`, id, p.UserID)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1103", "APPROVE", "att_adjust_request", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) reject(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1103", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Reason string `json:"reason"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if strings.TrimSpace(in.Reason) == "" {
		return platform.BadRequest("Từ chối phải ghi lý do")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, _, _, err := s.loadPending(ctx, tx, p, id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE att_adjust_request SET status='REJECTED', approver_id=$2, decided_at=now(), reject_reason=$3 WHERE id=$1`, id, p.UserID, strings.TrimSpace(in.Reason))
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1103", "REJECT", "att_adjust_request", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// ===== Bảng công =====

// Symbol ký hiệu bảng công: X = 1 công, / = nửa công, V = vắng, P = phép.
func Symbol(status string, wv float64) string {
	switch status {
	case "PRESENT":
		if wv > 0 && wv < 1 {
			return "/"
		}
		return "X"
	case "HALF":
		return "/"
	case "ABSENT":
		return "V"
	case "LEAVE":
		return "P"
	}
	return ""
}

type tsRow struct {
	EmployeeID int64             `json:"employee_id"`
	EmpCode    string            `json:"emp_code"`
	FullName   string            `json:"full_name"`
	DeptName   string            `json:"dept_name"`
	Cells      map[string]string `json:"cells"`
	WorkDays   float64           `json:"work_days"`
	OTHours    float64           `json:"ot_hours"`
	Leave      int               `json:"leave"`
	Absent     int               `json:"absent"`
}

// Timesheet tính bảng công tháng (dùng cho 1104 và lương).
func Timesheet(ctx context.Context, db *pgxpool.Pool, p *rbac.Principal, feature string, period time.Time, deptID string) ([]*tsRow, []string, error) {
	from := period
	to := period.AddDate(0, 1, -1)
	args := []any{from, to}
	cond := "TRUE"
	if p != nil {
		cond = p.ScopeSQL(ctx, db, feature, "e.id", "e.dept_id", &args)
	}
	sql := `SELECT e.id, e.emp_code, e.full_name, COALESCE(d.name,''), a.work_date::text, a.status, a.work_value::float8, a.ot_hours::float8
		FROM hr_employee e LEFT JOIN hr_department d ON d.id = e.dept_id
		LEFT JOIN att_record a ON a.employee_id = e.id AND a.work_date BETWEEN $1 AND $2
		WHERE e.deleted_at IS NULL AND (e.status = 'ACTIVE' OR e.leave_date >= $1) AND (e.join_date IS NULL OR e.join_date <= $2) AND ` + cond
	if deptID != "" {
		args = append(args, deptID)
		sql += ` AND e.dept_id IN (WITH RECURSIVE t AS (SELECT id FROM hr_department WHERE id = $` + strconv.Itoa(len(args)) + `::bigint
			UNION SELECT c.id FROM hr_department c JOIN t ON c.parent_id = t.id) SELECT id FROM t)`
	}
	sql += " ORDER BY d.name NULLS LAST, e.emp_code, a.work_date"
	rows, err := db.Query(ctx, sql, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	idx := map[int64]*tsRow{}
	var out []*tsRow
	for rows.Next() {
		var id int64
		var code, name, dept string
		var wd, st *string
		var wv, ot *float64
		if err := rows.Scan(&id, &code, &name, &dept, &wd, &st, &wv, &ot); err != nil {
			return nil, nil, err
		}
		r := idx[id]
		if r == nil {
			r = &tsRow{EmployeeID: id, EmpCode: code, FullName: name, DeptName: dept, Cells: map[string]string{}}
			idx[id] = r
			out = append(out, r)
		}
		if wd != nil {
			r.Cells[*wd] = Symbol(*st, *wv)
			r.WorkDays += *wv
			r.OTHours += *ot
			switch *st {
			case "LEAVE":
				r.Leave++
			case "ABSENT":
				r.Absent++
			}
		}
	}
	days := []string{}
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		days = append(days, d.Format("2006-01-02"))
	}
	if out == nil {
		out = []*tsRow{}
	}
	return out, days, rows.Err()
}

func (s *Service) timesheet(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1104", rbac.View); err != nil {
		return err
	}
	pstr := r.URL.Query().Get("period")
	if pstr == "" {
		pstr = platform.Today().Format("2006-01")
	}
	period, err := platform.ValidPeriod(pstr)
	if err != nil {
		return err
	}
	rows, days, err := Timesheet(ctx, s.DB, p, "1104", period, r.URL.Query().Get("dept_id"))
	if err != nil {
		return err
	}
	locked, _ := platform.PeriodLocked(ctx, s.DB, period)
	if r.URL.Query().Get("format") == "xlsx" {
		if err := p.Require("1104", rbac.Export); err != nil {
			return err
		}
		header := []string{"Mã NV", "Họ tên", "Phòng ban"}
		widths := []float64{10, 24, 18}
		for _, d := range days {
			header = append(header, d[8:])
			widths = append(widths, 4)
		}
		header = append(header, "Tổng công", "Giờ OT", "Phép", "Vắng")
		lines := [][]any{}
		for _, r := range rows {
			l := []any{r.EmpCode, r.FullName, r.DeptName}
			for _, d := range days {
				l = append(l, r.Cells[d])
			}
			l = append(l, r.WorkDays, r.OTHours, r.Leave, r.Absent)
			lines = append(lines, l)
		}
		platform.Audit(ctx, s.DB, p.UserID, "1104", "EXPORT", "att_record", pstr, nil, nil, platform.ClientIP(r))
		return meta.WriteXLSX(w, fmt.Sprintf("Bang-cong-%s.xlsx", pstr), "Bang cong "+pstr, header, lines, widths)
	}
	platform.OK(w, map[string]any{"period": pstr, "locked": locked, "days": days, "rows": rows})
	return nil
}

func (s *Service) periods(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1106", rbac.View); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT to_char(m, 'YYYY-MM'), COALESCE(ap.status, 'OPEN'), COALESCE(u.username,''), ap.locked_at,
		(SELECT count(*) FROM att_record a WHERE a.work_date >= m::date AND a.work_date < (m + interval '1 month')::date),
		(SELECT count(*) FROM att_adjust_request q WHERE q.status = 'PENDING' AND q.work_date >= m::date AND q.work_date < (m + interval '1 month')::date)
		FROM generate_series(date_trunc('month', current_date) - interval '11 month', date_trunc('month', current_date), interval '1 month') m
		LEFT JOIN att_period ap ON ap.period = to_char(m, 'YYYY-MM')
		LEFT JOIN sys_user u ON u.id = ap.locked_by
		ORDER BY m DESC`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var per, st, by string
		var at *time.Time
		var nrec, npend int
		if err := rows.Scan(&per, &st, &by, &at, &nrec, &npend); err != nil {
			return err
		}
		out = append(out, map[string]any{"period": per, "status": st, "locked_by": by, "locked_at": at, "records": nrec, "pending_adjust": npend})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) lock(w http.ResponseWriter, r *http.Request) error {
	return s.setLock(w, r, "LOCKED")
}

func (s *Service) unlock(w http.ResponseWriter, r *http.Request) error {
	return s.setLock(w, r, "OPEN")
}

func (s *Service) setLock(w http.ResponseWriter, r *http.Request, st string) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1106", rbac.Approve); err != nil {
		return err
	}
	per := chi.URLParam(r, "period")
	if _, err := platform.ValidPeriod(per); err != nil {
		return err
	}
	if st == "OPEN" {
		var locked bool
		_ = s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM py_payroll WHERE period = $1 AND status = 'LOCKED')`, per).Scan(&locked)
		if locked {
			return platform.BadRequest("Bảng lương kỳ %s đã khóa, không mở khóa kỳ công được", per)
		}
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO att_period (period, status, locked_by, locked_at) VALUES ($1,$2,$3,now())
		ON CONFLICT (period) DO UPDATE SET status = EXCLUDED.status, locked_by = EXCLUDED.locked_by, locked_at = now()`, per, st, p.UserID); err != nil {
		return err
	}
	action := "LOCK"
	if st == "OPEN" {
		action = "UNLOCK"
	}
	platform.Audit(ctx, s.DB, p.UserID, "1106", action, "att_period", per, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func nilIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
