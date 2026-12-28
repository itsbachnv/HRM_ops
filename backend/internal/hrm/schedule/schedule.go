// Package schedule: 1301 Lịch làm việc, 1304 Xếp ca.
package schedule

import (
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct{ DB *pgxpool.Pool }

func (s *Service) Routes(r chi.Router) {
	r.Get("/calendar", platform.H(s.calendar))
	r.Get("/schedule", platform.H(s.getSchedule))
	r.Put("/schedule", platform.H(s.putSchedule))
}

type dayShift struct {
	ID    int64   `json:"id"`
	Code  string  `json:"code"`
	Name  string  `json:"name"`
	Start string  `json:"start_time"`
	End   string  `json:"end_time"`
	Color string  `json:"color"`
	Value float64 `json:"work_value"`
}

type dayTask struct {
	ID       int64   `json:"id"`
	TaskNo   string  `json:"task_no"`
	Title    string  `json:"title"`
	Status   string  `json:"status"`
	MyStatus string  `json:"my_status"`
	Priority int     `json:"priority"`
	Start    string  `json:"start_date"`
	Due      string  `json:"due_date"`
	Overdue  bool    `json:"overdue"`
	DoneAt   *string `json:"done_at"`
}

type day struct {
	Date      string         `json:"date"`
	Scheduled bool           `json:"scheduled"` // có dòng xếp ca (shift null = nghỉ)
	Shift     *dayShift      `json:"shift"`
	Att       map[string]any `json:"att"`
	Tasks     []dayTask      `json:"tasks"`
}

func (s *Service) calendar(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1301", rbac.View); err != nil {
		return err
	}
	emp := platform.QInt(r, "employee_id", p.EmpID())
	if emp == 0 {
		return platform.BadRequest("Tài khoản chưa gắn nhân viên")
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1301", emp) {
		return platform.Forbidden("Ngoài phạm vi dữ liệu của bạn")
	}
	today := platform.Today()
	from, err := platform.QDate(r, "from", time.Date(today.Year(), today.Month(), 1, 0, 0, 0, 0, platform.VN))
	if err != nil {
		return err
	}
	to, err := platform.QDate(r, "to", from.AddDate(0, 1, -1))
	if err != nil {
		return err
	}
	if to.Sub(from) > 62*24*time.Hour || to.Before(from) {
		return platform.BadRequest("Khoảng ngày không hợp lệ (tối đa 62 ngày)")
	}
	days := map[string]*day{}
	order := []string{}
	for d := from; !d.After(to); d = d.AddDate(0, 0, 1) {
		k := d.Format("2006-01-02")
		days[k] = &day{Date: k, Tasks: []dayTask{}}
		order = append(order, k)
	}
	rows, err := s.DB.Query(ctx, `SELECT sc.work_date::text, sh.id, sh.code, sh.name, to_char(sh.start_time,'HH24:MI'), to_char(sh.end_time,'HH24:MI'),
		COALESCE(sh.color,''), sh.work_value::float8
		FROM wk_schedule sc LEFT JOIN wk_shift sh ON sh.id = sc.shift_id
		WHERE sc.employee_id = $1 AND sc.work_date BETWEEN $2 AND $3`, emp, from, to)
	if err != nil {
		return err
	}
	for rows.Next() {
		var d string
		var id *int64
		var code, name, st, et, color *string
		var wv *float64
		if err := rows.Scan(&d, &id, &code, &name, &st, &et, &color, &wv); err != nil {
			rows.Close()
			return err
		}
		if x := days[d]; x != nil {
			x.Scheduled = true
			if id != nil {
				x.Shift = &dayShift{ID: *id, Code: *code, Name: *name, Start: *st, End: *et, Color: *color, Value: *wv}
			}
		}
	}
	rows.Close()
	rows, err = s.DB.Query(ctx, `SELECT work_date::text, status, to_char(check_in,'HH24:MI'), to_char(check_out,'HH24:MI'), work_value::float8, ot_hours::float8, source
		FROM att_record WHERE employee_id = $1 AND work_date BETWEEN $2 AND $3`, emp, from, to)
	if err != nil {
		return err
	}
	for rows.Next() {
		var d, st, src string
		var ci, co *string
		var wv, ot float64
		if err := rows.Scan(&d, &st, &ci, &co, &wv, &ot, &src); err != nil {
			rows.Close()
			return err
		}
		if x := days[d]; x != nil {
			x.Att = map[string]any{"status": st, "check_in": ci, "check_out": co, "work_value": wv, "ot_hours": ot, "source": src}
		}
	}
	rows.Close()
	rows, err = s.DB.Query(ctx, `SELECT t.id, t.task_no, t.title, t.status, a.status, t.priority, t.start_date, t.due_date,
		to_char(COALESCE(a.done_at, t.completed_at) AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM-DD')
		FROM wk_task t JOIN wk_task_assignee a ON a.task_id = t.id
		WHERE a.employee_id = $1 AND t.deleted_at IS NULL AND t.status <> 'CANCEL' AND a.status <> 'CANCEL'
		  AND (t.start_date <= $3 AND t.due_date >= $2 OR COALESCE(a.done_at, t.completed_at)::date BETWEEN $2 AND $3
		       OR (a.status <> 'DONE' AND t.status <> 'DONE' AND t.due_date < $2 AND $2 <= current_date))`, emp, from, to)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var t dayTask
		var sd, dd time.Time
		if err := rows.Scan(&t.ID, &t.TaskNo, &t.Title, &t.Status, &t.MyStatus, &t.Priority, &sd, &dd, &t.DoneAt); err != nil {
			return err
		}
		t.Start, t.Due = sd.Format("2006-01-02"), dd.Format("2006-01-02")
		done := t.MyStatus == "DONE" || t.Status == "DONE"
		t.Overdue = !done && dd.Before(today)
		if done {
			if t.DoneAt != nil && days[*t.DoneAt] != nil {
				days[*t.DoneAt].Tasks = append(days[*t.DoneAt].Tasks, t)
			}
			continue
		}
		for d := sd; !d.After(dd); d = d.AddDate(0, 0, 1) {
			if x := days[d.Format("2006-01-02")]; x != nil {
				x.Tasks = append(x.Tasks, t)
			}
		}
		// Việc quá hạn chưa xong: hiện thêm ở hôm nay
		if t.Overdue {
			if x := days[today.Format("2006-01-02")]; x != nil {
				x.Tasks = append(x.Tasks, t)
			}
		}
	}
	out := make([]*day, 0, len(order))
	for _, k := range order {
		out = append(out, days[k])
	}
	var name string
	_ = s.DB.QueryRow(ctx, `SELECT emp_code || ' – ' || full_name FROM hr_employee WHERE id = $1`, emp).Scan(&name)
	platform.OK(w, map[string]any{"employee_id": emp, "employee_name": name, "days": out})
	return nil
}

