package people

import (
	"context"
	"log/slog"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct{ DB *pgxpool.Pool }

func (s *Service) Module() module.Module {
	registerHooks()
	return module.Module{Codes: []string{"12"}, Routes: s.routes, Dashboard: func(ctx context.Context, p *rbac.Principal, out map[string]any) {
		if a := s.alerts(ctx, p); len(a) > 0 {
			out["hr_alerts"] = a
		}
	}}
}

// alerts: cảnh báo nhân sự trên Tổng quan (theo phạm vi dữ liệu của từng tính năng).
// Ngưỡng ngày: tham số HR_ALERT_DAYS (mặc định 30).
func (s *Service) alerts(ctx context.Context, p *rbac.Principal) []map[string]any {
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
