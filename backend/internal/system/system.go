// Package system: danh mục tính năng (Ctrl+K), vai trò & phân quyền (1002), trang chủ, badge.
package system

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct {
	DB     *pgxpool.Pool
	WMSURL string
}

func (s *Service) Routes(r chi.Router) {
	r.Get("/features", platform.H(s.features))
	r.Get("/badges", platform.H(s.badges))
	r.Get("/dashboard", platform.H(s.dashboard))
	r.Get("/admin/roles", platform.H(s.roles))
	r.Post("/admin/roles", platform.H(s.createRole))
	r.Delete("/admin/roles/{id}", platform.H(s.deleteRole))
	r.Get("/admin/roles/{id}/perms", platform.H(s.rolePerms))
	r.Put("/admin/roles/{id}/perms", platform.H(s.saveRolePerms))
	r.Get("/wms/link", platform.H(s.wmsLink))
	r.Get("/employees/options", platform.H(s.employeeOptions))
	r.Get("/departments/options", platform.H(s.deptOptions))
	r.Get("/shifts", platform.H(s.shifts))
	r.Get("/cargo-types", platform.H(s.cargoTypes))
}

// features: các tính năng người dùng có quyền xem, kèm phân hệ.
func (s *Service) features(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	rows, err := s.DB.Query(r.Context(), `SELECT f.code, f.module_code, m.name, f.name, COALESCE(f.route,''), f.screen_type, f.sort
		FROM sys_feature f JOIN sys_module m ON m.code = f.module_code
		WHERE f.is_active ORDER BY m.sort, f.sort, f.code`)
	if err != nil {
		return err
	}
	defer rows.Close()
	type feat struct {
		Code       string `json:"code"`
		Module     string `json:"module_code"`
		ModuleName string `json:"module_name"`
		Name       string `json:"name"`
		Route      string `json:"route"`
		ScreenType string `json:"screen_type"`
		Sort       int    `json:"sort"`
		Ops        string `json:"ops"`
	}
	out := []feat{}
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	for rows.Next() {
		var f feat
		if err := rows.Scan(&f.Code, &f.Module, &f.ModuleName, &f.Name, &f.Route, &f.ScreenType, &f.Sort); err != nil {
			return err
		}
		if !p.Can(f.Code, rbac.View) {
			continue
		}
		if q != "" && !strings.Contains(f.Code, q) && !strings.Contains(platform.Unaccent(f.Name), platform.Unaccent(q)) {
			continue
		}
		f.Ops = p.Perms[f.Code].Ops()
		out = append(out, f)
	}
	platform.OK(w, out)
	return nil
}

