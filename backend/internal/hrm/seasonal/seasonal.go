// Package seasonal: người làm thời vụ không có tài khoản — 1108 chấm công + số kg theo ngày, 1605 tính và trả lương.
//
// Công lưu ở att_record nên bảng công (1104) và khóa kỳ (1106) áp dụng như nhân viên thường.
// Người trong tv_worker chỉ được trả ở 1605; bảng lương 1603 bỏ qua họ để không trả trùng.
package seasonal

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct {
	DB *pgxpool.Pool
	// Editable báo lỗi nếu ngày đó không được sửa công (ngày tương lai, kỳ đã khóa…).
	Editable func(ctx context.Context, d time.Time, direct bool) error
}

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"11"}, Routes: s.Routes}
}

func (s *Service) Routes(r chi.Router) {
	r.Get("/seasonal/days", platform.H(s.days))
	r.Put("/seasonal/days", platform.H(s.saveDays))
	r.Get("/seasonal/workers", platform.H(s.workers))
	r.Post("/seasonal/workers", platform.H(s.addWorkers))
	r.Put("/seasonal/workers/{id}", platform.H(s.updateWorker))
	r.Get("/seasonal/candidates", platform.H(s.candidates))
	r.Get("/seasonal/pay", platform.H(s.pay))
	r.Get("/seasonal/pay/{id}", platform.H(s.payDetail))
	r.Get("/seasonal/payments", platform.H(s.payments))
	r.Post("/seasonal/payments", platform.H(s.createPayment))
	r.Post("/seasonal/payments/{id}/cancel", platform.H(s.cancelPayment))
}

// editable: tổ trưởng chỉ chấm trong ngày (ATT_EDIT_SAME_DAY); người có quyền Duyệt 1108 chấm bù được ngày cũ khi kỳ chưa khóa.
func (s *Service) editable(ctx context.Context, p *rbac.Principal, d time.Time) error {
	err := s.Editable(ctx, d, !p.Can("1108", rbac.Approve))
	if err != nil && !d.Equal(platform.Today()) && s.Editable(ctx, d, false) == nil {
		return platform.BadRequest("Bạn chỉ chấm được công trong ngày. Ngày cũ nhờ người có quyền Duyệt 1108 chấm bù")
	}
	return err
}

func canMoney(p *rbac.Principal) bool { return p.Can("1605", rbac.View) }

type rates struct {
	Day float64 `json:"day_rate"`
	OT  float64 `json:"ot_rate"`
	Kg  float64 `json:"kg_rate"`
}

func (x rates) check() error {
	if x.Day < 0 || x.OT < 0 || x.Kg < 0 {
		return platform.BadRequest("Đơn giá không được âm")
	}
	return nil
}

// ===== 1108 Chấm công =====

