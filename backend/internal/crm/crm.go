package crm

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct{ DB *pgxpool.Pool }

func (s *Service) Routes(r chi.Router) {
	r.Get("/crm/customers", platform.H(s.customers))
	r.Post("/crm/customers", platform.H(s.createCustomer))
	r.Get("/crm/opportunities", platform.H(s.opportunities))
	r.Post("/crm/opportunities", platform.H(s.createOpportunity))
	r.Patch("/crm/opportunities/{id}/stage", platform.H(s.changeStage))
	r.Get("/crm/activities", platform.H(s.activities))
	r.Post("/crm/activities", platform.H(s.createActivity))
	r.Post("/crm/activities/{id}/complete", platform.H(s.completeActivity))
}

func visibility(ctx context.Context, p *rbac.Principal, db *pgxpool.Pool, code, alias string) (string, []any) {
	args := []any{p.UserID}
	created := alias + ".created_by=$1"
	if p.Can(code, rbac.View) && p.Scope(code) == "ALL" {
		return "TRUE", nil
	}
	parts := []string{created}
	if p.EmpID() != 0 {
		args = append(args, p.EmpID())
		parts = append(parts, alias+".owner_employee_id=$"+strconv.Itoa(len(args)))
	}
	if p.Can(code, rbac.View) && p.Scope(code) == "DEPT" {
		args = append(args, p.DeptIDs(ctx, db))
		parts = append(parts, alias+".department_id=ANY($"+strconv.Itoa(len(args))+"::bigint[])")
	}
	return "(" + strings.Join(parts, " OR ") + ")", args
}