// getSchedule: lưới nhân viên × ngày cho 1304.
func (s *Service) getSchedule(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1304", rbac.View); err != nil {
		return err
	}
	today := platform.Today()
	monday := today.AddDate(0, 0, -((int(today.Weekday()) + 6) % 7))
	from, err := platform.QDate(r, "from", monday)
	if err != nil {
		return err
	}
	to, err := platform.QDate(r, "to", from.AddDate(0, 0, 6))
	if err != nil {
		return err
	}
	if to.Sub(from) > 31*24*time.Hour || to.Before(from) {
		return platform.BadRequest("Khoảng ngày không hợp lệ (tối đa 31 ngày)")
	}
	args := []any{from, to}
	cond := p.ScopeSQL(ctx, s.DB, "1304", "e.id", "e.dept_id", &args)
	sql := `SELECT e.id, e.emp_code, e.full_name, COALESCE(d.name,''),
		COALESCE((SELECT json_object_agg(sc.work_date::text, COALESCE(sc.shift_id, 0))
		  FROM wk_schedule sc WHERE sc.employee_id = e.id AND sc.work_date BETWEEN $1 AND $2), '{}')::text
		FROM hr_employee e LEFT JOIN hr_department d ON d.id = e.dept_id
		WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND ` + cond
	if dept := r.URL.Query().Get("dept_id"); dept != "" {
		args = append(args, dept)
		sql += ` AND e.dept_id IN (WITH RECURSIVE t AS (SELECT id FROM hr_department WHERE id = $` + itoa(len(args)) + `::bigint
			UNION SELECT c.id FROM hr_department c JOIN t ON c.parent_id = t.id) SELECT id FROM t)`
	}
	sql += ` ORDER BY d.name NULLS LAST, e.emp_code`
	rows, err := s.DB.Query(ctx, sql, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, dept, cells string
		if err := rows.Scan(&id, &code, &name, &dept, &cells); err != nil {
			return err
		}
		out = append(out, map[string]any{"employee_id": id, "emp_code": code, "full_name": name, "dept_name": dept, "cells": rawJSON(cells)})
	}
	platform.OK(w, map[string]any{"from": from.Format("2006-01-02"), "to": to.Format("2006-01-02"), "rows": out})
	return nil
}