func (s *Service) days(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1108", rbac.View); err != nil {
		return err
	}
	d, err := platform.QDate(r, "date", platform.Today())
	if err != nil {
		return err
	}
	args := []any{d, d.AddDate(0, 0, 1-d.Day())}
	cond := p.ScopeSQL(ctx, s.DB, "1108", "e.id", "e.dept_id", &args)
	rows, err := s.DB.Query(ctx, `SELECT e.id, e.emp_code, e.full_name, COALESCE(e.phone,''), w.is_active,
		CASE WHEN a.status = 'LEAVE' THEN 0 ELSE a.work_value END::float8, COALESCE(a.ot_hours,0)::float8, COALESCE(v.kg,0)::float8, COALESCE(v.note,''),
		COALESCE(v.payment_id IS NOT NULL OR v.in_payroll, false),
		COALESCE(v.day_rate, w.day_rate)::float8, COALESCE(v.ot_rate, w.ot_rate)::float8, COALESCE(v.kg_rate, w.kg_rate)::float8,
		m.days::float8, m.kg::float8
		FROM tv_worker w JOIN hr_employee e ON e.id = w.employee_id
		LEFT JOIN att_record a ON a.employee_id = e.id AND a.work_date = $1
		LEFT JOIN v_tv_day v ON v.employee_id = e.id AND v.work_date = $1
		CROSS JOIN LATERAL (SELECT COALESCE(sum(x.work_value),0) AS days, COALESCE(sum(x.kg),0) AS kg FROM v_tv_day x
			WHERE x.employee_id = e.id AND x.work_date BETWEEN $2 AND $1) m
		WHERE e.deleted_at IS NULL AND (w.is_active OR a.id IS NOT NULL) AND `+cond+` ORDER BY e.emp_code`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	money := canMoney(p)
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, phone, note string
		var active, paid bool
		var wv *float64
		var ot, kg, mDays, mKg float64
		var rt rates
		if err := rows.Scan(&id, &code, &name, &phone, &active, &wv, &ot, &kg, &note, &paid, &rt.Day, &rt.OT, &rt.Kg, &mDays, &mKg); err != nil {
			return err
		}
		x := map[string]any{"employee_id": id, "emp_code": code, "full_name": name, "phone": phone, "is_active": active, "work_value": wv,
			"ot_hours": ot, "kg": kg, "note": note, "paid": paid, "month_days": mDays, "month_kg": mKg}
		if money {
			x["rates"] = rt
		}
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	res := map[string]any{"rows": out, "editable": true, "reason": ""}
	if err := s.editable(ctx, p, d); err != nil {
		res["editable"], res["reason"] = false, err.Error()
	}
	platform.OK(w, res)
	return nil
}

type dayItem struct {
	EmployeeID int64    `json:"employee_id"`
	WorkValue  *float64 `json:"work_value"` // 0 | 0.5 | 1; null = xóa chấm công ngày đó
	OTHours    float64  `json:"ot_hours"`
	Kg         float64  `json:"kg"`
	Note       string   `json:"note"`
}

// status kiểm tra một dòng chấm công và trả trạng thái tương ứng ở att_record.
func (it dayItem) status() (string, error) {
	if it.OTHours < 0 || it.OTHours > 16 {
		return "", platform.BadRequest("Giờ OT phải từ 0 đến 16")
	}
	if it.Kg < 0 || it.Kg > 1_000_000 {
		return "", platform.BadRequest("Số kg không hợp lệ")
	}
	if len([]rune(it.Note)) > 300 {
		return "", platform.BadRequest("Ghi chú tối đa 300 ký tự")
	}
	if it.WorkValue == nil {
		if it.Kg > 0 || it.OTHours > 0 {
			return "", platform.BadRequest("Có số kg hoặc OT thì phải chọn công")
		}
		return "", nil
	}
	switch *it.WorkValue {
	case 1:
		return "PRESENT", nil
	case 0.5:
		return "HALF", nil
	case 0:
		if it.Kg > 0 || it.OTHours > 0 {
			return "", platform.BadRequest("Người nghỉ thì không có kg hoặc OT")
		}
		return "ABSENT", nil
	}
	return "", platform.BadRequest("Công chỉ nhận 0, 0.5 hoặc 1")
}

