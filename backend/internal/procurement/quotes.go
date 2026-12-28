package procurement

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func (s *Service) quoteRoutes(r chi.Router) {
	r.Get("/purchase-quotes", platform.H(s.listQuotes))
	r.Post("/purchase-quotes", platform.H(s.createQuote))
	r.Post("/purchase-quotes/{id}/select", platform.H(s.selectQuote))
}

func (s *Service) listQuotes(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1903", rbac.View); err != nil {
		return err
	}
	requestID, err := strconv.ParseInt(r.URL.Query().Get("request_id"), 10, 64)
	if err != nil || requestID <= 0 {
		return platform.BadRequest("Cần chọn đề nghị mua hàng hợp lệ để so sánh báo giá")
	}
	visible, args := s.scopeFor(r, p, "1903")
	args = append(args, requestID)
	rows, err := s.DB.Query(r.Context(), `SELECT q.id,q.quote_no,q.supplier_name,COALESCE(q.supplier_tax_code,''),
		COALESCE(q.supplier_contact_name,''),COALESCE(q.supplier_phone,''),COALESCE(q.supplier_email,''),
		COALESCE(q.supplier_address,''),COALESCE(q.valid_until::text,''),COALESCE(q.expected_delivery_date::text,''),
		COALESCE(q.payment_terms,''),COALESCE(q.note,''),q.status,q.created_at,
		COALESCE((SELECT sum(ri.quantity*qi.unit_price) FROM erp_supplier_quote_item qi
			JOIN erp_purchase_request_item ri ON ri.id=qi.request_item_id WHERE qi.quote_id=q.id),0),
		COALESCE((SELECT json_agg(json_build_object('request_item_id',ri.id,'description',ri.description,
			'quantity',ri.quantity,'unit',ri.unit,'estimated_unit_price',ri.estimated_unit_price,'unit_price',qi.unit_price)
			ORDER BY ri.id) FROM erp_supplier_quote_item qi
			JOIN erp_purchase_request_item ri ON ri.id=qi.request_item_id WHERE qi.quote_id=q.id),'[]')::text
		FROM erp_supplier_quote q JOIN erp_purchase_request pr ON pr.id=q.request_id
		WHERE q.request_id=$`+strconv.Itoa(len(args))+` AND pr.status='APPROVED' AND pr.deleted_at IS NULL AND `+visible+`
		ORDER BY CASE q.status WHEN 'SELECTED' THEN 0 ELSE 1 END,q.created_at DESC,q.id DESC`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var no, supplier, taxCode, contact, phone, email, address, validUntil, delivery, terms, note, status, items string
		var createdAt time.Time
		var total float64
		if err := rows.Scan(&id, &no, &supplier, &taxCode, &contact, &phone, &email, &address, &validUntil, &delivery,
			&terms, &note, &status, &createdAt, &total, &items); err != nil {
			return err
		}
		out = append(out, map[string]any{
			"id": id, "quote_no": no, "supplier_name": supplier, "supplier_tax_code": taxCode,
			"supplier_contact_name": contact, "supplier_phone": phone, "supplier_email": email,
			"supplier_address": address, "valid_until": validUntil, "expected_delivery_date": delivery,
			"payment_terms": terms, "note": note, "status": status, "created_at": createdAt,
			"total": total, "items": rawJSON(items),
		})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type quoteInput struct {
	RequestID            int64            `json:"request_id"`
	SupplierID           int64            `json:"supplier_id"`
	ValidUntil           string           `json:"valid_until"`
	ExpectedDeliveryDate string           `json:"expected_delivery_date"`
	PaymentTerms         string           `json:"payment_terms"`
	Note                 string           `json:"note"`
	Items                []orderItemInput `json:"items"`
}

func (s *Service) createQuote(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1903", rbac.Add); err != nil {
		return err
	}
	if err := p.Require("1904", rbac.View); err != nil {
		return err
	}
	var in quoteInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.PaymentTerms = strings.TrimSpace(in.PaymentTerms)
	in.Note = strings.TrimSpace(in.Note)
	if in.RequestID <= 0 || in.SupplierID <= 0 ||
		len(in.PaymentTerms) > 200 || len(in.Note) > 1000 {
		return platform.BadRequest("Thông tin báo giá hoặc mã nhà cung cấp không hợp lệ")
	}
	if err := validateOrderItems(in.Items); err != nil {
		return err
	}
	var validUntil, delivery any
	if in.ValidUntil != "" {
		d, err := platform.ParseDate(in.ValidUntil)
		if err != nil {
			return err
		}
		validUntil = d
	}
	if in.ExpectedDeliveryDate != "" {
		d, err := platform.ParseDate(in.ExpectedDeliveryDate)
		if err != nil {
			return err
		}
		delivery = d
	}
	visible, args := s.scopeFor(r, p, "1903")
	args = append(args, in.RequestID)
	requestArg := "$" + strconv.Itoa(len(args))
	var id int64
	var quoteNo string
	err := platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		var requestID int64
		if err := tx.QueryRow(r.Context(), `SELECT pr.id FROM erp_purchase_request pr
			WHERE pr.id=`+requestArg+` AND pr.status='APPROVED' AND pr.deleted_at IS NULL AND `+visible+`
			FOR UPDATE OF pr`, args...).Scan(&requestID); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Chỉ có thể báo giá cho đề nghị đã duyệt và nằm trong phạm vi của bạn")
			}
			return err
		}
		var hasOrder bool
		if err := tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM erp_purchase_order WHERE request_id=$1)`,
			in.RequestID).Scan(&hasOrder); err != nil {
			return err
		}
		if hasOrder {
			return platform.Conflict("Đề nghị này đã có đơn đặt hàng, không thể thêm báo giá")
		}
		var supplierName, supplierTaxCode, supplierContact, supplierPhone, supplierEmail, supplierAddress, supplierTerms string
		supplierArgs := []any{in.SupplierID}
		supplierWhere := "id=$1 AND is_active"
		if p.Scope("1904") != "ALL" {
			supplierArgs = append(supplierArgs, p.UserID)
			supplierWhere += " AND created_by=$2"
		}
		if err := tx.QueryRow(r.Context(), `SELECT name,COALESCE(tax_code,''),COALESCE(contact_name,''),
			COALESCE(phone,''),COALESCE(email,''),COALESCE(address,''),COALESCE(payment_terms,'')
			FROM erp_supplier WHERE `+supplierWhere+` FOR SHARE`, supplierArgs...).
			Scan(&supplierName, &supplierTaxCode, &supplierContact, &supplierPhone, &supplierEmail, &supplierAddress, &supplierTerms); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Nhà cung cấp không tồn tại hoặc đã ngừng hoạt động")
			}
			return err
		}
		if in.PaymentTerms == "" {
			in.PaymentTerms = supplierTerms
		}
		rows, err := tx.Query(r.Context(), `SELECT id,description,quantity,unit,estimated_unit_price
			FROM erp_purchase_request_item WHERE request_id=$1 ORDER BY id FOR UPDATE`, in.RequestID)
		if err != nil {
			return err
		}
		type requestedLine struct {
			id          int64
			description string
			quantity    float64
			unit        string
			estimate    float64
		}
		requested := make([]requestedLine, 0, len(in.Items))
		for rows.Next() {
			var line requestedLine
			if err := rows.Scan(&line.id, &line.description, &line.quantity, &line.unit, &line.estimate); err != nil {
				rows.Close()
				return err
			}
			requested = append(requested, line)
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		if len(requested) == 0 || len(requested) != len(in.Items) {
			return platform.BadRequest("Báo giá phải bao gồm đầy đủ dòng hàng của đề nghị đã duyệt")
		}
		prices := make(map[int64]float64, len(in.Items))
		for _, item := range in.Items {
			prices[item.RequestItemID] = item.UnitPrice
		}
		for _, line := range requested {
			price, ok := prices[line.id]
			if !ok {
				return platform.BadRequest("Báo giá phải bao gồm đầy đủ dòng hàng của đề nghị đã duyệt")
			}
			if err := validateApprovedUnitPrice(price, line.estimate); err != nil {
				return err
			}
		}
		no, err := platform.NextNo(r.Context(), tx, "BG", time.Now())
		if err != nil {
			return err
		}
		if err := tx.QueryRow(r.Context(), `INSERT INTO erp_supplier_quote(quote_no,request_id,supplier_id,supplier_name,
			supplier_tax_code,supplier_contact_name,supplier_phone,supplier_email,supplier_address,valid_until,
			expected_delivery_date,payment_terms,note,created_by)
			VALUES($1,$2,$3,$4,NULLIF($5,''),NULLIF($6,''),NULLIF($7,''),NULLIF($8,''),NULLIF($9,''),
			$10,$11,NULLIF($12,''),NULLIF($13,''),$14) RETURNING id`,
			no, in.RequestID, in.SupplierID, supplierName, supplierTaxCode, supplierContact, supplierPhone,
			supplierEmail, supplierAddress, validUntil, delivery,
			in.PaymentTerms, in.Note, p.UserID).Scan(&id); err != nil {
			return err
		}
		for _, item := range in.Items {
			if _, err := tx.Exec(r.Context(), `INSERT INTO erp_supplier_quote_item(quote_id,request_item_id,unit_price)
				VALUES($1,$2,$3)`, id, item.RequestItemID, item.UnitPrice); err != nil {
				return err
			}
		}
		quoteNo = no
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1903", "INSERT", "erp_supplier_quote", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id, "quote_no": quoteNo})
	return nil
}

func (s *Service) selectQuote(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1903", rbac.Approve); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	visible, args := s.scopeFor(r, p, "1903")
	var requestID, requestCreator int64
	var quoteNo string
	err = platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		if err := tx.QueryRow(r.Context(), `SELECT request_id FROM erp_supplier_quote WHERE id=$1`, id).Scan(&requestID); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Không tìm thấy báo giá")
			}
			return err
		}
		requestArgs := append(append([]any{}, args...), requestID)
		requestArg := "$" + strconv.Itoa(len(requestArgs))
		if err := tx.QueryRow(r.Context(), `SELECT pr.created_by FROM erp_purchase_request pr
			WHERE pr.id=`+requestArg+` AND pr.status='APPROVED' AND pr.deleted_at IS NULL AND `+visible+`
			FOR UPDATE OF pr`, requestArgs...).Scan(&requestCreator); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Đề nghị mua hàng nằm ngoài phạm vi hoặc chưa được duyệt")
			}
			return err
		}
		var valid bool
		if err := tx.QueryRow(r.Context(), `SELECT quote_no,(valid_until IS NULL OR valid_until>=CURRENT_DATE)
			FROM erp_supplier_quote WHERE id=$1 AND request_id=$2 FOR UPDATE`,
			id, requestID).Scan(&quoteNo, &valid); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Không tìm thấy báo giá cho đề nghị đã duyệt")
			}
			return err
		}
		if !valid {
			return platform.Conflict("Báo giá đã hết hạn")
		}
		var hasOrder bool
		if err := tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM erp_purchase_order WHERE request_id=$1)`,
			requestID).Scan(&hasOrder); err != nil {
			return err
		}
		if hasOrder {
			return platform.Conflict("Đề nghị này đã có đơn đặt hàng")
		}
		if _, err := tx.Exec(r.Context(), `UPDATE erp_supplier_quote SET status='RECORDED'
			WHERE request_id=$1 AND status='SELECTED'`, requestID); err != nil {
			return err
		}
		tag, err := tx.Exec(r.Context(), `UPDATE erp_supplier_quote SET status='SELECTED'
			WHERE id=$1 AND request_id=$2 AND status='RECORDED'`, id, requestID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return platform.Conflict("Báo giá không còn ở trạng thái có thể chọn")
		}
		if requestCreator != p.UserID {
			if _, err := tx.Exec(r.Context(), `INSERT INTO sys_notification(recipient_user_id,type,severity,title,body,link,source_feature,source_type,source_id)
				VALUES($1,'PURCHASE_QUOTE_SELECTED','INFO',$2,$3,'/f/1903','1903','PURCHASE_REQUEST',$4)`,
				requestCreator, "Đã chọn báo giá "+quoteNo, "Một nhà cung cấp đã được chọn cho đề nghị mua hàng của bạn.", requestID); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1903", "SELECT", "erp_supplier_quote", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true, "request_id": requestID, "quote_no": quoteNo})
	return nil
}
