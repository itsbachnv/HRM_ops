package procurement

import (
	"math"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func (s *Service) orderRoutes(r chi.Router) {
	r.Get("/purchase-orders", platform.H(s.listOrders))
	r.Post("/purchase-orders", platform.H(s.createOrder))
	r.Post("/purchase-orders/{id}/issue", platform.H(s.issueOrder))
	r.Post("/purchase-orders/{id}/receipts", platform.H(s.receiveOrder))
	s.quoteRoutes(r)
	s.supplierRoutes(r)
	s.invoiceRoutes(r)
}

func (s *Service) listOrders(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1902", rbac.View); err != nil {
		return err
	}
	visible, args := s.scopeFor(r, p, "1902")
	rows, err := s.DB.Query(r.Context(), `SELECT po.id,po.order_no,po.request_id,pr.request_no,COALESCE(q.quote_no,''),
		po.supplier_name,COALESCE(po.supplier_tax_code,''),COALESCE(po.supplier_contact_name,''),
		COALESCE(po.supplier_phone,''),COALESCE(po.supplier_email,''),COALESCE(po.supplier_address,''),
		COALESCE(po.expected_delivery_date::text,''),
		COALESCE(po.note,''),po.status,po.created_by,COALESCE(d.name,''),COALESCE(e.full_name,''),
		COALESCE((SELECT json_agg(json_build_object('id',i.id,'description',i.description,'quantity',i.quantity,
			'unit',i.unit,'unit_price',i.unit_price,'received_quantity',COALESCE((SELECT sum(ri.quantity)
				FROM erp_goods_receipt_item ri WHERE ri.purchase_order_item_id=i.id),0)) ORDER BY i.id)
			FROM erp_purchase_order_item i WHERE i.purchase_order_id=po.id),'[]')::text,
		COALESCE((SELECT json_agg(json_build_object('id',gr.id,'receipt_no',gr.receipt_no,
			'wms_doc_no',COALESCE(gr.wms_doc_no,''),'note',COALESCE(gr.note,''),'received_at',gr.received_at,
			'items',COALESCE((SELECT json_agg(json_build_object('description',i.description,'quantity',ri.quantity)
				ORDER BY i.id) FROM erp_goods_receipt_item ri
				JOIN erp_purchase_order_item i ON i.id=ri.purchase_order_item_id WHERE ri.receipt_id=gr.id),'[]'::json))
			ORDER BY gr.received_at DESC,gr.id DESC)
			FROM erp_goods_receipt gr WHERE gr.purchase_order_id=po.id),'[]')::text
		FROM erp_purchase_order po JOIN erp_purchase_request pr ON pr.id=po.request_id
		LEFT JOIN erp_supplier_quote q ON q.id=po.quote_id
		LEFT JOIN hr_department d ON d.id=pr.department_id
		LEFT JOIN hr_employee e ON e.id=pr.requester_employee_id
		WHERE pr.deleted_at IS NULL AND `+visible+` ORDER BY po.created_at DESC,po.id DESC LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id, requestID, createdBy int64
		var no, requestNo, quoteNo, supplier, taxCode, contact, phone, email, address, delivery, note, status, dept, requester, items, receipts string
		if err := rows.Scan(&id, &no, &requestID, &requestNo, &quoteNo, &supplier, &taxCode, &contact, &phone, &email, &address, &delivery,
			&note, &status, &createdBy, &dept, &requester, &items, &receipts); err != nil {
			return err
		}
		out = append(out, map[string]any{
			"id": id, "order_no": no, "request_id": requestID, "request_no": requestNo, "quote_no": quoteNo,
			"supplier_name": supplier, "supplier_tax_code": taxCode, "supplier_contact_name": contact,
			"supplier_phone": phone, "supplier_email": email, "supplier_address": address,
			"expected_delivery_date": delivery, "note": note, "status": status, "department": dept,
			"requester": requester, "is_creator": createdBy == p.UserID, "items": rawJSON(items), "receipts": rawJSON(receipts),
		})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type orderItemInput struct {
	RequestItemID int64   `json:"request_item_id"`
	UnitPrice     float64 `json:"unit_price"`
}

func (s *Service) createOrder(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1902", rbac.Add); err != nil {
		return err
	}
	var in struct {
		QuoteID int64 `json:"quote_id"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.QuoteID <= 0 {
		return platform.BadRequest("Cần chọn báo giá đã được duyệt")
	}
	visible, args := s.scopeFor(r, p, "1902")
	var id int64
	var orderNo, quoteNo string
	err := platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		var requestID int64
		if err := tx.QueryRow(r.Context(), `SELECT request_id FROM erp_supplier_quote WHERE id=$1`,
			in.QuoteID).Scan(&requestID); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Không tìm thấy báo giá")
			}
			return err
		}
		requestArgs := append(append([]any{}, args...), requestID)
		requestArg := "$" + strconv.Itoa(len(requestArgs))
		var lockedRequestID int64
		if err := tx.QueryRow(r.Context(), `SELECT pr.id FROM erp_purchase_request pr
			WHERE pr.id=`+requestArg+` AND pr.status='APPROVED' AND pr.deleted_at IS NULL AND `+visible+`
			FOR UPDATE OF pr`, requestArgs...).Scan(&lockedRequestID); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Đề nghị mua hàng nằm ngoài phạm vi hoặc chưa được duyệt")
			}
			return err
		}
		var supplier, taxCode, contact, phone, email, address, delivery, note string
		var valid bool
		if err := tx.QueryRow(r.Context(), `SELECT q.quote_no,q.supplier_name,
			COALESCE(q.supplier_tax_code,''),COALESCE(q.supplier_contact_name,''),COALESCE(q.supplier_phone,''),
			COALESCE(q.supplier_email,''),COALESCE(q.supplier_address,''),COALESCE(q.expected_delivery_date::text,''),
			COALESCE(q.note,''),(q.valid_until IS NULL OR q.valid_until>=CURRENT_DATE)
			FROM erp_supplier_quote q
			WHERE q.id=$1 AND q.request_id=$2 AND q.status='SELECTED' FOR UPDATE OF q`,
			in.QuoteID, requestID).
			Scan(&quoteNo, &supplier, &taxCode, &contact, &phone, &email, &address, &delivery, &note, &valid); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Chỉ có thể lập đơn từ báo giá đã chọn, còn hiệu lực và trong phạm vi của bạn")
			}
			return err
		}
		if !valid {
			return platform.Conflict("Báo giá đã hết hạn")
		}
		var orderExists bool
		if err := tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM erp_purchase_order WHERE request_id=$1)`,
			requestID).Scan(&orderExists); err != nil {
			return err
		}
		if orderExists {
			return platform.Conflict("Đề nghị này đã có đơn đặt hàng")
		}
		no, err := platform.NextNo(r.Context(), tx, "DH", time.Now())
		if err != nil {
			return err
		}
		if err := tx.QueryRow(r.Context(), `INSERT INTO erp_purchase_order(order_no,request_id,quote_id,supplier_name,
			supplier_tax_code,supplier_contact_name,supplier_phone,supplier_email,supplier_address,
			expected_delivery_date,note,created_by)
			VALUES($1,$2,$3,$4,NULLIF($5,''),NULLIF($6,''),NULLIF($7,''),NULLIF($8,''),NULLIF($9,''),
			NULLIF($10,'')::date,NULLIF($11,''),$12) RETURNING id`,
			no, requestID, in.QuoteID, supplier, taxCode, contact, phone, email, address, delivery, note, p.UserID).Scan(&id); err != nil {
			return err
		}
		tag, err := tx.Exec(r.Context(), `INSERT INTO erp_purchase_order_item(purchase_order_id,request_item_id,
			description,quantity,unit,unit_price)
			SELECT $1,ri.id,ri.description,ri.quantity,ri.unit,qi.unit_price
			FROM erp_supplier_quote_item qi JOIN erp_purchase_request_item ri ON ri.id=qi.request_item_id
			WHERE qi.quote_id=$2 ORDER BY ri.id`, id, in.QuoteID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return platform.Conflict("Báo giá không có dòng hàng")
		}
		orderNo = no
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1902", "INSERT", "erp_purchase_order", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id, "order_no": orderNo})
	return nil
}

func (s *Service) issueOrder(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1902", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	visible, args := s.scopeFor(r, p, "1902")
	args = append(args, id, p.UserID)
	query := `WITH issued AS (
		UPDATE erp_purchase_order po SET status='ISSUED',issued_by=$` + strconv.Itoa(len(args)) +
		`,issued_at=now() FROM erp_purchase_request pr WHERE po.id=$` + strconv.Itoa(len(args)-1) +
		` AND pr.id=po.request_id AND pr.deleted_at IS NULL AND po.status='DRAFT' AND po.created_by=$` +
		strconv.Itoa(len(args)) + ` AND ` + visible +
		` RETURNING po.order_no,po.request_id
	), notification AS (
		INSERT INTO sys_notification(recipient_user_id,type,severity,title,body,link,source_feature,source_type,source_id)
		SELECT pr.created_by,'PURCHASE_ORDER_ISSUED','INFO','Đơn đặt hàng đã phát hành '||i.order_no,
			'Đề nghị mua hàng của bạn đã được lập thành đơn đặt hàng.','/f/1902','1902','PURCHASE_ORDER',i.request_id
		FROM issued i JOIN erp_purchase_request pr ON pr.id=i.request_id
		WHERE pr.created_by <> $` + strconv.Itoa(len(args)) + ` RETURNING id
	)
	SELECT i.order_no,i.request_id FROM issued i CROSS JOIN (SELECT count(*) FROM notification) n`
	var orderNo string
	var requestID int64
	if err := s.DB.QueryRow(r.Context(), query, args...).Scan(&orderNo, &requestID); err != nil {
		if err == pgx.ErrNoRows {
			return platform.Conflict("Chỉ người lập được phát hành đơn đang ở trạng thái nháp")
		}
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1902", "ISSUE", "erp_purchase_order", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true, "order_no": orderNo, "request_id": requestID})
	return nil
}

type receiptLineInput struct {
	PurchaseOrderItemID int64   `json:"purchase_order_item_id"`
	Quantity            float64 `json:"quantity"`
}

type receiptInput struct {
	WMSDocNo string             `json:"wms_doc_no"`
	Note     string             `json:"note"`
	Items    []receiptLineInput `json:"items"`
}

func validateReceiptItems(items []receiptLineInput) error {
	if len(items) == 0 || len(items) > 100 {
		return platform.BadRequest("Phiếu nhận cần có từ 1 đến 100 dòng hàng")
	}

	seen := make(map[int64]bool, len(items))
	for _, item := range items {
		if item.PurchaseOrderItemID <= 0 || item.Quantity <= 0 ||
			math.IsNaN(item.Quantity) || math.IsInf(item.Quantity, 0) ||
			!hasDecimalPlaces(item.Quantity, 3) || seen[item.PurchaseOrderItemID] {
			return platform.BadRequest("Dòng nhận hàng có mã hàng trùng hoặc số lượng không hợp lệ")
		}
		seen[item.PurchaseOrderItemID] = true
	}
	return nil
}

func validateOrderItems(items []orderItemInput) error {
	if len(items) == 0 || len(items) > 100 {
		return platform.BadRequest("Đơn đặt hàng cần bao gồm từ 1 đến 100 dòng hàng")
	}
	seen := make(map[int64]bool, len(items))
	for _, item := range items {
		if item.RequestItemID <= 0 || item.UnitPrice < 0 ||
			math.IsNaN(item.UnitPrice) || math.IsInf(item.UnitPrice, 0) ||
			!hasDecimalPlaces(item.UnitPrice, 2) || seen[item.RequestItemID] {
			return platform.BadRequest("Dòng đơn hàng có mã dòng trùng hoặc đơn giá không hợp lệ")
		}
		seen[item.RequestItemID] = true
	}
	return nil
}

func validateApprovedUnitPrice(quoted, approvedEstimate float64) error {
	if quoted > approvedEstimate {
		return platform.Conflict("Đơn giá báo giá vượt mức ước tính đã duyệt; cần lập lại đề nghị để duyệt ngân sách mới")
	}
	return nil
}

func (s *Service) receiveOrder(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1902", rbac.Add); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in receiptInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.WMSDocNo = strings.TrimSpace(in.WMSDocNo)
	in.Note = strings.TrimSpace(in.Note)
	if len(in.WMSDocNo) > 100 || len(in.Note) > 1000 {
		return platform.BadRequest("Số chứng từ WMS hoặc ghi chú vượt quá độ dài cho phép")
	}
	if err := validateReceiptItems(in.Items); err != nil {
		return err
	}
	visible, args := s.scopeFor(r, p, "1902")
	args = append(args, id)
	orderArg := "$" + strconv.Itoa(len(args))
	var receiptID int64
	var receiptNo, newStatus string
	err = platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		var orderStatus, orderNo string
		var requestCreator int64
		if err := tx.QueryRow(r.Context(), `SELECT po.status,pr.created_by,po.order_no FROM erp_purchase_order po
			JOIN erp_purchase_request pr ON pr.id=po.request_id
			WHERE po.id=`+orderArg+` AND pr.deleted_at IS NULL AND `+visible+` FOR UPDATE OF po`, args...).Scan(&orderStatus, &requestCreator, &orderNo); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Không tìm thấy đơn đặt hàng trong phạm vi của bạn")
			}
			return err
		}
		if orderStatus != "ISSUED" && orderStatus != "PARTIAL" {
			return platform.Conflict("Chỉ nhận hàng cho đơn đã phát hành và chưa nhận đủ")
		}
		no, err := platform.NextNo(r.Context(), tx, "NH", time.Now())
		if err != nil {
			return err
		}
		if err := tx.QueryRow(r.Context(), `INSERT INTO erp_goods_receipt(receipt_no,purchase_order_id,wms_doc_no,note,received_by)
			VALUES($1,$2,NULLIF($3,''),NULLIF($4,''),$5) RETURNING id`,
			no, id, in.WMSDocNo, in.Note, p.UserID).Scan(&receiptID); err != nil {
			return err
		}
		for _, item := range in.Items {
			var ordered, received float64
			err := tx.QueryRow(r.Context(), `SELECT poi.quantity,COALESCE(sum(ri.quantity),0)
				FROM erp_purchase_order_item poi LEFT JOIN erp_goods_receipt_item ri ON ri.purchase_order_item_id=poi.id
				WHERE poi.id=$1 AND poi.purchase_order_id=$2 GROUP BY poi.id`, item.PurchaseOrderItemID, id).
				Scan(&ordered, &received)
			if err != nil {
				if err == pgx.ErrNoRows {
					return platform.BadRequest("Dòng hàng không thuộc đơn đặt hàng này")
				}
				return err
			}
			if item.Quantity > ordered-received+1e-9 {
				return platform.Conflict("Số lượng nhận vượt số lượng còn lại của đơn đặt hàng")
			}
			if _, err := tx.Exec(r.Context(), `INSERT INTO erp_goods_receipt_item(receipt_id,purchase_order_item_id,quantity)
				VALUES($1,$2,$3)`, receiptID, item.PurchaseOrderItemID, item.Quantity); err != nil {
				return err
			}
		}
		var complete bool
		if err := tx.QueryRow(r.Context(), `SELECT NOT EXISTS(
			SELECT 1 FROM erp_purchase_order_item poi
			LEFT JOIN (SELECT purchase_order_item_id,sum(quantity) AS received FROM erp_goods_receipt_item GROUP BY purchase_order_item_id) r
			  ON r.purchase_order_item_id=poi.id
			WHERE poi.purchase_order_id=$1 AND COALESCE(r.received,0)<poi.quantity)`, id).Scan(&complete); err != nil {
			return err
		}
		newStatus = "PARTIAL"
		if complete {
			newStatus = "RECEIVED"
		}
		if _, err := tx.Exec(r.Context(), `UPDATE erp_purchase_order SET status=$2 WHERE id=$1`, id, newStatus); err != nil {
			return err
		}
		_, err = tx.Exec(r.Context(), `INSERT INTO sys_notification(recipient_user_id,type,severity,title,body,link,source_feature,source_type,source_id)
			VALUES($1,'PURCHASE_RECEIVED','INFO',$2,$3,'/f/1902','1902','PURCHASE_ORDER',$4)`,
			requestCreator, "Đã nhận hàng "+orderNo, "Đơn đặt hàng đã nhận một đợt hàng; trạng thái hiện tại: "+newStatus+".", id)
		if err != nil {
			return err
		}
		receiptNo = no
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1902", "RECEIVE", "erp_goods_receipt", receiptID, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": receiptID, "receipt_no": receiptNo, "order_status": newStatus})
	return nil
}