// badges: số việc chờ theo mã tính năng.
func (s *Service) badges(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	out := map[string]int{}
	if p.Can("1103", rbac.Approve) {
		args := []any{p.UserID}
		cond := p.ScopeSQL(ctx, s.DB, "1103", "a.employee_id", "e.dept_id", &args)
		var n int
		_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM att_adjust_request a JOIN hr_employee e ON e.id = a.employee_id
			WHERE a.status = 'PENDING' AND a.created_by <> $1 AND `+cond, args...).Scan(&n)
		out["1103"] = n
	}
	if p.Can("1502", rbac.View) {
		var n int
		_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM vt_ticket WHERE status = 'REVIEW' AND deleted_at IS NULL`).Scan(&n)
		out["1502"] = n
		if p.Can("1505", rbac.Approve) {
			out["1505"] = n
		}
	}
	if p.EmployeeID != nil {
		var n int
		_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM wk_task t JOIN wk_task_assignee a ON a.task_id = t.id
			WHERE a.employee_id = $1 AND t.deleted_at IS NULL AND t.status NOT IN ('DONE','CANCEL') AND a.status NOT IN ('DONE','CANCEL')
			  AND t.start_date <= current_date`, *p.EmployeeID).Scan(&n)
		out["1303"] = n
	}
	if p.Can("1401", rbac.Approve) || p.Can("1401", rbac.Edit) {
		var n int
		_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM ld_trip WHERE status = 'DRAFT' AND deleted_at IS NULL`).Scan(&n)
		out["1401"] = n
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) dashboard(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	out := map[string]any{}
	if p.EmployeeID != nil {
		var shift *string
		_ = s.DB.QueryRow(ctx, `SELECT sh.code || ' ' || to_char(sh.start_time,'HH24:MI') || '–' || to_char(sh.end_time,'HH24:MI')
			FROM wk_schedule sc JOIN wk_shift sh ON sh.id = sc.shift_id WHERE sc.employee_id = $1 AND sc.work_date = current_date`, *p.EmployeeID).Scan(&shift)
		out["today_shift"] = shift
		var st, ci, co *string
		_ = s.DB.QueryRow(ctx, `SELECT status, to_char(check_in,'HH24:MI'), to_char(check_out,'HH24:MI') FROM att_record WHERE employee_id = $1 AND work_date = current_date`,
			*p.EmployeeID).Scan(&st, &ci, &co)
		out["today_att"] = map[string]any{"status": st, "check_in": ci, "check_out": co}
		var today, overdue int
		_ = s.DB.QueryRow(ctx, `SELECT count(*) FILTER (WHERE t.start_date <= current_date AND t.due_date >= current_date),
			count(*) FILTER (WHERE t.due_date < current_date)
			FROM wk_task t JOIN wk_task_assignee a ON a.task_id = t.id
			WHERE a.employee_id = $1 AND t.deleted_at IS NULL AND t.status NOT IN ('DONE','CANCEL') AND a.status NOT IN ('DONE','CANCEL')`, *p.EmployeeID).Scan(&today, &overdue)
		out["tasks_today"] = today
		out["tasks_overdue"] = overdue
	}
	if alerts := s.hrAlerts(r, p); len(alerts) > 0 {
		out["hr_alerts"] = alerts
	}
	if p.Can("1101", rbac.View) && p.Scope("1101") != "SELF" {
		args := []any{}
		cond := p.ScopeSQL(ctx, s.DB, "1101", "e.id", "e.dept_id", &args)
		var total, present, absent, notyet int
		_ = s.DB.QueryRow(ctx, `SELECT count(*), count(*) FILTER (WHERE a.status IN ('PRESENT','HALF')),
			count(*) FILTER (WHERE a.status IN ('ABSENT','LEAVE')), count(*) FILTER (WHERE a.id IS NULL)
			FROM hr_employee e LEFT JOIN att_record a ON a.employee_id = e.id AND a.work_date = current_date
			WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND `+cond, args...).Scan(&total, &present, &absent, &notyet)
		out["att_today"] = map[string]int{"total": total, "present": present, "absent": absent, "not_yet": notyet}
	}
	if p.Can("1504", rbac.View) {
		var cnt int
		var tons, amount float64
		_ = s.DB.QueryRow(ctx, `SELECT count(*), COALESCE(sum(net_kg),0)/1000, COALESCE(sum(amount),0) FROM vt_ticket
			WHERE status = 'CONFIRMED' AND deleted_at IS NULL AND weigh_time::date = current_date`).Scan(&cnt, &tons, &amount)
		out["vehicles_today"] = map[string]any{"count": cnt, "tons": tons, "amount": amount}
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) roles(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.View); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT r.id, r.code, r.name, (SELECT count(*) FROM sys_user_role ur WHERE ur.role_id = r.id) FROM sys_role r ORDER BY r.id`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name string
		var n int
		if err := rows.Scan(&id, &code, &name, &n); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "code": code, "name": name, "user_count": n})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) createRole(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.Add); err != nil {
		return err
	}
	var in struct{ Code, Name string }
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Code = strings.ToUpper(strings.TrimSpace(in.Code))
	if in.Code == "" || strings.TrimSpace(in.Name) == "" {
		return platform.BadRequest("Cần mã và tên vai trò")
	}
	var id int64
	if err := s.DB.QueryRow(r.Context(), `INSERT INTO sys_role (code, name) VALUES ($1,$2) RETURNING id`, in.Code, in.Name).Scan(&id); err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1002", "CREATE_ROLE", "sys_role", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"id": id})
	return nil
}

func (s *Service) deleteRole(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var code string
	if err := s.DB.QueryRow(r.Context(), `SELECT code FROM sys_role WHERE id = $1`, id).Scan(&code); err != nil {
		return err
	}
	if code == "ADMIN" {
		return platform.BadRequest("Không xóa được vai trò ADMIN")
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM sys_role WHERE id = $1`, id); err != nil {
		return err
	}
	rbac.Invalidate()
	platform.Audit(r.Context(), s.DB, p.UserID, "1002", "DELETE_ROLE", "sys_role", id, code, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

type permRow struct {
	FeatureCode string `json:"feature_code"`
	ModuleCode  string `json:"module_code"`
	ModuleName  string `json:"module_name"`
	Name        string `json:"name"`
	ScreenType  string `json:"screen_type"`
	V           bool   `json:"V"`
	A           bool   `json:"A"`
	E           bool   `json:"E"`
	D           bool   `json:"D"`
	P           bool   `json:"P"`
	X           bool   `json:"X"`
	Scope       string `json:"scope"`
}

func (s *Service) rolePerms(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT f.code, f.module_code, m.name, f.name, f.screen_type,
		COALESCE(rf.can_view,false), COALESCE(rf.can_add,false), COALESCE(rf.can_edit,false), COALESCE(rf.can_delete,false),
		COALESCE(rf.can_approve,false), COALESCE(rf.can_export,false), COALESCE(rf.data_scope,'SELF')
		FROM sys_feature f JOIN sys_module m ON m.code = f.module_code
		LEFT JOIN sys_role_feature rf ON rf.feature_code = f.code AND rf.role_id = $1
		WHERE f.is_active ORDER BY m.sort, f.sort, f.code`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []permRow{}
	for rows.Next() {
		var x permRow
		if err := rows.Scan(&x.FeatureCode, &x.ModuleCode, &x.ModuleName, &x.Name, &x.ScreenType, &x.V, &x.A, &x.E, &x.D, &x.P, &x.X, &x.Scope); err != nil {
			return err
		}
		out = append(out, x)
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) saveRolePerms(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1002", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in []permRow
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	err = platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(r.Context(), `DELETE FROM sys_role_feature WHERE role_id = $1`, id); err != nil {
			return err
		}
		for _, x := range in {
			if !(x.V || x.A || x.E || x.D || x.P || x.X) {
				continue
			}
			if x.Scope != "SELF" && x.Scope != "DEPT" && x.Scope != "ALL" {
				x.Scope = "SELF"
			}
			// Có bất kỳ thao tác nào thì phải xem được
			if _, err := tx.Exec(r.Context(), `INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
				VALUES ($1,$2,true,$3,$4,$5,$6,$7,$8)`, id, x.FeatureCode, x.A, x.E, x.D, x.P, x.X, x.Scope); err != nil {
				return err
			}
		}
		platform.Audit(r.Context(), tx, p.UserID, "1002", "SAVE_PERMS", "sys_role", id, nil, in, platform.ClientIP(r))
		return nil
	})
	if err != nil {
		return err
	}
	rbac.Invalidate()
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) wmsLink(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1701", rbac.View); err != nil {
		return err
	}
	u := platform.Param(r.Context(), s.DB, "WMS_URL", s.WMSURL)
	platform.OK(w, map[string]any{"url": u})
	return nil
}

// employeeOptions: danh sách nhân viên trong phạm vi của tính năng (vd ?feature=1302&type=LOADER).
func (s *Service) employeeOptions(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	feature := r.URL.Query().Get("feature")
	if feature == "" || !p.Can(feature, rbac.View) {
		return platform.Forbidden("Không có quyền")
	}
	args := []any{}
	cond := p.ScopeSQL(r.Context(), s.DB, feature, "e.id", "e.dept_id", &args)
	sql := `SELECT e.id, e.emp_code, e.full_name, e.emp_type, e.dept_id, COALESCE(d.name,'') FROM hr_employee e
		LEFT JOIN hr_department d ON d.id = e.dept_id
		WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND ` + cond
	if t := r.URL.Query().Get("type"); t != "" {
		args = append(args, t)
		sql += " AND e.emp_type = $" + itoa(len(args))
	}
	if d := r.URL.Query().Get("dept_id"); d != "" {
		args = append(args, d)
		sql += ` AND e.dept_id IN (WITH RECURSIVE t AS (SELECT id FROM hr_department WHERE id = $` + itoa(len(args)) + `::bigint
			UNION SELECT c.id FROM hr_department c JOIN t ON c.parent_id = t.id) SELECT id FROM t)`
	}
	sql += " ORDER BY e.emp_code"
	rows, err := s.DB.Query(r.Context(), sql, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, typ, dname string
		var dept *int64
		if err := rows.Scan(&id, &code, &name, &typ, &dept, &dname); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "emp_code": code, "full_name": name, "emp_type": typ, "dept_id": dept, "dept_name": dname,
			"label": code + " – " + name})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) deptOptions(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	feature := r.URL.Query().Get("feature")
	if feature == "" || !p.Can(feature, rbac.View) {
		return platform.Forbidden("Không có quyền")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id, code, name, parent_id FROM hr_department WHERE deleted_at IS NULL ORDER BY code`)
	if err != nil {
		return err
	}
	defer rows.Close()
	allowed := map[int64]bool{}
	scope := p.Scope(feature)
	if scope == "DEPT" {
		for _, d := range p.DeptIDs(r.Context(), s.DB) {
			allowed[d] = true
		}
	}
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name string
		var parent *int64
		if err := rows.Scan(&id, &code, &name, &parent); err != nil {
			return err
		}
		if scope == "ALL" || allowed[id] || (scope == "SELF" && p.DeptID != nil && *p.DeptID == id) {
			out = append(out, map[string]any{"id": id, "code": code, "name": name, "parent_id": parent})
		}
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) shifts(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id, code, name, to_char(start_time,'HH24:MI'), to_char(end_time,'HH24:MI'), work_value::float8,
		is_night, COALESCE(color,'') FROM wk_shift WHERE deleted_at IS NULL ORDER BY code`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, st, et, color string
		var wv float64
		var night bool
		if err := rows.Scan(&id, &code, &name, &st, &et, &wv, &night, &color); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "code": code, "name": name, "start_time": st, "end_time": et, "work_value": wv, "is_night": night, "color": color})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) cargoTypes(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id, code, name FROM ld_cargo_type WHERE deleted_at IS NULL ORDER BY name`)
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
		out = append(out, map[string]any{"id": id, "code": code, "name": name})
	}
	platform.OK(w, out)
	return nil
}