func (s *Service) saveDays(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1108", rbac.Edit); err != nil {
		return err
	}
	var in struct {
		Date  string    `json:"date"`
		Items []dayItem `json:"items"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	d, err := platform.ParseDate(in.Date)
	if err != nil {
		return err
	}
	if err := s.editable(ctx, p, d); err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		for _, it := range in.Items {
			st, err := it.status()
			if err != nil {
				return err
			}
			if !p.CanAccessEmployee(ctx, s.DB, "1108", it.EmployeeID) {
				return platform.Forbidden("Có người ngoài phạm vi của bạn")
			}
			name, err := lockWorker(ctx, tx, it.EmployeeID)
			if err != nil {
				return err
			}
			var paid bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM v_tv_day WHERE employee_id = $1 AND work_date = $2 AND (payment_id IS NOT NULL OR in_payroll))`,
				it.EmployeeID, d).Scan(&paid); err != nil {
				return err
			}
			if paid {
				return platform.Conflict("%s đã được trả lương ngày %s — không sửa được", name, d.Format("02/01/2006"))
			}
			if it.WorkValue == nil {
				if _, err := tx.Exec(ctx, `DELETE FROM tv_day WHERE employee_id = $1 AND work_date = $2`, it.EmployeeID, d); err != nil {
					return err
				}
				if _, err := tx.Exec(ctx, `DELETE FROM att_record WHERE employee_id = $1 AND work_date = $2`, it.EmployeeID, d); err != nil {
					return err
				}
				continue
			}
			note := strings.TrimSpace(it.Note)
			if _, err := tx.Exec(ctx, `INSERT INTO att_record (employee_id, work_date, status, work_value, ot_hours, source, note, created_by)
				VALUES ($1,$2,$3,$4,$5,'MANAGER',NULLIF($6,''),$7)
				ON CONFLICT (employee_id, work_date) DO UPDATE SET status = EXCLUDED.status, work_value = EXCLUDED.work_value, ot_hours = EXCLUDED.ot_hours,
				  source = EXCLUDED.source, note = EXCLUDED.note, updated_at = now(), updated_by = $7`,
				it.EmployeeID, d, st, *it.WorkValue, it.OTHours, note, p.UserID); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO tv_day (employee_id, work_date, kg, note, day_rate, ot_rate, kg_rate, updated_by)
				SELECT employee_id, $2, $3, NULLIF($4,''), day_rate, ot_rate, kg_rate, $5 FROM tv_worker WHERE employee_id = $1
				ON CONFLICT (employee_id, work_date) DO UPDATE SET kg = EXCLUDED.kg, note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now()`,
				it.EmployeeID, d, it.Kg, note, p.UserID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1108", "DAILY", "tv_day", d.Format("2006-01-02"), nil, in.Items, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true, "count": len(in.Items)})
	return nil
}

// lockWorker khóa dòng người thời vụ để chấm công, đổi giá và trả lương không chen nhau.
func lockWorker(ctx context.Context, tx pgx.Tx, id int64) (string, error) {
	var name string
	err := tx.QueryRow(ctx, `SELECT e.full_name FROM tv_worker w JOIN hr_employee e ON e.id = w.employee_id WHERE w.employee_id = $1 FOR UPDATE OF w`, id).Scan(&name)
	if err == pgx.ErrNoRows {
		return "", platform.NotFound("Không tìm thấy người thời vụ")
	}
	return name, err
}

// ===== Danh sách người =====

func (s *Service) workers(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1108", rbac.View) {
		return platform.Forbidden("Không có quyền")
	}
	args := []any{}
	cond := p.ScopeSQL(ctx, s.DB, "1108", "e.id", "e.dept_id", &args)
	rows, err := s.DB.Query(ctx, `SELECT e.id, e.emp_code, e.full_name, COALESCE(e.phone,''), COALESCE(e.id_number,''), COALESCE(e.note,''), w.is_active,
		w.day_rate::float8, w.ot_rate::float8, w.kg_rate::float8
		FROM tv_worker w JOIN hr_employee e ON e.id = w.employee_id WHERE e.deleted_at IS NULL AND `+cond+` ORDER BY w.is_active DESC, e.emp_code`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, phone, idno, note string
		var active bool
		var rt rates
		if err := rows.Scan(&id, &code, &name, &phone, &idno, &note, &active, &rt.Day, &rt.OT, &rt.Kg); err != nil {
			return err
		}
		x := map[string]any{"employee_id": id, "emp_code": code, "full_name": name, "phone": phone, "id_number": idno, "note": note, "is_active": active}
		if canMoney(p) {
			x["rates"] = rt
		}
		out = append(out, x)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

// candidates: nhân viên thời vụ / công nhật có sẵn ở 1201 mà chưa đưa vào danh sách.
func (s *Service) candidates(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1108", rbac.Add); err != nil {
		return err
	}
	args := []any{}
	cond := p.ScopeSQL(ctx, s.DB, "1108", "e.id", "e.dept_id", &args)
	rows, err := s.DB.Query(ctx, `SELECT e.id, e.emp_code, e.full_name FROM hr_employee e
		WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND e.emp_type IN ('SEASONAL','DAILY','LOADER')
		AND NOT EXISTS (SELECT 1 FROM tv_worker w WHERE w.employee_id = e.id) AND `+cond+` ORDER BY e.emp_code`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name string
		if err := rows.Scan(&id, &code, &name); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "emp_code": code, "full_name": name})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

// CleanNames tách danh sách tên (mỗi dòng một người), bỏ dòng trống và khoảng trắng thừa.
func CleanNames(in []string) []string {
	out := []string{}
	for _, n := range in {
		if n = strings.Join(strings.Fields(n), " "); n != "" {
			out = append(out, n)
		}
	}
	return out
}

func (s *Service) addWorkers(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1108", rbac.Add); err != nil {
		return err
	}
	var in struct {
		Names       []string `json:"names"`
		EmployeeIDs []int64  `json:"employee_ids"` // chuyển nhân viên có sẵn
		Phone       string   `json:"phone"`
		rates
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	names := CleanNames(in.Names)
	if len(names)+len(in.EmployeeIDs) == 0 {
		return platform.BadRequest("Nhập tên ít nhất một người")
	}
	if len(names) > 100 {
		return platform.BadRequest("Mỗi lần thêm tối đa 100 người")
	}
	for _, n := range names {
		if len([]rune(n)) > 200 {
			return platform.BadRequest("Tên tối đa 200 ký tự")
		}
	}
	if err := in.check(); err != nil {
		return err
	}
	if !p.Can("1605", rbac.Edit) {
		in.rates = rates{}
	}
	phone := ""
	if len(names) == 1 {
		phone = strings.TrimSpace(in.Phone)
	}
	ids := []int64{}
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		add := func(id int64, created bool) error {
			ids = append(ids, id)
			_, err := tx.Exec(ctx, `INSERT INTO tv_worker (employee_id, day_rate, ot_rate, kg_rate, created_here, created_by) VALUES ($1,$2,$3,$4,$5,$6)`,
				id, in.Day, in.OT, in.Kg, created, p.UserID)
			return err
		}
		for _, n := range names {
			code, err := platform.NextCode(ctx, tx, "TV", 4)
			if err != nil {
				return err
			}
			var id int64
			if err := tx.QueryRow(ctx, `INSERT INTO hr_employee (emp_code, full_name, phone, dept_id, emp_type, salary_type, join_date, created_by)
				VALUES ($1,$2,NULLIF($3,''),$4,'SEASONAL','DAY',$5,$6) RETURNING id`, code, n, phone, p.DeptID, platform.Today(), p.UserID).Scan(&id); err != nil {
				return err
			}
			if err := add(id, true); err != nil {
				return err
			}
		}
		for _, id := range in.EmployeeIDs {
			if !p.CanAccessEmployee(ctx, s.DB, "1108", id) {
				return platform.Forbidden("Nhân viên ngoài phạm vi của bạn")
			}
			var ok bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM hr_employee WHERE id = $1 AND deleted_at IS NULL AND status = 'ACTIVE'
				AND emp_type IN ('SEASONAL','DAILY','LOADER'))`, id).Scan(&ok); err != nil {
				return err
			}
			if !ok {
				return platform.BadRequest("Chỉ chuyển được nhân viên thời vụ, công nhật hoặc bốc xếp đang làm")
			}
			if err := add(id, false); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1108", "INSERT", "tv_worker", ids, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"ids": ids, "count": len(ids)})
	return nil
}