func (s *Service) customers(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1801", rbac.View); err != nil {
		return err
	}
	vis, args := visibility(r.Context(), p, s.DB, "1801", "c")
	rows, err := s.DB.Query(r.Context(), `SELECT c.id,c.name,COALESCE(c.phone,''),COALESCE(c.email,''),
		COALESCE(c.address,''),COALESCE(c.industry,''),COALESCE(c.notes,''),COALESCE(c.owner_employee_id,0),
		COALESCE(e.full_name,''),c.created_by
		FROM crm_customer c LEFT JOIN hr_employee e ON e.id=c.owner_employee_id
		WHERE c.deleted_at IS NULL AND `+vis+` ORDER BY c.name LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, owner, created int64
		var name, phone, email, address, industry, notes, ownerName string
		if err := rows.Scan(&id, &name, &phone, &email, &address, &industry, &notes, &owner, &ownerName, &created); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "name": name, "phone": phone, "email": email, "address": address,
			"industry": industry, "notes": notes, "owner_employee_id": owner, "owner_name": ownerName, "created_by": created})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type customerInput struct {
	Name     string `json:"name"`
	Phone    string `json:"phone"`
	Email    string `json:"email"`
	Address  string `json:"address"`
	Industry string `json:"industry"`
	Notes    string `json:"notes"`
}

func (s *Service) createCustomer(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1801", rbac.Add); err != nil {
		return err
	}
	var in customerInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Name = strings.TrimSpace(in.Name)
	if in.Name == "" || len(in.Name) > 200 {
		return platform.BadRequest("Tên khách hàng bắt buộc và tối đa 200 ký tự")
	}
	var id int64
	var dept any
	if p.DeptID != nil {
		dept = *p.DeptID
	}
	if err := s.DB.QueryRow(r.Context(), `INSERT INTO crm_customer(name,phone,email,address,industry,notes,owner_employee_id,department_id,created_by)
		VALUES($1,NULLIF($2,''),NULLIF($3,''),NULLIF($4,''),NULLIF($5,''),NULLIF($6,''),NULLIF($7::text,'')::bigint,$8,$9)
		RETURNING id`, in.Name, strings.TrimSpace(in.Phone), strings.TrimSpace(in.Email), strings.TrimSpace(in.Address),
		strings.TrimSpace(in.Industry), strings.TrimSpace(in.Notes), empID(p), dept, p.UserID).Scan(&id); err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1801", "INSERT", "crm_customer", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id})
	return nil
}

func (s *Service) opportunities(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1802", rbac.View); err != nil {
		return err
	}
	vis, args := visibility(r.Context(), p, s.DB, "1802", "o")
	rows, err := s.DB.Query(r.Context(), `SELECT o.id,o.customer_id,c.name,o.title,o.stage,o.probability,o.expected_value::float8,
		COALESCE(o.expected_close_date::text,''),COALESCE(o.owner_employee_id,0),COALESCE(e.full_name,''),COALESCE(o.notes,''),
		COALESCE(o.lost_reason,''),o.created_by,
		EXISTS(SELECT 1 FROM crm_activity a WHERE a.opportunity_id=o.id AND a.completed_at IS NULL AND a.due_at<now()),
		EXISTS(SELECT 1 FROM crm_activity a WHERE a.opportunity_id=o.id AND a.completed_at IS NULL)
		FROM crm_opportunity o JOIN crm_customer c ON c.id=o.customer_id LEFT JOIN hr_employee e ON e.id=o.owner_employee_id
		WHERE o.deleted_at IS NULL AND `+vis+`
		ORDER BY CASE o.stage WHEN 'NEW' THEN 1 WHEN 'QUALIFIED' THEN 2 WHEN 'PROPOSAL' THEN 3 WHEN 'WON' THEN 4 ELSE 5 END,
		o.expected_close_date NULLS LAST,o.id DESC LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, customer, owner, probability, created int64
		var amount float64
		var customerName, title, stage, closeDate, ownerName, notes, lostReason string
		var overdue, hasOpenActivity bool
		if err := rows.Scan(&id, &customer, &customerName, &title, &stage, &probability, &amount, &closeDate, &owner,
			&ownerName, &notes, &lostReason, &created, &overdue, &hasOpenActivity); err != nil {
			return err
		}
		score, reasons := priorityScore(int(probability), overdue, hasOpenActivity, closeDate, time.Now())
		out = append(out, map[string]any{"id": id, "customer_id": customer, "customer_name": customerName, "title": title,
			"stage": stage, "probability": probability, "expected_value": amount, "expected_close_date": closeDate,
			"owner_employee_id": owner, "owner_name": ownerName, "notes": notes, "lost_reason": lostReason, "created_by": created,
			"priority_score": score, "priority_reasons": reasons})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type opportunityInput struct {
	CustomerID        int64   `json:"customer_id"`
	Title             string  `json:"title"`
	Stage             string  `json:"stage"`
	Probability       int     `json:"probability"`
	ExpectedValue     float64 `json:"expected_value"`
	ExpectedCloseDate string  `json:"expected_close_date"`
	Notes             string  `json:"notes"`
}

func (s *Service) createOpportunity(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1802", rbac.Add); err != nil {
		return err
	}
	var in opportunityInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Title = strings.TrimSpace(in.Title)
	if in.CustomerID <= 0 || in.Title == "" || len(in.Title) > 200 {
		return platform.BadRequest("Cần chọn khách hàng và nhập tên cơ hội")
	}
	if in.Probability < 0 || in.Probability > 100 || in.ExpectedValue < 0 {
		return platform.BadRequest("Xác suất phải từ 0 đến 100 và giá trị dự kiến không âm")
	}
	vis, args := visibility(r.Context(), p, s.DB, "1801", "c")
	args = append(args, in.CustomerID)
	var exists bool
	if err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM crm_customer c WHERE c.id=$`+
		strconv.Itoa(len(args))+` AND c.deleted_at IS NULL AND `+vis+`)`, args...).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return platform.NotFound("Không tìm thấy khách hàng hoặc bạn không có quyền xem")
	}
	if in.Stage == "" {
		in.Stage = "NEW"
	}
	if !validStage(in.Stage) {
		return platform.BadRequest("Giai đoạn cơ hội không hợp lệ")
	}
	var closeDate any
	if strings.TrimSpace(in.ExpectedCloseDate) != "" {
		d, err := platform.ParseDate(in.ExpectedCloseDate)
		if err != nil {
			return err
		}
		closeDate = d
	}
	var dept any
	if p.DeptID != nil {
		dept = *p.DeptID
	}
	var id int64
	err := s.DB.QueryRow(r.Context(), `INSERT INTO crm_opportunity(customer_id,title,stage,probability,expected_value,expected_close_date,
		owner_employee_id,department_id,notes,created_by)
		VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,''),$10) RETURNING id`,
		in.CustomerID, in.Title, in.Stage, in.Probability, in.ExpectedValue, closeDate, empID(p), dept, strings.TrimSpace(in.Notes), p.UserID).Scan(&id)
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1802", "INSERT", "crm_opportunity", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id})
	return nil
}

type stageInput struct {
	Stage      string `json:"stage"`
	LostReason string `json:"lost_reason"`
}

func (s *Service) changeStage(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1802", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in stageInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if !validStage(in.Stage) {
		return platform.BadRequest("Giai đoạn cơ hội không hợp lệ")
	}
	if in.Stage == "LOST" && strings.TrimSpace(in.LostReason) == "" {
		return platform.BadRequest("Cần ghi lý do thất bại")
	}
	vis, args := visibility(r.Context(), p, s.DB, "1802", "o")
	args = append(args, id, in.Stage, strings.TrimSpace(in.LostReason))
	tag, err := s.DB.Exec(r.Context(), `UPDATE crm_opportunity o SET stage=$`+strconv.Itoa(len(args)-1)+`,
		lost_reason=NULLIF($`+strconv.Itoa(len(args))+`,''),updated_at=now()
		WHERE o.id=$`+strconv.Itoa(len(args)-2)+` AND o.deleted_at IS NULL AND `+vis, args...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.NotFound("Không tìm thấy cơ hội hoặc bạn không có quyền sửa")
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func validStage(s string) bool {
	switch s {
	case "NEW", "QUALIFIED", "PROPOSAL", "WON", "LOST":
		return true
	}
	return false
}

func priorityScore(probability int, overdue, hasOpenActivity bool, expectedClose string, now time.Time) (int, []string) {
	score := probability
	reasons := []string{}
	if overdue {
		score += 20
		reasons = append(reasons, "Có follow-up quá hạn")
	} else if !hasOpenActivity {
		score += 10
		reasons = append(reasons, "Chưa có follow-up tiếp theo")
	}
	if expectedClose != "" {
		if closeDate, err := time.ParseInLocation("2006-01-02", expectedClose, platform.VN); err == nil {
			local := now.In(platform.VN)
			today := time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, platform.VN)
			days := int(closeDate.Sub(today).Hours() / 24)
			if days < 0 {
				score += 15
				reasons = append(reasons, "Ngày chốt dự kiến đã qua")
			} else if days <= 14 {
				score += 10
				reasons = append(reasons, "Ngày chốt trong 14 ngày")
			}
		}
	}
	if score > 100 {
		score = 100
	}
	if score < 0 {
		score = 0
	}
	return score, reasons
}

func (s *Service) activities(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1802", rbac.View); err != nil {
		return err
	}
	vis, args := visibility(r.Context(), p, s.DB, "1802", "o")
	rows, err := s.DB.Query(r.Context(), `SELECT a.id,a.opportunity_id,o.title,c.name,a.activity_type,a.subject,
		to_char(a.due_at AT TIME ZONE 'Asia/Ho_Chi_Minh','YYYY-MM-DD"T"HH24:MI'),COALESCE(a.note,''),
		COALESCE(a.assigned_employee_id,0),COALESCE(e.full_name,''),a.completed_at IS NOT NULL
		FROM crm_activity a JOIN crm_opportunity o ON o.id=a.opportunity_id
		JOIN crm_customer c ON c.id=o.customer_id LEFT JOIN hr_employee e ON e.id=a.assigned_employee_id
		WHERE o.deleted_at IS NULL AND `+vis+`
		ORDER BY a.completed_at NULLS FIRST,a.due_at LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, oid, assignee int64
		var title, customer, typ, subject, due, note, assigneeName string
		var done bool
		if err := rows.Scan(&id, &oid, &title, &customer, &typ, &subject, &due, &note, &assignee, &assigneeName, &done); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "opportunity_id": oid, "opportunity_title": title,
			"customer_name": customer, "activity_type": typ, "subject": subject, "due_at": due, "note": note,
			"assigned_employee_id": assignee, "assignee_name": assigneeName, "done": done})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type activityInput struct {
	OpportunityID int64  `json:"opportunity_id"`
	Type          string `json:"activity_type"`
	Subject       string `json:"subject"`
	DueAt         string `json:"due_at"`
	Note          string `json:"note"`
}

