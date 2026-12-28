package payroll

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strconv"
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

// PieceWork: nguồn tiền khoán ngoài phân hệ lương (hiện là bốc xếp ở khối Kho). nil = không có.
type PieceWork interface {
	// Pending trả id các dòng chưa trả và tổng tiền, theo nhân viên.
	Pending(ctx context.Context, tx pgx.Tx, from, to time.Time) (ids map[int64][]int64, amounts map[int64]float64, err error)
	// MarkPaid gắn các dòng đã trả vào dòng bảng lương (khóa = id dòng lương).
	MarkPaid(ctx context.Context, tx pgx.Tx, lines map[int64][]int64) error
}

type Service struct {
	DB        *pgxpool.Pool
	PieceWork PieceWork
}

func (s *Service) Module() module.Module {
	return module.Module{Codes: []string{"16"}, Routes: s.Routes}
}

func (s *Service) Routes(r chi.Router) {
	r.Get("/payroll/periods", platform.H(s.periods))
	r.Post("/payroll/{period}/calculate", platform.H(s.calculate))
	r.Get("/payroll/{period}", platform.H(s.get))
	r.Post("/payroll/{period}/lock", platform.H(s.lock))
	r.Get("/payroll/{period}/export", platform.H(s.export))
	r.Get("/payroll/{period}/me", platform.H(s.me))
	r.Post("/payroll/{period}/me/ack", platform.H(s.ack))
	r.Post("/payroll/ack/{id}/reply", platform.H(s.reply))
}

func (s *Service) params(ctx context.Context) Params {
	d := DefaultParams()
	q := s.DB
	return Params{
		StdDays:       platform.ParamFloat(ctx, q, "STD_WORKDAYS", d.StdDays),
		StdHours:      platform.ParamFloat(ctx, q, "STD_HOURS", d.StdHours),
		OTRateNormal:  platform.ParamFloat(ctx, q, "OT_RATE_NORMAL", d.OTRateNormal),
		OTRateWeekend: platform.ParamFloat(ctx, q, "OT_RATE_WEEKEND", d.OTRateWeekend),
		InsRate:       platform.ParamFloat(ctx, q, "INS_EMP_RATE", d.InsRate),
		InsTypes:      ParseTypes(platform.Param(ctx, q, "INS_APPLY_TYPES", "OFFICIAL")),
		RoundTo:       platform.ParamFloat(ctx, q, "ROUND_TO", d.RoundTo),
	}
}