func (s *Service) updateWorker(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1108", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		FullName string `json:"full_name"`
		Phone    string `json:"phone"`
		IDNumber string `json:"id_number"`
		Note     string `json:"note"`
		IsActive bool   `json:"is_active"`
		Rates    *rates `json:"rates"`
		// ApplyUnpaid: áp giá mới cho cả các ngày đã làm nhưng chưa trả.
		ApplyUnpaid bool `json:"apply_unpaid"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	name := CleanNames([]string{in.FullName})
	if len(name) == 0 || len([]rune(name[0])) > 200 {
		return platform.BadRequest("Nhập họ tên (tối đa 200 ký tự)")
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1108", id) {
		return platform.Forbidden("Ngoài phạm vi của bạn")
	}
	if in.Rates != nil {
		if err := p.Require("1605", rbac.Edit); err != nil {
			return err
		}
		if err := in.Rates.check(); err != nil {
			return err
		}
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := lockWorker(ctx, tx, id); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE hr_employee SET full_name = $2, phone = NULLIF($3,''), id_number = NULLIF($4,''), note = NULLIF($5,''),
			updated_at = now(), updated_by = $6 WHERE id = $1`, id, name[0], strings.TrimSpace(in.Phone), strings.TrimSpace(in.IDNumber), strings.TrimSpace(in.Note), p.UserID); err != nil {
			return err
		}
		// Hồ sơ tạo ở đây thì nghỉ thời vụ = nghỉ hẳn, để không còn hiện ở các màn chọn nhân viên
		if _, err := tx.Exec(ctx, `UPDATE hr_employee e SET status = CASE WHEN $2 THEN 'ACTIVE' ELSE 'LEFT' END, leave_date = CASE WHEN $2 THEN NULL ELSE $3::date END
			FROM tv_worker w WHERE w.employee_id = e.id AND e.id = $1 AND w.created_here AND w.is_active <> $2`, id, in.IsActive, platform.Today()); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE tv_worker SET is_active = $2, updated_at = now(), updated_by = $3 WHERE employee_id = $1`, id, in.IsActive, p.UserID); err != nil {
			return err
		}
		if in.Rates == nil {
			return nil
		}
		if in.ApplyUnpaid {
			if _, err := tx.Exec(ctx, `UPDATE tv_day SET day_rate = $2, ot_rate = $3, kg_rate = $4 WHERE employee_id = $1 AND payment_id IS NULL`,
				id, in.Rates.Day, in.Rates.OT, in.Rates.Kg); err != nil {
				return err
			}
		} else if err := snapshot(ctx, tx, id, nil, nil); err != nil { // giữ giá cũ cho ngày chấm ở 1101
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE tv_worker SET day_rate = $2, ot_rate = $3, kg_rate = $4 WHERE employee_id = $1`, id, in.Rates.Day, in.Rates.OT, in.Rates.Kg)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1108", "UPDATE", "tv_worker", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// snapshot tạo dòng tv_day (chốt đơn giá hiện hành) cho những ngày công chấm ở màn khác nên chưa có.
func snapshot(ctx context.Context, tx pgx.Tx, id int64, from, to *time.Time) error {
	_, err := tx.Exec(ctx, `INSERT INTO tv_day (employee_id, work_date, day_rate, ot_rate, kg_rate)
		SELECT a.employee_id, a.work_date, w.day_rate, w.ot_rate, w.kg_rate FROM att_record a JOIN tv_worker w ON w.employee_id = a.employee_id
		WHERE a.employee_id = $1 AND ($2::date IS NULL OR a.work_date >= $2) AND ($3::date IS NULL OR a.work_date <= $3)
		ON CONFLICT (employee_id, work_date) DO NOTHING`, id, from, to)
	return err
}

