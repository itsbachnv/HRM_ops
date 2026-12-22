// Package suggest: gợi ý nội dung đã nhập cho các ô chữ tự do ở màn tự viết
// và màn Meta CRUD (GET /suggest/meta/{code}/{field}, lịch sử lấy qua meta.Engine theo phạm vi dữ liệu).
//
// Nguồn gợi ý = mẫu nội dung (sys_text_template, sửa ở màn 1007) + lịch sử dữ liệu thật (dùng nhiều nhất trước).
// Mỗi khóa khai báo quyền cần có và có bị giới hạn "chỉ của tôi" hay không,
// để không lộ nội dung người khác nhập (vd lý do xin chấm công bù).
package suggest

import (
	"context"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Source mô tả một ô có gợi ý.
type Source struct {
	Feature string // mã tính năng cần quyền
	Op      byte   // thao tác cần có
	Table   string
	Column  string
	// Own: cột người tạo; khác rỗng → chỉ gợi ý nội dung của chính người dùng, trừ khi phạm vi tính năng là ALL.
	Own string
	// AlwaysOwn: luôn chỉ nội dung của mình (kể cả phạm vi ALL).
	AlwaysOwn bool
	Where     string // điều kiện thêm (vd bỏ bản ghi đã xóa)
	TimeCol   string // cột thời gian để ưu tiên gần đây
}

// Registry: khóa → nguồn. Tên bảng/cột là hằng số trong code, không nhận từ client.
var Registry = map[string]Source{
	"task.title":       {Feature: "1302", Op: rbac.Add, Table: "wk_task", Column: "title", Own: "created_by", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"task.description": {Feature: "1302", Op: rbac.Add, Table: "wk_task", Column: "description", Own: "created_by", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"task.check":       {Feature: "1303", Op: rbac.View, Table: "wk_task_check", Column: "content", Own: "created_by", TimeCol: "created_at"},
	"task.comment":     {Feature: "1303", Op: rbac.View, Table: "wk_task_comment", Column: "content", Own: "user_id", AlwaysOwn: true, TimeCol: "created_at"},
	"adj.reason":       {Feature: "1102", Op: rbac.Add, Table: "att_adjust_request", Column: "reason", Own: "created_by", AlwaysOwn: true, TimeCol: "created_at"},
	"adj.reject":       {Feature: "1103", Op: rbac.View, Table: "att_adjust_request", Column: "reject_reason", Own: "approver_id", TimeCol: "decided_at"},
	"att.note":         {Feature: "1101", Op: rbac.Edit, Table: "att_record", Column: "note", Own: "COALESCE(updated_by, created_by)", TimeCol: "created_at"},
	"trip.note":        {Feature: "1401", Op: rbac.Add, Table: "ld_trip", Column: "note", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"trip.driver":      {Feature: "1401", Op: rbac.Add, Table: "ld_trip", Column: "driver_name", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"trip.plate":       {Feature: "1401", Op: rbac.Add, Table: "ld_trip", Column: "vehicle_plate", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"trip.override":    {Feature: "1401", Op: rbac.Edit, Table: "ld_trip", Column: "price_override_reason", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"pay.note":         {Feature: "1404", Op: rbac.Add, Table: "ld_payment", Column: "note", Own: "paid_by", TimeCol: "paid_at"},
	"vt.customer":      {Feature: "1502", Op: rbac.View, Table: "vt_ticket", Column: "customer", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"vt.goods":         {Feature: "1502", Op: rbac.View, Table: "vt_ticket", Column: "goods_name", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"vt.driver":        {Feature: "1502", Op: rbac.View, Table: "vt_ticket", Column: "driver_name", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"vt.note":          {Feature: "1502", Op: rbac.View, Table: "vt_ticket", Column: "note", Where: "deleted_at IS NULL", TimeCol: "created_at"},
	"payslip.reply":    {Feature: "1603", Op: rbac.Edit, Table: "py_payslip_ack", Column: "reply", Own: "replied_by", TimeCol: "replied_at"},
	"payslip.feedback": {Feature: "1604", Op: rbac.View, Table: "py_payslip_ack", Column: "feedback", Own: "created_by", AlwaysOwn: true, TimeCol: "created_at"},
}

const limit = 12

// Item: một gợi ý. Kind: "T" = mẫu (màn 1007), "H" = đã dùng (lịch sử).
type Item struct {
	Value string `json:"value"`
	Kind  string `json:"kind"`
}

type Service struct {
	DB   *pgxpool.Pool
	Meta *meta.Engine
}

func (s *Service) Routes(r chi.Router) {
	r.Get("/suggest/meta/{code}/{field}", platform.H(s.getMeta))
	r.Post("/suggest/templates", platform.H(s.addTemplate))
	r.Get("/suggest/{key}", platform.H(s.get))
}

func (s *Service) get(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	key := chi.URLParam(r, "key")
	src, ok := Registry[key]
	if !ok {
		return platform.NotFound("Không có gợi ý cho ô này")
	}
	if err := p.Require(src.Feature, src.Op); err != nil {
		return err
	}
	kw := strings.TrimSpace(r.URL.Query().Get("q"))
	hist, err := s.History(r.Context(), p, src, kw)
	if err != nil {
		return err
	}
	tpl, err := s.Templates(r.Context(), key, kw)
	if err != nil {
		return err
	}
	platform.OK(w, Merge(tpl, hist, limit))
	return nil
}

// Màn Meta CRUD: lịch sử theo SEARCH (đúng phạm vi dữ liệu) + mẫu khóa meta:<SEARCH>.<trường>.
func (s *Service) getMeta(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	code, field := chi.URLParam(r, "code"), chi.URLParam(r, "field")
	sr, err := s.Meta.Load(r.Context(), code)
	if err != nil {
		return err
	}
	kw := strings.TrimSpace(r.URL.Query().Get("q"))
	hist, err := s.Meta.Suggest(r.Context(), p, sr, field, kw)
	if err != nil {
		return err
	}
	f := sr.Field(field)
	if f == nil || !sr.SuggestOn(f) {
		platform.OK(w, []Item{})
		return nil
	}
	tpl, err := s.Templates(r.Context(), MetaKey(code, field), kw)
	if err != nil {
		return err
	}
	platform.OK(w, Merge(tpl, hist, limit))
	return nil
}

// MetaKey: khóa mẫu của một trường Meta CRUD.
func MetaKey(code, field string) string { return "meta:" + code + "." + field }

// Lưu nhanh nội dung đang gõ thành mẫu (cần quyền thêm ở 1007).
func (s *Service) addTemplate(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1007", rbac.Add); err != nil {
		return err
	}
	var in struct {
		Key     string `json:"key"`
		Content string `json:"content"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Content = strings.TrimSpace(in.Content)
	if in.Content == "" || len([]rune(in.Content)) > 1000 {
		return platform.BadRequest("Nội dung mẫu trống hoặc quá dài (tối đa 1000 ký tự)")
	}
	if err := s.validKey(r, in.Key); err != nil {
		return err
	}
	var id int64
	err := s.DB.QueryRow(r.Context(), `WITH ex AS (SELECT id FROM sys_text_template WHERE suggest_key = $1 AND lower(content) = lower($2) AND deleted_at IS NULL)
		INSERT INTO sys_text_template (suggest_key, content, seq, created_by)
		SELECT $1, $2, COALESCE((SELECT max(seq) FROM sys_text_template WHERE suggest_key = $1 AND deleted_at IS NULL), 0) + 10, $3
		WHERE NOT EXISTS (SELECT 1 FROM ex) RETURNING id`, in.Key, in.Content, p.UserID).Scan(&id)
	if err == pgx.ErrNoRows {
		return platform.Conflict("Mẫu này đã có")
	}
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1007", "CREATE", "sys_text_template", strconv.FormatInt(id, 10), nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id})
	return nil
}

func (s *Service) validKey(r *http.Request, key string) error {
	if _, ok := Registry[key]; ok {
		return nil
	}
	if rest, ok := strings.CutPrefix(key, "meta:"); ok {
		code, field, _ := strings.Cut(rest, ".")
		if sr, err := s.Meta.Load(r.Context(), code); err == nil {
			if f := sr.Field(field); f != nil && sr.SuggestOn(f) {
				return nil
			}
		}
	}
	return platform.BadRequest("Ô nhập %q không hỗ trợ gợi ý", key)
}

// Templates: mẫu đang dùng của một ô, lọc không dấu theo từ khóa.
func (s *Service) Templates(ctx context.Context, key, kw string) ([]string, error) {
	rows, err := s.DB.Query(ctx, `SELECT content FROM sys_text_template
		WHERE suggest_key = $1 AND is_active AND deleted_at IS NULL AND ($2 = '' OR f_unaccent(content) LIKE f_unaccent('%' || $2 || '%'))
		ORDER BY seq, id LIMIT 50`, key, kw)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// History: nội dung đã nhập (dùng nhiều nhất, rồi gần đây nhất).
func (s *Service) History(ctx context.Context, p *rbac.Principal, src Source, kw string) ([]string, error) {
	args := []any{}
	where := []string{"NULLIF(btrim(" + src.Column + "), '') IS NOT NULL"}
	if src.Where != "" {
		where = append(where, src.Where)
	}
	if src.Own != "" && (src.AlwaysOwn || p.Scope(src.Feature) != "ALL") {
		args = append(args, p.UserID)
		where = append(where, src.Own+" = $1")
	}
	if kw != "" {
		args = append(args, "%"+kw+"%")
		where = append(where, "f_unaccent("+src.Column+") LIKE f_unaccent($"+strconv.Itoa(len(args))+")")
	}
	order := "count(*) DESC, 1"
	if src.TimeCol != "" {
		order = "count(*) DESC, max(" + src.TimeCol + ") DESC NULLS LAST, 1"
	}
	rows, err := s.DB.Query(ctx, "SELECT btrim("+src.Column+")::text FROM "+src.Table+" WHERE "+strings.Join(where, " AND ")+
		" GROUP BY 1 ORDER BY "+order+" LIMIT "+strconv.Itoa(limit), args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// Merge: mẫu trước (theo thứ tự khai báo), rồi lịch sử; bỏ trùng không phân biệt hoa thường.
// Lịch sử luôn được giữ ít nhất một nửa chỗ nếu có.
func Merge(templates, history []string, max int) []Item {
	out := []Item{}
	seen := map[string]bool{}
	add := func(v, k string) {
		if key := strings.ToLower(strings.TrimSpace(v)); key != "" && !seen[key] {
			seen[key] = true
			out = append(out, Item{Value: v, Kind: k})
		}
	}
	tmax := max
	if len(history) > 0 {
		tmax = max - min(len(history), max/2)
	}
	for _, t := range templates {
		if len(out) >= tmax {
			break
		}
		add(t, "T")
	}
	for _, h := range history {
		if len(out) >= max {
			break
		}
		add(h, "H")
	}
	return out
}