func (s *Service) periods(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if !p.Can("1603", rbac.View) && !p.Can("1604", rbac.View) {
		return platform.Forbidden("Không có quyền")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT period, status, calculated_at, locked_at FROM py_payroll ORDER BY period DESC LIMIT 24`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var per, st string
		var ca, la *time.Time
		if err := rows.Scan(&per, &st, &ca, &la); err != nil {
			return err
		}
		out = append(out, map[string]any{"period": per, "status": st, "calculated_at": ca, "locked_at": la})
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) calculate(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1603", rbac.Add) && !p.Can("1603", rbac.Edit) {
		return platform.Forbidden("Không có quyền tính lương")
	}
	per := chi.URLParam(r, "period")
	start, err := platform.ValidPeriod(per)
	if err != nil {
		return err
	}
	end := start.AddDate(0, 1, -1)
	prm := s.params(ctx)
	attLocked, _ := platform.PeriodLocked(ctx, s.DB, start)
	var count int
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var id int64
		var st string
		err := tx.QueryRow(ctx, `INSERT INTO py_payroll (period) VALUES ($1) ON CONFLICT (period) DO UPDATE SET period = EXCLUDED.period RETURNING id, status`, per).Scan(&id, &st)
		if err != nil {
			return err
		}
		if st == "LOCKED" {
			return platform.BadRequest("Bảng lương kỳ %s đã khóa", per)
		}
		if _, err := tx.Exec(ctx, `DELETE FROM py_payroll_line WHERE payroll_id = $1`, id); err != nil {
			return err
		}
		var ldIDs map[int64][]int64
		var ldAmt map[int64]float64
		if s.PieceWork != nil {
			if ldIDs, ldAmt, err = s.PieceWork.Pending(ctx, tx, start, end); err != nil {
				return err
			}
		}
		rows, err := tx.Query(ctx, `SELECT e.id, e.emp_type, e.salary_type, e.base_salary::float8, e.insurance_salary::float8,
			COALESCE((SELECT sum(a.work_value) FROM att_record a WHERE a.employee_id = e.id AND a.work_date BETWEEN $1 AND $2), 0)::float8,
			COALESCE((SELECT sum(a.ot_hours) FROM att_record a WHERE a.employee_id = e.id AND a.work_date BETWEEN $1 AND $2 AND extract(isodow FROM a.work_date) < 7), 0)::float8,
			COALESCE((SELECT sum(a.ot_hours) FROM att_record a WHERE a.employee_id = e.id AND a.work_date BETWEEN $1 AND $2 AND extract(isodow FROM a.work_date) = 7), 0)::float8,
			COALESCE((SELECT sum(x.amount) FROM py_allowance x WHERE x.employee_id = e.id AND x.deleted_at IS NULL AND x.from_period <= $3 AND (x.to_period IS NULL OR x.to_period >= $3)), 0)::float8,
			COALESCE((SELECT sum(x.amount) FROM py_deduction x WHERE x.employee_id = e.id AND x.deleted_at IS NULL AND x.period = $3 AND x.type = 'ADVANCE'), 0)::float8,
			COALESCE((SELECT sum(x.amount) FROM py_deduction x WHERE x.employee_id = e.id AND x.deleted_at IS NULL AND x.period = $3 AND x.type = 'OTHER'), 0)::float8
			FROM hr_employee e
			WHERE e.deleted_at IS NULL AND (e.join_date IS NULL OR e.join_date <= $2) AND (e.status = 'ACTIVE' OR e.leave_date >= $1)
			  AND NOT EXISTS (SELECT 1 FROM tv_worker t WHERE t.employee_id = e.id) -- thời vụ trả ở 1605
			ORDER BY e.emp_code`, start, end, per)
		if err != nil {
			return err
		}
		type rowT struct {
			emp int64
			in  Input
		}
		var list []rowT
		for rows.Next() {
			var x rowT
			if err := rows.Scan(&x.emp, &x.in.EmpType, &x.in.SalaryType, &x.in.BaseSalary, &x.in.InsuranceSalary, &x.in.WorkDays,
				&x.in.OTNormalHours, &x.in.OTWeekendHours, &x.in.Allowance, &x.in.Advance, &x.in.OtherDeduction); err != nil {
				rows.Close()
				return err
			}
			list = append(list, x)
		}
		rows.Close()
		for _, x := range list {
			x.in.Loading = ldAmt[x.emp]
			ids := ldIDs[x.emp]
			if ids == nil {
				ids = []int64{}
			}
			l := Calculate(x.in, prm)
			detail, _ := json.Marshal(map[string]any{"input": x.in, "result": l, "loading_line_ids": ids,
				"params": map[string]any{"std_days": prm.StdDays, "std_hours": prm.StdHours, "ot_normal": prm.OTRateNormal, "ot_weekend": prm.OTRateWeekend, "ins_rate": prm.InsRate}})
			if _, err := tx.Exec(ctx, `INSERT INTO py_payroll_line (payroll_id, employee_id, salary_type, base_salary, std_days, work_days, ot_hours,
				salary_by_work, ot_amount, allowance, loading_amount, insurance, deduction, net_amount, detail)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb)`,
				id, x.emp, x.in.SalaryType, x.in.BaseSalary, prm.StdDays, x.in.WorkDays, x.in.OTNormalHours+x.in.OTWeekendHours,
				l.SalaryByWork, l.OTAmount, l.Allowance, l.Loading, l.Insurance, l.Deduction, l.Net, string(detail)); err != nil {
				return err
			}
			count++
		}
		_, err = tx.Exec(ctx, `UPDATE py_payroll SET calculated_at = now(), calculated_by = $2 WHERE id = $1`, id, p.UserID)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1603", "CALCULATE", "py_payroll", per, nil, map[string]any{"lines": count}, platform.ClientIP(r))
	warn := ""
	if !attLocked {
		warn = "Kỳ công " + per + " chưa khóa — số liệu có thể còn thay đổi."
	}
	platform.OK(w, map[string]any{"ok": true, "lines": count, "warning": warn})
	return nil
}

type lineOut struct {
	ID           int64           `json:"id"`
	EmployeeID   int64           `json:"employee_id"`
	EmpCode      string          `json:"emp_code"`
	FullName     string          `json:"full_name"`
	DeptName     string          `json:"dept_name"`
	EmpType      string          `json:"emp_type"`
	SalaryType   string          `json:"salary_type"`
	BaseSalary   float64         `json:"base_salary"`
	WorkDays     float64         `json:"work_days"`
	OTHours      float64         `json:"ot_hours"`
	SalaryByWork float64         `json:"salary_by_work"`
	OTAmount     float64         `json:"ot_amount"`
	Allowance    float64         `json:"allowance"`
	Loading      float64         `json:"loading_amount"`
	Insurance    float64         `json:"insurance"`
	Deduction    float64         `json:"deduction"`
	Net          float64         `json:"net_amount"`
	Detail       json.RawMessage `json:"detail"`
	// Xác nhận / phản hồi của nhân viên (chỉ có khi bảng lương đã khóa)
	AckID       *int64     `json:"ack_id"`
	AckStatus   *string    `json:"ack_status"` // CONFIRMED | FEEDBACK
	AckFeedback *string    `json:"ack_feedback"`
	AckAt       *time.Time `json:"ack_at"`
	AckReply    *string    `json:"ack_reply"`
}

func (s *Service) loadLines(ctx context.Context, p *rbac.Principal, feature, per string, empID int64) (map[string]any, []lineOut, error) {
	var id int64
	var st string
	var ca, la *time.Time
	err := s.DB.QueryRow(ctx, `SELECT id, status, calculated_at, locked_at FROM py_payroll WHERE period = $1`, per).Scan(&id, &st, &ca, &la)
	if err == pgx.ErrNoRows {
		return nil, nil, platform.NotFound("Chưa tính lương kỳ %s", per)
	}
	if err != nil {
		return nil, nil, err
	}
	args := []any{id}
	cond := "TRUE"
	if p != nil {
		cond = p.ScopeSQL(ctx, s.DB, feature, "e.id", "e.dept_id", &args)
	}
	if empID > 0 {
		args = append(args, empID)
		cond += fmt.Sprintf(" AND e.id = $%d", len(args))
	}
	rows, err := s.DB.Query(ctx, `SELECT l.id, e.id, e.emp_code, e.full_name, COALESCE(d.name,''), e.emp_type, COALESCE(l.salary_type,''), l.base_salary::float8,
		l.work_days::float8, l.ot_hours::float8, l.salary_by_work::float8, l.ot_amount::float8, l.allowance::float8, l.loading_amount::float8,
		l.insurance::float8, l.deduction::float8, l.net_amount::float8, COALESCE(l.detail,'{}'),
		k.id, k.status, k.feedback, COALESCE(k.updated_at, k.created_at), k.reply
		FROM py_payroll_line l JOIN hr_employee e ON e.id = l.employee_id LEFT JOIN hr_department d ON d.id = e.dept_id
		LEFT JOIN py_payslip_ack k ON k.payroll_line_id = l.id
		WHERE l.payroll_id = $1 AND `+cond+` ORDER BY e.emp_code`, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	out := []lineOut{}
	for rows.Next() {
		var x lineOut
		if err := rows.Scan(&x.ID, &x.EmployeeID, &x.EmpCode, &x.FullName, &x.DeptName, &x.EmpType, &x.SalaryType, &x.BaseSalary, &x.WorkDays, &x.OTHours,
			&x.SalaryByWork, &x.OTAmount, &x.Allowance, &x.Loading, &x.Insurance, &x.Deduction, &x.Net, &x.Detail,
			&x.AckID, &x.AckStatus, &x.AckFeedback, &x.AckAt, &x.AckReply); err != nil {
			return nil, nil, err
		}
		out = append(out, x)
	}
	attLocked, _ := platform.PeriodLocked(ctx, s.DB, mustPeriod(per))
	head := map[string]any{"id": id, "period": per, "status": st, "calculated_at": ca, "locked_at": la, "att_locked": attLocked}
	return head, out, nil
}

func mustPeriod(p string) time.Time {
	t, _ := platform.ValidPeriod(p)
	return t
}

func (s *Service) get(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1603", rbac.View); err != nil {
		return err
	}
	per := chi.URLParam(r, "period")
	if _, err := platform.ValidPeriod(per); err != nil {
		return err
	}
	head, lines, err := s.loadLines(r.Context(), p, "1603", per, 0)
	if err != nil {
		return err
	}
	tot := map[string]float64{}
	for _, l := range lines {
		tot["salary_by_work"] += l.SalaryByWork
		tot["ot_amount"] += l.OTAmount
		tot["allowance"] += l.Allowance
		tot["loading_amount"] += l.Loading
		tot["insurance"] += l.Insurance
		tot["deduction"] += l.Deduction
		tot["net_amount"] += l.Net
	}
	head["lines"] = lines
	head["totals"] = tot
	platform.OK(w, head)
	return nil
}

func (s *Service) lock(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1603", rbac.Approve); err != nil {
		return err
	}
	per := chi.URLParam(r, "period")
	start, err := platform.ValidPeriod(per)
	if err != nil {
		return err
	}
	if locked, _ := platform.PeriodLocked(ctx, s.DB, start); !locked {
		return platform.BadRequest("Cần khóa kỳ công %s (1106) trước khi khóa bảng lương", per)
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var id int64
		var st string
		if err := tx.QueryRow(ctx, `SELECT id, status FROM py_payroll WHERE period = $1 FOR UPDATE`, per).Scan(&id, &st); err != nil {
			return platform.NotFound("Chưa tính lương kỳ %s", per)
		}
		if st == "LOCKED" {
			return platform.Conflict("Bảng lương đã khóa")
		}
		// Có người vừa chuyển sang thời vụ sau lần tính cuối → phải tính lại, nếu không sẽ trả ở cả hai nơi
		var moved int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM py_payroll_line l JOIN tv_worker t ON t.employee_id = l.employee_id WHERE l.payroll_id = $1`, id).Scan(&moved); err != nil {
			return err
		}
		if moved > 0 {
			return platform.Conflict("Có %d người đã chuyển sang lương thời vụ (1605) — bấm Tính lại trước khi khóa", moved)
		}
		rows, err := tx.Query(ctx, `SELECT id, COALESCE(detail->'loading_line_ids','[]')::text FROM py_payroll_line WHERE payroll_id = $1`, id)
		if err != nil {
			return err
		}
		paid := map[int64][]int64{}
		for rows.Next() {
			var line int64
			var raw string
			if err := rows.Scan(&line, &raw); err != nil {
				rows.Close()
				return err
			}
			var ids []int64
			if err := json.Unmarshal([]byte(raw), &ids); err != nil {
				rows.Close()
				return err
			}
			if len(ids) > 0 {
				paid[line] = ids
			}
		}
		rows.Close()
		if s.PieceWork != nil {
			if err := s.PieceWork.MarkPaid(ctx, tx, paid); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE py_payroll SET status = 'LOCKED', locked_at = now(), locked_by = $2 WHERE id = $1`, id, p.UserID)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1603", "LOCK", "py_payroll", per, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) export(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1603", rbac.Export); err != nil {
		return err
	}
	per := chi.URLParam(r, "period")
	if _, err := platform.ValidPeriod(per); err != nil {
		return err
	}
	head, lines, err := s.loadLines(r.Context(), p, "1603", per, 0)
	if err != nil {
		return err
	}
	rows := [][]any{}
	for _, l := range lines {
		rows = append(rows, []any{l.EmpCode, l.FullName, l.DeptName, l.SalaryType, l.BaseSalary, l.WorkDays, l.OTHours, l.SalaryByWork, l.OTAmount,
			l.Allowance, l.Loading, l.Insurance, l.Deduction, l.Net})
	}
	rows = append(rows, []any{}, []any{"NHÁP – chưa phải số chi trả chính thức. Trạng thái: " + fmt.Sprint(head["status"])})
	platform.Audit(r.Context(), s.DB, p.UserID, "1603", "EXPORT", "py_payroll", per, nil, nil, platform.ClientIP(r))
	return meta.WriteXLSX(w, "Bang-luong-nhap-"+per+".xlsx", "Luong "+per,
		[]string{"Mã NV", "Họ tên", "Phòng ban", "Kiểu lương", "Lương CB / đơn giá ngày", "Số công", "Giờ OT", "Lương theo công", "Tiền OT",
			"Phụ cấp", "Bốc xếp", "Bảo hiểm", "Khấu trừ", "Thực lĩnh (nháp)"}, rows, []float64{10, 24, 18, 10, 14, 8, 8, 14, 12, 12, 12, 12, 12, 16})
}

func (s *Service) me(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1604", rbac.View); err != nil {
		return err
	}
	per := chi.URLParam(r, "period")
	if _, err := platform.ValidPeriod(per); err != nil {
		return err
	}
	emp := platform.QInt(r, "employee_id", p.EmpID())
	if emp == 0 {
		return platform.BadRequest("Tài khoản chưa gắn nhân viên")
	}
	if !p.CanAccessEmployee(ctx, s.DB, "1604", emp) {
		return platform.Forbidden("Ngoài phạm vi")
	}
	head, lines, err := s.loadLines(ctx, nil, "1604", per, emp)
	if err != nil {
		return err
	}
	if head["status"] != "LOCKED" && !p.Can("1603", rbac.View) {
		return platform.NotFound("Phiếu lương kỳ %s chưa phát hành (bảng lương chưa khóa)", per)
	}
	if len(lines) == 0 {
		return platform.NotFound("Không có phiếu lương kỳ %s", per)
	}
	head["line"] = lines[0]
	platform.OK(w, head)
	return nil
}

// POST /payroll/{period}/me/ack {status: CONFIRMED|FEEDBACK, feedback}
// Nhân viên xác nhận phiếu lương hoặc gửi phản hồi (sai công, thiếu phụ cấp…). Chỉ khi bảng lương đã khóa.
func (s *Service) ack(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1604", rbac.View); err != nil {
		return err
	}
	if p.EmployeeID == nil {
		return platform.BadRequest("Tài khoản chưa gắn nhân viên")
	}
	per := chi.URLParam(r, "period")
	if _, err := platform.ValidPeriod(per); err != nil {
		return err
	}
	var in struct {
		Status   string `json:"status"`
		Feedback string `json:"feedback"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Feedback = strings.TrimSpace(in.Feedback)
	switch in.Status {
	case "CONFIRMED":
	case "FEEDBACK":
		if in.Feedback == "" {
			return platform.BadRequest("Ghi rõ nội dung phản hồi")
		}
	default:
		return platform.BadRequest("Trạng thái không hợp lệ")
	}
	var lineID int64
	var st string
	err := s.DB.QueryRow(ctx, `SELECT l.id, h.status FROM py_payroll h JOIN py_payroll_line l ON l.payroll_id = h.id
		WHERE h.period = $1 AND l.employee_id = $2`, per, *p.EmployeeID).Scan(&lineID, &st)
	if err == pgx.ErrNoRows {
		return platform.NotFound("Không có phiếu lương kỳ %s", per)
	}
	if err != nil {
		return err
	}
	if st != "LOCKED" {
		return platform.BadRequest("Phiếu lương chưa phát hành")
	}
	var fb *string
	if in.Feedback != "" {
		fb = &in.Feedback
	}
	if _, err := s.DB.Exec(ctx, `INSERT INTO py_payslip_ack (payroll_line_id, employee_id, status, feedback, created_by)
		VALUES ($1,$2,$3,$4,$5)
		ON CONFLICT (payroll_line_id) DO UPDATE SET status = EXCLUDED.status, feedback = EXCLUDED.feedback, updated_at = now(),
			reply = CASE WHEN EXCLUDED.status = 'FEEDBACK' THEN NULL ELSE py_payslip_ack.reply END`,
		lineID, *p.EmployeeID, in.Status, fb, p.UserID); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1604", "ACK_"+in.Status, "py_payroll_line", lineID, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// POST /payroll/ack/{id}/reply {reply} — kế toán trả lời phản hồi phiếu lương.
func (s *Service) reply(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1603", rbac.Edit); err != nil {
		return err
	}
	id, err := strconv.ParseInt(chi.URLParam(r, "id"), 10, 64)
	if err != nil {
		return platform.BadRequest("id không hợp lệ")
	}
	var in struct {
		Reply string `json:"reply"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.Reply = strings.TrimSpace(in.Reply); in.Reply == "" {
		return platform.BadRequest("Nhập nội dung trả lời")
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE py_payslip_ack SET reply = $2, replied_by = $3, replied_at = now() WHERE id = $1`, id, in.Reply, p.UserID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.NotFound("Không tìm thấy phản hồi")
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1603", "ACK_REPLY", "py_payslip_ack", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
