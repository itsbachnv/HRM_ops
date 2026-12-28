package attendance

import (
	"context"
	"math"
	"net/http"
	"strconv"
	"time"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// LeaveEntitlement: số ngày phép năm được hưởng trong năm `year` (Điều 113, 114 BLLĐ 2019):
//   - base ngày/năm khi làm đủ 12 tháng; cứ đủ `seniority` năm làm việc thì +1 ngày (seniority = 0: tắt)
//   - vào làm trong năm: tính theo tỷ lệ số tháng (tính cả tháng vào làm), làm tròn 0,5 ngày
//   - nghỉ việc trong năm: tính đến tháng nghỉ
func LeaveEntitlement(join, leave *time.Time, year int, base float64, seniority int) float64 {
	months := 12
	if join != nil {
		if join.Year() > year {
			return 0
		}
		if join.Year() == year {
			months = 12 - int(join.Month()) + 1
		}
	}
	if leave != nil && leave.Year() == year {
		start := 1
		if join != nil && join.Year() == year {
			start = int(join.Month())
		}
		months = int(leave.Month()) - start + 1
	} else if leave != nil && leave.Year() < year {
		return 0
	}
	if months <= 0 {
		return 0
	}
	days := base
	if seniority > 0 && join != nil {
		yearEnd := time.Date(year, 12, 31, 0, 0, 0, 0, time.UTC)
		full := yearEnd.Year() - join.Year()
		if yearEnd.YearDay() < join.YearDay() {
			full--
		}
		if full > 0 {
			days += float64(full / seniority)
		}
	}
	if months < 12 {
		days = math.Round(days*float64(months)/12*2) / 2
	}
	return days
}

type LeaveBalance struct {
	Year      int     `json:"year"`
	Entitled  float64 `json:"entitled"`
	Used      float64 `json:"used"`
	Pending   float64 `json:"pending"` // đơn xin phép đang chờ duyệt
	Remaining float64 `json:"remaining"`
}

func (s *Service) leaveBalance(ctx context.Context, emp int64, year int) (LeaveBalance, error) {
	b := LeaveBalance{Year: year}
	var join, leave *time.Time
	if err := s.DB.QueryRow(ctx, `SELECT join_date, leave_date FROM hr_employee WHERE id = $1`, emp).Scan(&join, &leave); err != nil {
		return b, err
	}
	base := platform.ParamFloat(ctx, s.DB, "LEAVE_DAYS_PER_YEAR", 12)
	sen := int(platform.ParamFloat(ctx, s.DB, "LEAVE_SENIORITY_YEARS", 5))
	b.Entitled = LeaveEntitlement(join, leave, year, base, sen)
	if err := s.DB.QueryRow(ctx, `SELECT
		COALESCE((SELECT count(*) FROM att_record WHERE employee_id = $1 AND status = 'LEAVE' AND extract(year FROM work_date) = $2), 0)::float8,
		COALESCE((SELECT count(*) FROM att_adjust_request WHERE employee_id = $1 AND status = 'PENDING' AND status_req = 'LEAVE' AND extract(year FROM work_date) = $2), 0)::float8`,
		emp, year).Scan(&b.Used, &b.Pending); err != nil {
		return b, err
	}
	b.Remaining = b.Entitled - b.Used
	return b, nil
}

// GET /attendance/leave-balance?employee_id=&year= — mặc định của chính mình.
func (s *Service) hLeaveBalance(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1101", rbac.View); err != nil {
		if err2 := p.Require("1104", rbac.View); err2 != nil {
			return err
		}
	}
	year := int(platform.QInt(r, "year", int64(time.Now().In(platform.VN).Year())))
	var emp int64
	if e := r.URL.Query().Get("employee_id"); e != "" {
		id, err := strconv.ParseInt(e, 10, 64)
		if err != nil {
			return platform.BadRequest("employee_id không hợp lệ")
		}
		if !(p.EmployeeID != nil && *p.EmployeeID == id) && !p.CanAccessEmployee(r.Context(), s.DB, "1104", id) && !p.CanAccessEmployee(r.Context(), s.DB, "1101", id) {
			return platform.Forbidden("Không có quyền xem nhân viên này")
		}
		emp = id
	} else if p.EmployeeID != nil {
		emp = *p.EmployeeID
	} else {
		return platform.BadRequest("Tài khoản chưa gắn nhân viên")
	}
	b, err := s.leaveBalance(r.Context(), emp, year)
	if err != nil {
		return err
	}
	platform.OK(w, b)
	return nil
}