// ===== 1605 Lương thời vụ =====

func qRange(r *http.Request) (time.Time, time.Time, error) {
	today := platform.Today()
	from, err := platform.QDate(r, "from", today.AddDate(0, 0, 1-today.Day()))
	if err != nil {
		return from, from, err
	}
	to, err := platform.QDate(r, "to", today)
	if err != nil {
		return from, to, err
	}
	if to.Before(from) {
		return from, to, platform.BadRequest("Khoảng ngày không hợp lệ")
	}
	return from, to, nil
}

func (s *Service) pay(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1605", rbac.View); err != nil {
		return err
	}
	from, to, err := qRange(r)
	if err != nil {
		return err
	}
	args := []any{from, to}
	cond := p.ScopeSQL(ctx, s.DB, "1605", "e.id", "e.dept_id", &args)
	if r.URL.Query().Get("format") == "xlsx" {
		return s.export(w, r, from, to, cond, args)
	}
	const open = `FILTER (WHERE v.payment_id IS NULL)`
	rows, err := s.DB.Query(ctx, `SELECT e.id, e.emp_code, e.full_name, COALESCE(e.phone,''),
		sum(v.work_value)::float8, sum(v.ot_hours)::float8, sum(v.kg)::float8, sum(v.amount)::float8,
		COALESCE(sum(v.work_value) `+open+`,0)::float8, COALESCE(sum(v.ot_hours) `+open+`,0)::float8, COALESCE(sum(v.kg) `+open+`,0)::float8,
		COALESCE(sum(v.amount) `+open+`,0)::float8,
		COALESCE(bool_or(v.amount = 0 AND (v.work_value > 0 OR v.kg > 0)) `+open+`, false)
		FROM v_tv_day v JOIN hr_employee e ON e.id = v.employee_id
		WHERE v.work_date BETWEEN $1 AND $2 AND NOT v.in_payroll AND `+cond+`
		GROUP BY e.id HAVING sum(v.work_value) > 0 OR sum(v.kg) > 0 ORDER BY e.emp_code`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, phone string
		var d, ot, kg, amt, od, oot, okg, oamt float64
		var noRate bool
		if err := rows.Scan(&id, &code, &name, &phone, &d, &ot, &kg, &amt, &od, &oot, &okg, &oamt, &noRate); err != nil {
			return err
		}
		out = append(out, map[string]any{"employee_id": id, "emp_code": code, "full_name": name, "phone": phone, "work_days": d, "ot_hours": ot, "kg": kg, "amount": amt,
			"unpaid_days": od, "unpaid_ot": oot, "unpaid_kg": okg, "unpaid": oamt, "paid": amt - oamt, "no_rate": noRate})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) export(w http.ResponseWriter, r *http.Request, from, to time.Time, cond string, args []any) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1605", rbac.Export); err != nil {
		return err
	}
	rows, err := s.DB.Query(ctx, `SELECT e.emp_code, e.full_name, to_char(v.work_date,'DD/MM/YYYY'), v.work_value::float8, v.ot_hours::float8, v.kg::float8,
		v.day_rate::float8, v.ot_rate::float8, v.kg_rate::float8, v.amount::float8, COALESCE(t.pay_no,''), COALESCE(v.note,'')
		FROM v_tv_day v JOIN hr_employee e ON e.id = v.employee_id LEFT JOIN tv_payment t ON t.id = v.payment_id
		WHERE v.work_date BETWEEN $1 AND $2 AND NOT v.in_payroll AND `+cond+` ORDER BY e.emp_code, v.work_date`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := [][]any{}
	var days, ot, kg, amt float64
	for rows.Next() {
		var code, name, d, no, note string
		var a, b, c, r1, r2, r3, m float64
		if err := rows.Scan(&code, &name, &d, &a, &b, &c, &r1, &r2, &r3, &m, &no, &note); err != nil {
			return err
		}
		days, ot, kg, amt = days+a, ot+b, kg+c, amt+m
		out = append(out, []any{code, name, d, a, b, c, r1, r2, r3, m, no, note})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	out = append(out, []any{"", "TỔNG CỘNG", "", days, ot, kg, "", "", "", amt})
	platform.Audit(ctx, s.DB, p.UserID, "1605", "EXPORT", "tv_day", from.Format("2006-01-02"), nil, nil, platform.ClientIP(r))
	return meta.WriteXLSX(w, "Luong-thoi-vu-"+from.Format("20060102")+"-"+to.Format("20060102")+".xlsx", "Thoi vu",
		[]string{"Mã", "Họ tên", "Ngày", "Công", "Giờ OT", "Số kg", "Giá ngày", "Giá giờ OT", "Giá kg", "Thành tiền", "Phiếu trả", "Ghi chú"}, out,
		[]float64{10, 24, 12, 8, 8, 12, 12, 12, 10, 14, 14, 30})
}

func (s *Service) payDetail(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1605", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	from, to, err := qRange(r)
	if err != nil {
		return err
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1605", id) {
		return platform.Forbidden("Ngoài phạm vi của bạn")
	}
	rows, err := s.DB.Query(ctx, `SELECT v.work_date::text, v.work_value::float8, v.ot_hours::float8, v.kg::float8, v.day_rate::float8, v.ot_rate::float8, v.kg_rate::float8,
		v.amount::float8, COALESCE(t.pay_no,''), COALESCE(v.note,'') FROM v_tv_day v LEFT JOIN tv_payment t ON t.id = v.payment_id
		WHERE v.employee_id = $1 AND v.work_date BETWEEN $2 AND $3 AND NOT v.in_payroll ORDER BY v.work_date`, id, from, to)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var d, no, note string
		var wv, ot, kg, amt float64
		var rt rates
		if err := rows.Scan(&d, &wv, &ot, &kg, &rt.Day, &rt.OT, &rt.Kg, &amt, &no, &note); err != nil {
			return err
		}
		out = append(out, map[string]any{"work_date": d, "work_value": wv, "ot_hours": ot, "kg": kg, "rates": rt, "amount": amt, "pay_no": no, "note": note})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) createPayment(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1605", rbac.Approve); err != nil {
		return err
	}
	var in struct {
		EmployeeID int64   `json:"employee_id"`
		From       string  `json:"from"`
		To         string  `json:"to"`
		Expected   float64 `json:"expected"` // số tiền đang hiện trên màn hình
		Deduction  float64 `json:"deduction"`
		Note       string  `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	from, err := platform.ParseDate(in.From)
	if err != nil {
		return err
	}
	to, err := platform.ParseDate(in.To)
	if err != nil {
		return err
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1605", in.EmployeeID) {
		return platform.Forbidden("Ngoài phạm vi của bạn")
	}
	var no string
	var id int64
	var net float64
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := lockWorker(ctx, tx, in.EmployeeID); err != nil {
			return err
		}
		// Khóa các ngày công trước khi cộng tiền để màn khác không sửa giữa chừng
		if _, err := tx.Exec(ctx, `SELECT 1 FROM att_record WHERE employee_id = $1 AND work_date BETWEEN $2 AND $3 FOR UPDATE`, in.EmployeeID, from, to); err != nil {
			return err
		}
		if err := snapshot(ctx, tx, in.EmployeeID, &from, &to); err != nil {
			return err
		}
		const cond = `employee_id = $1 AND work_date BETWEEN $2 AND $3 AND payment_id IS NULL AND NOT in_payroll`
		var days, ot, kg, gross float64
		if err := tx.QueryRow(ctx, `SELECT COALESCE(sum(work_value),0)::float8, COALESCE(sum(ot_hours),0)::float8, COALESCE(sum(kg),0)::float8, COALESCE(sum(amount),0)::float8
			FROM v_tv_day WHERE `+cond, in.EmployeeID, from, to).Scan(&days, &ot, &kg, &gross); err != nil {
			return err
		}
		if gross <= 0 {
			return platform.Conflict("Không còn khoản nào chưa trả trong khoảng ngày này (hoặc chưa đặt đơn giá)")
		}
		if gross != in.Expected {
			return platform.Conflict("Số tiền vừa thay đổi (%.0f đ) — tải lại rồi kiểm tra trước khi trả", gross)
		}
		if in.Deduction < 0 || in.Deduction != float64(int64(in.Deduction)) || in.Deduction > gross {
			return platform.BadRequest("Khoản trừ phải là số nguyên từ 0 đến số tiền được nhận")
		}
		net = gross - in.Deduction
		var err error
		if no, err = platform.NextNo(ctx, tx, "TV", time.Now()); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `INSERT INTO tv_payment (pay_no, employee_id, from_date, to_date, work_days, ot_hours, kg, gross, deduction, net, note, paid_by)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NULLIF($11,''),$12) RETURNING id`,
			no, in.EmployeeID, from, to, days, ot, kg, gross, in.Deduction, net, strings.TrimSpace(in.Note), p.UserID).Scan(&id); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE tv_day SET payment_id = $4 WHERE employee_id = $1 AND work_date IN (SELECT work_date FROM v_tv_day WHERE `+cond+`)`,
			in.EmployeeID, from, to, id)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1605", "PAY", "tv_payment", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id, "pay_no": no, "net": net})
	return nil
}

