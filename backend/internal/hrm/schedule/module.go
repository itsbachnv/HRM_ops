package schedule

import (
	"context"
	"net/http"

	"github.com/go-chi/chi/v5"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"13"}, Routes: s.Routes, Dashboard: s.dashboard}
}

// ShiftModule: danh mục ca, dùng chung cho chấm công (11) và xếp ca (13).
func (s *Service) ShiftModule() module.Module {
	return module.Module{Codes: []string{"11", "13"}, Routes: func(r chi.Router) { r.Get("/shifts", platform.H(s.shifts)) }}
}

func (s *Service) dashboard(ctx context.Context, p *rbac.Principal, out map[string]any) {
	if p.EmployeeID == nil {
		return
	}
	var shift *string
	_ = s.DB.QueryRow(ctx, `SELECT sh.code || ' ' || to_char(sh.start_time,'HH24:MI') || '–' || to_char(sh.end_time,'HH24:MI')
		FROM wk_schedule sc JOIN wk_shift sh ON sh.id = sc.shift_id WHERE sc.employee_id = $1 AND sc.work_date = current_date`, *p.EmployeeID).Scan(&shift)
	out["today_shift"] = shift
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
