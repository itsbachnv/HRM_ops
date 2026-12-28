package procurement

import (
	"net/http"
	"net/mail"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func (s *Service) supplierRoutes(r chi.Router) {
	r.Get("/suppliers", platform.H(s.listSuppliers))
	r.Post("/suppliers", platform.H(s.createSupplier))
	r.Put("/suppliers/{id}", platform.H(s.updateSupplier))
	r.Post("/suppliers/{id}/active", platform.H(s.setSupplierActive))
}

func (s *Service) listSuppliers(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1904", rbac.View); err != nil {
		return err
	}
	conditions := []string{}
	args := []any{}
	if p.Scope("1904") != "ALL" {
		args = append(args, p.UserID)
		conditions = append(conditions, "created_by=$1")
	}
	if r.URL.Query().Get("include_inactive") != "true" {
		conditions = append(conditions, "is_active")
	}
	where := "TRUE"
	if len(conditions) > 0 {
		where = strings.Join(conditions, " AND ")
	}
	rows, err := s.DB.Query(r.Context(), `SELECT id,name,COALESCE(tax_code,''),COALESCE(contact_name,''),
		COALESCE(phone,''),COALESCE(email,''),COALESCE(address,''),COALESCE(payment_terms,''),
		COALESCE(note,''),is_active FROM erp_supplier WHERE `+where+` ORDER BY is_active DESC,name,id LIMIT 1000`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var name, taxCode, contact, phone, email, address, terms, note string
		var active bool
		if err := rows.Scan(&id, &name, &taxCode, &contact, &phone, &email, &address, &terms, &note, &active); err != nil {
			return err
		}
		out = append(out, map[string]any{
			"id": id, "name": name, "tax_code": taxCode, "contact_name": contact, "phone": phone,
			"email": email, "address": address, "payment_terms": terms, "note": note, "is_active": active,
		})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

type supplierInput struct {
	Name         string `json:"name"`
	TaxCode      string `json:"tax_code"`
	ContactName  string `json:"contact_name"`
	Phone        string `json:"phone"`
	Email        string `json:"email"`
	Address      string `json:"address"`
	PaymentTerms string `json:"payment_terms"`
	Note         string `json:"note"`
}

func normalizeSupplier(in *supplierInput) error {
	in.Name = strings.TrimSpace(in.Name)
	in.TaxCode = strings.TrimSpace(in.TaxCode)
	in.ContactName = strings.TrimSpace(in.ContactName)
	in.Phone = strings.TrimSpace(in.Phone)
	in.Email = strings.TrimSpace(in.Email)
	in.Address = strings.TrimSpace(in.Address)
	in.PaymentTerms = strings.TrimSpace(in.PaymentTerms)
	in.Note = strings.TrimSpace(in.Note)
	if in.Name == "" || len(in.Name) > 200 || len(in.TaxCode) > 40 ||
		len(in.ContactName) > 200 || len(in.Phone) > 40 || len(in.Email) > 200 ||
		len(in.Address) > 500 || len(in.PaymentTerms) > 200 || len(in.Note) > 1000 {
		return platform.BadRequest("Thông tin nhà cung cấp thiếu tên hoặc vượt quá độ dài cho phép")
	}
	if in.Email != "" {
		addr, err := mail.ParseAddress(in.Email)
		if err != nil || addr.Address != in.Email {
			return platform.BadRequest("Địa chỉ email nhà cung cấp không hợp lệ")
		}
	}
	return nil
}

func (s *Service) createSupplier(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1904", rbac.Add); err != nil {
		return err
	}
	var in supplierInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := normalizeSupplier(&in); err != nil {
		return err
	}
	var id int64
	err := s.DB.QueryRow(r.Context(), `INSERT INTO erp_supplier(name,tax_code,contact_name,phone,email,address,payment_terms,note,created_by)
		VALUES($1,NULLIF($2,''),NULLIF($3,''),NULLIF($4,''),NULLIF($5,''),NULLIF($6,''),NULLIF($7,''),NULLIF($8,''),$9)
		RETURNING id`, in.Name, in.TaxCode, in.ContactName, in.Phone, in.Email, in.Address, in.PaymentTerms, in.Note, p.UserID).Scan(&id)
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1904", "INSERT", "erp_supplier", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, http.StatusCreated, map[string]any{"id": id})
	return nil
}

func (s *Service) updateSupplier(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1904", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in supplierInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := normalizeSupplier(&in); err != nil {
		return err
	}
	args := []any{id, in.Name, in.TaxCode, in.ContactName, in.Phone, in.Email, in.Address, in.PaymentTerms, in.Note}
	where := "id=$1"
	if p.Scope("1904") != "ALL" {
		args = append(args, p.UserID)
		where += " AND created_by=$" + strconv.Itoa(len(args))
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE erp_supplier SET name=$2,tax_code=NULLIF($3,''),
		contact_name=NULLIF($4,''),phone=NULLIF($5,''),email=NULLIF($6,''),address=NULLIF($7,''),
		payment_terms=NULLIF($8,''),note=NULLIF($9,''),updated_at=now() WHERE `+where, args...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.NotFound("Không tìm thấy nhà cung cấp")
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1904", "UPDATE", "erp_supplier", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) setSupplierActive(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1904", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Active *bool `json:"active"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.Active == nil {
		return platform.BadRequest("Cần chỉ định trạng thái hoạt động của nhà cung cấp")
	}
	args := []any{id, *in.Active}
	where := "id=$1"
	if p.Scope("1904") != "ALL" {
		args = append(args, p.UserID)
		where += " AND created_by=$" + strconv.Itoa(len(args))
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE erp_supplier SET is_active=$2,updated_at=now() WHERE `+where, args...)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.NotFound("Không tìm thấy nhà cung cấp")
	}
	action := "ARCHIVE"
	if *in.Active {
		action = "ACTIVATE"
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1904", action, "erp_supplier", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true, "is_active": *in.Active})
	return nil
}