func itoa(n int) string { return strconv.Itoa(n) }

// hrAlerts: cảnh báo nhân sự trên Tổng quan (theo phạm vi dữ liệu của từng tính năng).
// Ngưỡng ngày: tham số HR_ALERT_DAYS (mặc định 30).
func (s *Service) hrAlerts(r *http.Request, p *rbac.Principal) []map[string]any {
	ctx := r.Context()
	days := int(platform.ParamFloat(ctx, s.DB, "HR_ALERT_DAYS", 30))
	out := []map[string]any{}
	q := func(feature, kind, title, sql string, extra ...any) {
		if !p.Can(feature, rbac.View) {
			return
		}
		args := append([]any{}, extra...)
		cond := p.ScopeSQL(ctx, s.DB, feature, "e.id", "e.dept_id", &args)
		rows, err := s.DB.Query(ctx, strings.Replace(sql, "@SCOPE", cond, 1), args...)
		if err != nil {
			slog.Error("hr alert", "kind", kind, "err", err)
			return
		}
		defer rows.Close()
		items := []map[string]any{}
		for rows.Next() {
			var emp, info, date string
			var left int
			if rows.Scan(&emp, &info, &date, &left) == nil {
				items = append(items, map[string]any{"employee": emp, "info": info, "date": date, "days_left": left})
			}
		}
		if len(items) > 0 {
			out = append(out, map[string]any{"kind": kind, "title": title, "feature": feature, "items": items})
		}
	}
	q("1202", "CONTRACT", "Hợp đồng sắp hết hạn", `SELECT e.emp_code || ' – ' || e.full_name,
		COALESCE(c.contract_no, '') || CASE c.contract_type WHEN 'PROBATION' THEN ' (thử việc)' WHEN 'SEASONAL' THEN ' (thời vụ)' ELSE '' END,
		c.end_date::text, (c.end_date - current_date)
		FROM hr_contract c JOIN hr_employee e ON e.id = c.employee_id
		WHERE c.deleted_at IS NULL AND e.deleted_at IS NULL AND e.status = 'ACTIVE' AND c.end_date IS NOT NULL
		  AND c.end_date BETWEEN current_date - 7 AND current_date + $1::int
		  AND NOT EXISTS (SELECT 1 FROM hr_contract n WHERE n.employee_id = c.employee_id AND n.deleted_at IS NULL AND n.start_date > c.start_date)
		  AND @SCOPE ORDER BY c.end_date LIMIT 30`, days)
	q("1206", "DOCUMENT", "Giấy tờ sắp hết hạn", `SELECT e.emp_code || ' – ' || e.full_name,
		CASE g.doc_type WHEN 'CCCD' THEN 'CCCD' WHEN 'GPLX' THEN 'Giấy phép lái xe' WHEN 'HEALTH' THEN 'Giấy khám sức khỏe' WHEN 'DEGREE' THEN 'Bằng cấp' ELSE 'Giấy tờ' END
		  || COALESCE(' ' || g.doc_no, ''), g.expiry_date::text, (g.expiry_date - current_date)
		FROM hr_document g JOIN hr_employee e ON e.id = g.employee_id
		WHERE g.deleted_at IS NULL AND e.deleted_at IS NULL AND e.status = 'ACTIVE' AND g.expiry_date IS NOT NULL
		  AND g.expiry_date < current_date + $1::int AND @SCOPE ORDER BY g.expiry_date LIMIT 30`, days)
	q("1201", "BIRTHDAY", "Sinh nhật trong 30 ngày tới", `SELECT e.emp_code || ' – ' || e.full_name, COALESCE(d.name, ''), nb::date::text, (nb::date - current_date)
		FROM (SELECT e.*, make_date(extract(year FROM current_date)::int + CASE WHEN to_char(e.dob,'MMDD') < to_char(current_date,'MMDD') THEN 1 ELSE 0 END,
		        extract(month FROM e.dob)::int, CASE WHEN to_char(e.dob,'MMDD') = '0229' THEN 28 ELSE extract(day FROM e.dob)::int END) AS nb
		      FROM hr_employee e WHERE e.dob IS NOT NULL) e
		LEFT JOIN hr_department d ON d.id = e.dept_id
		WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND nb < current_date + 30 AND @SCOPE ORDER BY nb LIMIT 30`)
	return out
}
