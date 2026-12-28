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

func (s *Service) invoiceRoutes(r chi.Router) {
	r.Get("/supplier-invoices/orders", platform.H(s.invoiceOrders))
	r.Get("/supplier-invoices", platform.H(s.listInvoices))
	r.Post("/supplier-invoices", platform.H(s.createInvoice))
}

func (s *Service) invoiceOrders(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1905", rbac.View); err != nil {
		return err
	}
	visible, args := s.scopeFor(r, p, "1905")
	rows, err := s.DB.Query(r.Context(), `SELECT po.id,po.order_no,po.supplier_name,po.status,
		COALESCE((SELECT json_agg(json_build_object('id',i.id,'description',i.description,'quantity',i.quantity,
			'unit',i.unit,'unit_price',i.unit_price,'received_quantity',COALESCE((SELECT sum(gr.quantity)
				FROM erp_goods_receipt_item gr WHERE gr.purchase_order_item_id=i.id),0),
			'invoiced_quantity',COALESCE((SELECT sum(ii.quantity) FROM erp_supplier_invoice_item ii
				WHERE ii.purchase_order_item_id=i.id),0)) ORDER BY i.id)
			FROM erp_purchase_order_item i WHERE i.purchase_order_id=po.id),'[]')::text
		FROM erp_purchase_order po JOIN erp_purchase_request pr ON pr.id=po.request_id
		WHERE po.status IN ('ISSUED','PARTIAL','RECEIVED') AND pr.deleted_at IS NULL AND `+visible+`
		ORDER BY po.created_at DESC,po.id DESC LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var orderNo, supplier, status, items string
		if err := rows.Scan(&id, &orderNo, &supplier, &status, &items); err != nil {
			return err
		}
		out = append(out, map[string]any{
			"id": id, "order_no": orderNo, "supplier_name": supplier, "status": status, "items": rawJSON(items),
		})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) listInvoices(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1905", rbac.View); err != nil {
		return err
	}
	orderID, err := strconv.ParseInt(r.URL.Query().Get("purchase_order_id"), 10, 64)
	if err != nil || orderID <= 0 {
		return platform.BadRequest("Cần chọn đơn đặt hàng hợp lệ")
	}
	visible, args := s.scopeFor(r, p, "1905")
	args = append(args, orderID)
	rows, err := s.DB.Query(r.Context(), `SELECT si.id,si.invoice_no,si.supplier_invoice_no,si.invoice_date::text,
		COALESCE(si.due_date::text,''),si.total_amount,si.match_status,COALESCE(si.match_note,''),
		COALESCE(si.note,''),si.created_at,
		COALESCE((SELECT json_agg(json_build_object('purchase_order_item_id',poi.id,'description',poi.description,'quantity',ii.quantity,
			'unit',poi.unit,'unit_price',ii.unit_price,'purchase_order_unit_price',poi.unit_price)
			ORDER BY poi.id) FROM erp_supplier_invoice_item ii
			JOIN erp_purchase_order_item poi ON poi.id=ii.purchase_order_item_id WHERE ii.invoice_id=si.id),'[]')::text
		FROM erp_supplier_invoice si
		JOIN erp_purchase_order po ON po.id=si.purchase_order_id
		JOIN erp_purchase_request pr ON pr.id=po.request_id
		WHERE si.purchase_order_id=$`+strconv.Itoa(len(args))+` AND pr.deleted_at IS NULL AND `+visible+`
		ORDER BY si.invoice_date DESC,si.id DESC`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var number, supplierNumber, invoiceDate, dueDate, status, matchNote, note, items string
		var total float64
		var createdAt time.Time
		if err := rows.Scan(&id, &number, &supplierNumber, &invoiceDate, &dueDate, &total,
			&status, &matchNote, &note, &createdAt, &items); err != nil {
			return err
		}
		out = append(out, map[string]any{
			"id": id, "invoice_no": number, "supplier_invoice_no": supplierNumber,
			"invoice_date": invoiceDate, "due_date": dueDate, "total_amount": total,
			"match_status": status, "match_note": matchNote, "note": note,
			"created_at": createdAt, "items": rawJSON(items),
		})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type invoiceLineInput struct {
	PurchaseOrderItemID int64   `json:"purchase_order_item_id"`
	Quantity            float64 `json:"quantity"`
	UnitPrice           float64 `json:"unit_price"`
}

type invoiceInput struct {
	PurchaseOrderID   int64              `json:"purchase_order_id"`
	SupplierInvoiceNo string             `json:"supplier_invoice_no"`
	InvoiceDate       string             `json:"invoice_date"`
	DueDate           string             `json:"due_date"`
	Note              string             `json:"note"`
	Items             []invoiceLineInput `json:"items"`
}

func validateInvoiceItems(items []invoiceLineInput) error {
	if len(items) == 0 || len(items) > 100 {
		return platform.BadRequest("Hóa đơn cần có từ 1 đến 100 dòng hàng")
	}
	seen := make(map[int64]bool, len(items))
	for _, item := range items {
		if item.PurchaseOrderItemID <= 0 || item.Quantity <= 0 || item.UnitPrice < 0 ||
			math.IsNaN(item.Quantity) || math.IsInf(item.Quantity, 0) ||
			math.IsNaN(item.UnitPrice) || math.IsInf(item.UnitPrice, 0) ||
			!hasDecimalPlaces(item.Quantity, 3) || !hasDecimalPlaces(item.UnitPrice, 2) ||
			seen[item.PurchaseOrderItemID] {
			return platform.BadRequest("Dòng hóa đơn có mã hàng trùng, số lượng hoặc đơn giá không hợp lệ")
		}
		seen[item.PurchaseOrderItemID] = true
	}
	return nil
}

func invoiceLineExceptions(description string, quantity, unitPrice, ordered, received, invoiced, orderPrice float64) []string {
	exceptions := []string{}
	description = truncateRunes(description, 80)
	if quantity+invoiced > ordered+1e-9 {
		exceptions = append(exceptions, description+": tổng lượng hóa đơn vượt số lượng đặt")
	}
	if quantity+invoiced > received+1e-9 {
		exceptions = append(exceptions, description+": tổng lượng hóa đơn vượt số lượng đã nhận")
	}
	if math.Abs(unitPrice-orderPrice) > 1e-7 {
		exceptions = append(exceptions, description+": đơn giá hóa đơn khác đơn giá đặt")
	}
	return exceptions
}

func truncateRunes(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit]) + "…"
}

func invoiceMatchNote(exceptions []string) string {
	note := strings.Join(exceptions, "; ")
	if len([]rune(note)) <= 2000 {
		return note
	}
	return string([]rune(note)[:1997]) + "..."
}

func (s *Service) createInvoice(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1905", rbac.Add); err != nil {
		return err
	}
	var in invoiceInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.SupplierInvoiceNo = strings.TrimSpace(in.SupplierInvoiceNo)
	in.Note = strings.TrimSpace(in.Note)
	if in.PurchaseOrderID <= 0 || in.SupplierInvoiceNo == "" ||
		len(in.SupplierInvoiceNo) > 100 || len(in.Note) > 1000 {
		return platform.BadRequest("Thông tin hóa đơn hoặc đơn đặt hàng không hợp lệ")
	}
	invoiceDate, err := platform.ParseDate(in.InvoiceDate)
	if err != nil {
		return err
	}
	var dueDate any
	if in.DueDate != "" {
		d, err := platform.ParseDate(in.DueDate)
		if err != nil {
			return err
		}
		if d.Before(invoiceDate) {
			return platform.BadRequest("Ngày đến hạn không được trước ngày hóa đơn")
		}
		dueDate = d
	}
	if err := validateInvoiceItems(in.Items); err != nil {
		return err
	}
	visible, scopeArgs := s.scopeFor(r, p, "1905")
	args := append(append([]any{}, scopeArgs...), in.PurchaseOrderID)
	orderArg := "$" + strconv.Itoa(len(args))
	var id int64
	var invoiceNo, status string
	var total float64
	matchNote := ""
	err = platform.InTx(r.Context(), s.DB, func(tx pgx.Tx) error {
		var poStatus string
		if err := tx.QueryRow(r.Context(), `SELECT po.status FROM erp_purchase_order po
			JOIN erp_purchase_request pr ON pr.id=po.request_id
			WHERE po.id=`+orderArg+` AND pr.deleted_at IS NULL AND `+visible+` FOR UPDATE OF po`, args...).
			Scan(&poStatus); err != nil {
			if err == pgx.ErrNoRows {
				return platform.Conflict("Không tìm thấy đơn đặt hàng trong phạm vi của bạn")
			}
			return err
		}
		if poStatus != "ISSUED" && poStatus != "PARTIAL" && poStatus != "RECEIVED" {
			return platform.Conflict("Chỉ có thể ghi nhận hóa đơn cho đơn đặt hàng đã phát hành")
		}
		rows, err := tx.Query(r.Context(), `SELECT poi.id,poi.description,poi.quantity,poi.unit_price,
			COALESCE((SELECT sum(ri.quantity) FROM erp_goods_receipt_item ri
				WHERE ri.purchase_order_item_id=poi.id),0),
			COALESCE((SELECT sum(ii.quantity) FROM erp_supplier_invoice_item ii
				WHERE ii.purchase_order_item_id=poi.id),0)
			FROM erp_purchase_order_item poi WHERE poi.purchase_order_id=$1 ORDER BY poi.id FOR UPDATE OF poi`,
			in.PurchaseOrderID)
		if err != nil {
			return err
		}
		type orderLine struct {
			id                                 int64
			description                        string
			ordered, price, received, invoiced float64
		}
		orderLines := make(map[int64]orderLine)
		for rows.Next() {
			var line orderLine
			if err := rows.Scan(&line.id, &line.description, &line.ordered, &line.price, &line.received, &line.invoiced); err != nil {
				rows.Close()
				return err
			}
			orderLines[line.id] = line
		}
		if err := rows.Err(); err != nil {
			rows.Close()
			return err
		}
		rows.Close()
		if len(orderLines) == 0 {
			return platform.Conflict("Đơn đặt hàng chưa có dòng hàng")
		}
		exceptions := []string{}
		for _, item := range in.Items {
			line, ok := orderLines[item.PurchaseOrderItemID]
			if !ok {
				return platform.BadRequest("Dòng hóa đơn không thuộc đơn đặt hàng đã chọn")
			}
			exceptions = append(exceptions, invoiceLineExceptions(line.description, item.Quantity,
				item.UnitPrice, line.ordered, line.received, line.invoiced, line.price)...)
			total += item.Quantity * item.UnitPrice
		}
		matchNote = invoiceMatchNote(exceptions)
		status = "MATCHED"
		if len(exceptions) > 0 {
			status = "EXCEPTION"
		}
		no, err := platform.NextNo(r.Context(), tx, "HD", time.Now())
		if err != nil {
			return err
		}
		if err := tx.QueryRow(r.Context(), `INSERT INTO erp_supplier_invoice(invoice_no,purchase_order_id,
			supplier_invoice_no,invoice_date,due_date,total_amount,match_status,match_note,note,created_by)
			VALUES($1,$2,$3,$4,$5,$6,$7,NULLIF($8,''),NULLIF($9,''),$10) RETURNING id`,
			no, in.PurchaseOrderID, in.SupplierInvoiceNo, invoiceDate, dueDate, total, status, matchNote, in.Note, p.UserID).Scan(&id); err != nil {
			return err
		}
		for _, item := range in.Items {
			if _, err := tx.Exec(r.Context(), `INSERT INTO erp_supplier_invoice_item(invoice_id,purchase_order_item_id,quantity,unit_price)
				VALUES($1,$2,$3,$4)`, id, item.PurchaseOrderItemID, item.Quantity, item.UnitPrice); err != nil {
				return err
			}
		}
		invoiceNo = no
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1905", "INSERT", "erp_supplier_invoice", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{
		"id": id, "invoice_no": invoiceNo, "total_amount": total, "match_status": status, "match_note": matchNote,
	})
	return nil
}
