package procurement

import (
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct{ DB *pgxpool.Pool }

func (s *Service) Routes(r chi.Router) {
	r.Get("/purchase-requests", platform.H(s.list))
	r.Post("/purchase-requests", platform.H(s.create))
	r.Post("/purchase-requests/{id}/submit", platform.H(s.submit))
	r.Post("/purchase-requests/{id}/review", platform.H(s.review))
	s.orderRoutes(r)
}

type itemInput struct {
	Description string  `json:"description"`
	Quantity    float64 `json:"quantity"`
	Unit        string  `json:"unit"`
	UnitPrice   float64 `json:"estimated_unit_price"`
}

type requestInput struct {
	NeededBy      string      `json:"needed_by"`
	Justification string      `json:"justification"`
	Items         []itemInput `json:"items"`
}

func (s *Service) scope(ctx *http.Request, p *rbac.Principal) (string, []any) {
	return s.scopeFor(ctx, p, "1901")
}

func (s *Service) scopeFor(ctx *http.Request, p *rbac.Principal, feature string) (string, []any) {
	if p.Can(feature, rbac.View) && p.Scope(feature) == "ALL" {
		return "TRUE", nil
	}
	args := []any{p.UserID}
	parts := []string{"pr.created_by=$1"}
	if p.EmpID() != 0 {
		args = append(args, p.EmpID())
		parts = append(parts, "pr.requester_employee_id=$"+strconv.Itoa(len(args)))
	}
	if p.Can(feature, rbac.View) && p.Scope(feature) == "DEPT" {
		args = append(args, p.DeptIDs(ctx.Context(), s.DB))
		parts = append(parts, "pr.department_id=ANY($"+strconv.Itoa(len(args))+"::bigint[])")
	}
	return "(" + strings.Join(parts, " OR ") + ")", args
}

func (s *Service) list(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1901", rbac.View); err != nil {
		return err
	}
	visible, args := s.scope(r, p)
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	where := "pr.deleted_at IS NULL AND " + visible
	if status != "" {
		switch status {
		case "DRAFT", "SUBMITTED", "APPROVED", "REJECTED":
		default:
			return platform.BadRequest("Trạng thái đề nghị mua không hợp lệ")
		}
		args = append(args, status)
		where += " AND pr.status=$" + strconv.Itoa(len(args))
	}
	rows, err := s.DB.Query(r.Context(), `SELECT pr.id,pr.request_no,COALESCE(d.name,''),COALESCE(e.full_name,''),
		pr.needed_by::text,pr.justification,pr.status,COALESCE(pr.review_note,''),pr.created_by,
		COALESCE((SELECT json_agg(json_build_object('id',i.id,'description',i.description,'quantity',i.quantity,
			'unit',i.unit,'estimated_unit_price',i.estimated_unit_price) ORDER BY i.id)
			FROM erp_purchase_request_item i WHERE i.request_id=pr.id),'[]')::text,
		EXISTS(SELECT 1 FROM erp_purchase_order po WHERE po.request_id=pr.id)
		FROM erp_purchase_request pr LEFT JOIN hr_department d ON d.id=pr.department_id
		LEFT JOIN hr_employee e ON e.id=pr.requester_employee_id
		WHERE `+where+` ORDER BY CASE pr.status WHEN 'SUBMITTED' THEN 1 WHEN 'DRAFT' THEN 2 ELSE 3 END,
		pr.needed_by,pr.id DESC LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, createdBy int64
		var no, dept, requester, needed, why, status, review, items string
		var hasOrder bool
		if err := rows.Scan(&id, &no, &dept, &requester, &needed, &why, &status, &review, &createdBy, &items, &hasOrder); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "request_no": no, "department": dept, "requester": requester,
			"needed_by": needed, "justification": why, "status": status, "review_note": review, "created_by": createdBy,
			"is_creator": createdBy == p.UserID, "has_purchase_order": hasOrder, "items": rawJSON(items)})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type rawJSON string

func (r rawJSON) MarshalJSON() ([]byte, error) { return []byte(r), nil }

func (s *Service) create(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1901", rbac.Add); err != nil {
		return err
	}
	var in requestInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	needed, err := platform.ParseDate(in.NeededBy)
	if err != nil {
		return err
	}
	in.Justification = strings.TrimSpace(in.Justification)
	if in.Justification == "" {
		return platform.BadRequest("Cần nêu lý do đề nghị mua hàng")
	}
	for i := range in.Items {
		in.Items[i].Description = strings.TrimSpace(in.Items[i].Description)
		in.Items[i].Unit = strings.TrimSpace(in.Items[i].Unit)
	}
	if err := validateItems(in.Items); err != nil {
		return err
	}

	var id int64
	var no string
	err = platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		var err error
		if no, err = platform.NextNo(r.Context(), tx, "MH", time.Now()); err != nil {
			return err
		}
		var dept any
		if p.DeptID != nil {
			dept = *p.DeptID
		}
		var requester any
		if p.EmployeeID != nil {
			requester = *p.EmployeeID
		}
		if err = tx.QueryRow(r.Context(), `INSERT INTO erp_purchase_request(request_no,department_id,requester_employee_id,
			needed_by,justification,created_by) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
			no, dept, requester, needed, in.Justification, p.UserID).Scan(&id); err != nil {
			return err
		}
		for _, item := range in.Items {
			if _, err := tx.Exec(r.Context(), `INSERT INTO erp_purchase_request_item(request_id,description,quantity,unit,estimated_unit_price)
				VALUES($1,$2,$3,$4,$5)`, id, item.Description, item.Quantity, item.Unit, item.UnitPrice); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1901", "INSERT", "erp_purchase_request", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id, "request_no": no})
	return nil
}

func validateItems(items []itemInput) error {
	if len(items) == 0 || len(items) > 100 {
		return platform.BadRequest("Đề nghị cần có từ 1 đến 100 dòng hàng")
	}
	for i := range items {
		if items[i].Description == "" || len(items[i].Description) > 300 ||
			items[i].Unit == "" || len(items[i].Unit) > 30 ||
			items[i].Quantity <= 0 || !hasDecimalPlaces(items[i].Quantity, 3) ||
			items[i].UnitPrice < 0 || !hasDecimalPlaces(items[i].UnitPrice, 2) {
			return platform.BadRequest("Dòng hàng %d thiếu tên/đơn vị hoặc có số lượng/đơn giá không hợp lệ", i+1)
		}
	}
	return nil
}

func hasDecimalPlaces(value float64, places int) bool {
	if math.IsNaN(value) || math.IsInf(value, 0) {
		return false
	}
	factor := math.Pow10(places)
	return math.Abs(value*factor-math.Round(value*factor)) < 1e-7
}

func (s *Service) submit(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1901", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE erp_purchase_request SET status='SUBMITTED',submitted_at=now(),updated_at=now()
		WHERE id=$1 AND created_by=$2 AND status='DRAFT' AND deleted_at IS NULL`, id, p.UserID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.Conflict("Chỉ người tạo được gửi đề nghị đang ở trạng thái nháp")
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1901", "SUBMIT", "erp_purchase_request", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

type reviewInput struct {
	Status string `json:"status"`
	Note   string `json:"note"`
}

func (s *Service) review(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1901", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in reviewInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Note = strings.TrimSpace(in.Note)
	if in.Status != "APPROVED" && in.Status != "REJECTED" {
		return platform.BadRequest("Kết quả duyệt phải là APPROVED hoặc REJECTED")
	}
	if in.Status == "REJECTED" && in.Note == "" {
		return platform.BadRequest("Cần ghi lý do từ chối")
	}
	visible, args := s.scope(r, p)
	args = append(args, id, in.Status, in.Note, p.UserID)
	if err := platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		query := `UPDATE erp_purchase_request pr SET status=$` + strconv.Itoa(len(args)-2) + `,review_note=NULLIF($` +
			strconv.Itoa(len(args)-1) + `,''),reviewed_at=now(),reviewed_by=$` + strconv.Itoa(len(args)) + `,updated_at=now()
			WHERE pr.id=$` + strconv.Itoa(len(args)-3) + ` AND pr.status='SUBMITTED' AND pr.deleted_at IS NULL AND ` + visible + `
			AND pr.created_by <> $` + strconv.Itoa(len(args)) + `
			RETURNING pr.created_by,pr.request_no`
		var requester int64
		var requestNo string
		if err := tx.QueryRow(r.Context(), query, args...).Scan(&requester, &requestNo); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Đề nghị không còn chờ duyệt hoặc ngoài phạm vi của bạn")
			}
			return err
		}
		severity, verb := "SUCCESS", "đã được duyệt"
		if in.Status == "REJECTED" {
			severity, verb = "WARNING", "bị từ chối"
		}
		_, err := tx.Exec(r.Context(), `INSERT INTO sys_notification(recipient_user_id,type,severity,title,body,link,source_feature,source_type,source_id)
			VALUES($1,'PURCHASE_REVIEWED',$2,$3,$4,'/f/1901','1901','PURCHASE_REQUEST',$5)`,
			requester, severity, "Kết quả đề nghị mua hàng "+requestNo, "Đề nghị mua hàng "+requestNo+" "+verb+". "+in.Note, id)
		return err
	}); err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1901", in.Status, "erp_purchase_request", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