type rawJSON string

func (r rawJSON) MarshalJSON() ([]byte, error) { return []byte(r), nil }

// putSchedule: xếp ca hàng loạt. shift_id = null → ngày nghỉ, clear = true → xóa xếp ca.
func (s *Service) putSchedule(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1304", rbac.Edit) && !p.Can("1304", rbac.Add) {
		return platform.Forbidden("Không có quyền xếp ca")
	}
	var in []struct {
		EmployeeID int64  `json:"employee_id"`
		WorkDate   string `json:"work_date"`
		ShiftID    *int64 `json:"shift_id"`
		Clear      bool   `json:"clear"`
		Note       string `json:"note"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if len(in) > 5000 {
		return platform.BadRequest("Quá nhiều ô (tối đa 5000)")
	}
	checked := map[int64]bool{}
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		for _, x := range in {
			if !checked[x.EmployeeID] {
				if !p.CanAccessEmployee(ctx, s.DB, "1304", x.EmployeeID) {
					return platform.Forbidden("Nhân viên %d ngoài phạm vi", x.EmployeeID)
				}
				checked[x.EmployeeID] = true
			}
			d, err := platform.ParseDate(x.WorkDate)
			if err != nil {
				return err
			}
			if x.Clear {
				if _, err := tx.Exec(ctx, `DELETE FROM wk_schedule WHERE employee_id = $1 AND work_date = $2`, x.EmployeeID, d); err != nil {
					return err
				}
				continue
			}
			if x.ShiftID != nil && *x.ShiftID == 0 {
				x.ShiftID = nil
			}
			if _, err := tx.Exec(ctx, `INSERT INTO wk_schedule (employee_id, work_date, shift_id, note, updated_at, updated_by)
				VALUES ($1,$2,$3,NULLIF($4,''),now(),$5)
				ON CONFLICT (employee_id, work_date) DO UPDATE SET shift_id = EXCLUDED.shift_id, note = EXCLUDED.note,
				  updated_at = now(), updated_by = EXCLUDED.updated_by`, x.EmployeeID, d, x.ShiftID, x.Note, p.UserID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1304", "SCHEDULE", "wk_schedule", "", nil, map[string]any{"cells": len(in)}, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true, "count": len(in)})
	return nil
}

func itoa(n int) string {
	b := []byte{}
	for n > 0 {
		b = append([]byte{byte('0' + n%10)}, b...)
		n /= 10
	}
	if len(b) == 0 {
		return "0"
	}
	return string(b)
}