func (s *Service) payments(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1605", rbac.View); err != nil {
		return err
	}
	args := []any{}
	cond := p.ScopeSQL(ctx, s.DB, "1605", "e.id", "e.dept_id", &args)
	rows, err := s.DB.Query(ctx, `SELECT t.id, t.pay_no, e.emp_code, e.full_name, t.from_date::text, t.to_date::text, t.work_days::float8, t.ot_hours::float8, t.kg::float8,
		t.gross::float8, t.deduction::float8, t.net::float8, COALESCE(t.note,''), t.paid_at, u.username, t.cancelled_at, COALESCE(t.cancel_note,'')
		FROM tv_payment t JOIN hr_employee e ON e.id = t.employee_id JOIN sys_user u ON u.id = t.paid_by
		WHERE `+cond+` ORDER BY t.id DESC LIMIT 300`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var no, code, name, from, to, note, by, cn string
		var d, ot, kg, g, ded, net float64
		var at time.Time
		var ca *time.Time
		if err := rows.Scan(&id, &no, &code, &name, &from, &to, &d, &ot, &kg, &g, &ded, &net, &note, &at, &by, &ca, &cn); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "pay_no": no, "emp_code": code, "full_name": name, "from_date": from, "to_date": to, "work_days": d, "ot_hours": ot,
			"kg": kg, "gross": g, "deduction": ded, "net": net, "note": note, "paid_at": at, "paid_by": by, "cancelled_at": ca, "cancel_note": cn})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) cancelPayment(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1605", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Note string `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.Note = strings.TrimSpace(in.Note); in.Note == "" {
		return platform.BadRequest("Ghi lý do hủy phiếu trả")
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var emp int64
		if err := tx.QueryRow(ctx, `SELECT employee_id FROM tv_payment WHERE id = $1`, id).Scan(&emp); err != nil {
			return err
		}
		if !p.CanAccessEmployee(ctx, s.DB, "1605", emp) {
			return platform.Forbidden("Ngoài phạm vi của bạn")
		}
		if _, err := lockWorker(ctx, tx, emp); err != nil {
			return err
		}
		ct, err := tx.Exec(ctx, `UPDATE tv_payment SET cancelled_at = now(), cancelled_by = $2, cancel_note = $3 WHERE id = $1 AND cancelled_at IS NULL`, id, p.UserID, in.Note)
		if err != nil {
			return err
		}
		if ct.RowsAffected() == 0 {
			return platform.Conflict("Phiếu này đã hủy")
		}
		_, err = tx.Exec(ctx, `UPDATE tv_day SET payment_id = NULL WHERE payment_id = $1`, id)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1605", "CANCEL", "tv_payment", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