func (s *Service) createActivity(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1802", rbac.Add); err != nil {
		return err
	}
	var in activityInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Subject = strings.TrimSpace(in.Subject)
	switch in.Type {
	case "CALL", "MEETING", "EMAIL", "TASK":
	default:
		return platform.BadRequest("Loại hoạt động không hợp lệ")
	}
	if in.OpportunityID <= 0 || in.Subject == "" {
		return platform.BadRequest("Cần chọn cơ hội và nhập nội dung theo dõi")
	}
	vis, args := visibility(r.Context(), p, s.DB, "1802", "o")
	args = append(args, in.OpportunityID)
	var exists bool
	if err := s.DB.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM crm_opportunity o WHERE o.id=$`+
		strconv.Itoa(len(args))+` AND o.deleted_at IS NULL AND `+vis+`)`, args...).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return platform.NotFound("Không tìm thấy cơ hội hoặc bạn không có quyền xem")
	}
	dueAt, err := parseDateTime(in.DueAt)
	if err != nil {
		return err
	}
	var id int64
	if err := s.DB.QueryRow(r.Context(), `INSERT INTO crm_activity(opportunity_id,activity_type,subject,due_at,note,assigned_employee_id,created_by)
		VALUES($1,$2,$3,$4,NULLIF($5,''),$6,$7) RETURNING id`, in.OpportunityID, in.Type, in.Subject, dueAt,
		strings.TrimSpace(in.Note), empID(p), p.UserID).Scan(&id); err != nil {
		return err
	}
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id})
	return nil
}

func (s *Service) completeActivity(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1802", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	vis, args := visibility(r.Context(), p, s.DB, "1802", "o")
	args = append(args, id)
	tag, err := s.DB.Exec(r.Context(), `UPDATE crm_activity a SET completed_at=COALESCE(completed_at,now())
		FROM crm_opportunity o WHERE a.opportunity_id=o.id AND a.id=$`+strconv.Itoa(len(args))+`
		AND o.deleted_at IS NULL AND `+vis, args...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.NotFound("Không tìm thấy hoạt động hoặc bạn không có quyền sửa")
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func empID(p *rbac.Principal) any {
	if p.EmployeeID == nil {
		return nil
	}
	return *p.EmployeeID
}

func parseDateTime(value string) (time.Time, error) {
	t, err := time.ParseInLocation("2006-01-02T15:04", strings.TrimSpace(value), platform.VN)
	if err != nil {
		return time.Time{}, platform.BadRequest("Thời gian hẹn không hợp lệ")
	}
	return t, nil
}
