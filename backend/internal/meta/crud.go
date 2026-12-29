package meta

import (
	"context"
	"encoding/json"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Row là dữ liệu một bản ghi khi ghi (field_name -> giá trị đã chuẩn hóa chuỗi, nil = NULL).
type Row map[string]*string

func (r Row) String(k string) string { return str(r[k]) }
func (r Row) Set(k, v string)        { r[k] = &v }

// Hook mở rộng nghiệp vụ cho một SEARCH.
type Hook struct {
	// BeforeSave được gọi sau khi kiểm tra cơ bản, trước khi ghi. input là dữ liệu gốc client gửi (gồm trường ảo).
	BeforeSave func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, row Row, input map[string]any, isNew bool) error
	// AfterSave được gọi sau khi ghi (cùng transaction).
	AfterSave func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string, input map[string]any, isNew bool) error
	// BeforeDelete được gọi trước khi xóa.
	BeforeDelete func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string) error
}

var (
	hooks = map[string]Hook{}
)

func RegisterHook(code string, h Hook) { hooks[code] = h }

func canSensitive(p *rbac.Principal) bool { return p.Can("1205", rbac.View) }

// ListResult kết quả lưới.
type ListResult struct {
	Rows  []map[string]any `json:"rows"`
	Total int64            `json:"total"`
	Page  int              `json:"page"`
	Size  int              `json:"size"`
}

func (e *Engine) buildWhere(ctx context.Context, p *rbac.Principal, s *Search, q url.Values, args *[]any) ([]string, error) {
	where := []string{}
	sens := canSensitive(p)
	for _, f := range s.Fields {
		if !f.FilterShow || (f.IsSensitive && !sens) {
			continue
		}
		v := strings.TrimSpace(q.Get("f." + f.FieldName))
		if v == "" {
			continue
		}
		col := ident("q", f.FieldName)
		switch f.FilterOp {
		case "LIKE":
			*args = append(*args, "%"+v+"%")
			where = append(where, fmt.Sprintf("f_unaccent(%s::text) LIKE f_unaccent($%d)", col, len(*args)))
		case "IN":
			parts := []string{}
			for _, x := range strings.Split(v, ",") {
				if x = strings.TrimSpace(x); x != "" {
					parts = append(parts, x)
				}
			}
			*args = append(*args, parts)
			where = append(where, fmt.Sprintf("%s::text = ANY($%d)", col, len(*args)))
		case "RANGE":
			a, b, _ := strings.Cut(v, "..")
			cast := "::numeric"
			switch f.DataType {
			case "DATE", "DATETIME":
				cast = "::date"
			}
			if a = strings.TrimSpace(a); a != "" {
				*args = append(*args, a)
				where = append(where, fmt.Sprintf("%s >= $%d%s", col, len(*args), cast))
			}
			if b = strings.TrimSpace(b); b != "" {
				*args = append(*args, b)
				if f.DataType == "DATETIME" {
					where = append(where, fmt.Sprintf("%s < $%d::date + 1", col, len(*args)))
				} else {
					where = append(where, fmt.Sprintf("%s <= $%d%s", col, len(*args), cast))
				}
			}
		default:
			*args = append(*args, v)
			where = append(where, fmt.Sprintf("%s::text = $%d", col, len(*args)))
		}
	}
	// Ô tìm nhanh: tìm trên các trường lọc LIKE hoặc cột tiêu đề mobile
	if kw := strings.TrimSpace(q.Get("q")); kw != "" {
		n := len(*args) + 1
		ors := []string{}
		for _, f := range s.Fields {
			if (f.FilterOp == "LIKE" && f.FilterShow || f.FieldName == str(s.MTitleField)) && (!f.IsSensitive || sens) {
				ors = append(ors, fmt.Sprintf("f_unaccent(%s::text) LIKE f_unaccent($%d)", ident("q", f.FieldName), n))
			}
		}
		if len(ors) == 0 { // không khai báo trường tìm: tìm trên mọi cột chữ hiện ở lưới
			for _, f := range s.Fields {
				if f.DataType == "TEXT" && f.ListShow && (!f.IsSensitive || sens) {
					ors = append(ors, fmt.Sprintf("f_unaccent(%s::text) LIKE f_unaccent($%d)", ident("q", f.FieldName), n))
				}
			}
		}
		if len(ors) > 0 {
			*args = append(*args, "%"+kw+"%")
			where = append(where, "("+strings.Join(ors, " OR ")+")")
		}
	}
	// Phạm vi dữ liệu
	empCol, deptCol := "", ""
	if s.ScopeEmpField != nil && *s.ScopeEmpField != "" {
		empCol = ident("q", *s.ScopeEmpField)
	}
	if s.ScopeDeptField != nil && *s.ScopeDeptField != "" {
		deptCol = ident("q", *s.ScopeDeptField)
	}
	if empCol != "" || deptCol != "" {
		where = append(where, p.ScopeSQL(ctx, e.DB, s.FeatureCode, empCol, deptCol, args))
	}
	return where, nil
}

func (e *Engine) orderBy(p *rbac.Principal, s *Search, sortParam string) string {
	if sortParam != "" {
		desc := strings.HasPrefix(sortParam, "-")
		name := strings.TrimPrefix(sortParam, "-")
		if f := s.Field(name); f != nil && f.ListSortable && (!f.IsSensitive || canSensitive(p)) {
			o := ident("q", name)
			if desc {
				o += " DESC NULLS LAST"
			}
			return o + ", " + ident("q", s.PKField)
		}
	}
	if d := str(s.DefaultOrder); d != "" && reOrder.MatchString(d) {
		return d
	}
	return ident("q", s.PKField) + " DESC"
}

func stripSensitive(p *rbac.Principal, s *Search, rows []map[string]any) {
	if canSensitive(p) {
		return
	}
	for _, f := range s.Fields {
		if f.IsSensitive {
			for _, r := range rows {
				delete(r, f.FieldName)
			}
		}
	}
}

// List đọc dữ liệu lưới.
func (e *Engine) List(ctx context.Context, p *rbac.Principal, s *Search, q url.Values, maxSize int) (*ListResult, error) {
	if err := p.Require(s.FeatureCode, rbac.View); err != nil {
		return nil, err
	}
	args := []any{}
	where, err := e.buildWhere(ctx, p, s, q, &args)
	if err != nil {
		return nil, err
	}
	page, _ := strconv.Atoi(q.Get("page"))
	if page < 1 {
		page = 1
	}
	size, _ := strconv.Atoi(q.Get("size"))
	if size <= 0 {
		size = s.PageSize
	}
	if size > maxSize {
		size = maxSize
	}
	sql := "SELECT q.*, count(*) OVER() AS __total FROM (" + s.SQLText + ") q"
	if len(where) > 0 {
		sql += " WHERE " + strings.Join(where, " AND ")
	}
	sql += " ORDER BY " + e.orderBy(p, s, q.Get("sort"))
	sql += fmt.Sprintf(" LIMIT %d OFFSET %d", size, (page-1)*size)
	rows, _, err := e.QueryRO(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	res := &ListResult{Rows: rows, Page: page, Size: size}
	if res.Rows == nil {
		res.Rows = []map[string]any{}
	}
	for _, r := range res.Rows {
		if t, ok := r["__total"].(int64); ok {
			res.Total = t
		}
		delete(r, "__total")
	}
	stripSensitive(p, s, res.Rows)
	return res, nil
}

// Get đọc 1 bản ghi theo khóa (có áp phạm vi).
func (e *Engine) Get(ctx context.Context, p *rbac.Principal, s *Search, id string) (map[string]any, error) {
	if err := p.Require(s.FeatureCode, rbac.View); err != nil {
		return nil, err
	}
	args := []any{id}
	where, err := e.buildWhere(ctx, p, s, url.Values{}, &args)
	if err != nil {
		return nil, err
	}
	where = append([]string{ident("q", s.PKField) + "::text = $1"}, where...)
	rows, _, err := e.QueryRO(ctx, "SELECT q.* FROM ("+s.SQLText+") q WHERE "+strings.Join(where, " AND ")+" LIMIT 1", args...)
	if err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, platform.NotFound("Không tìm thấy bản ghi hoặc ngoài phạm vi dữ liệu của bạn")
	}
	stripSensitive(p, s, rows)
	return rows[0], nil
}

func resolveDefault(ctx context.Context, p *rbac.Principal, d string) *string {
	switch d {
	case "@TODAY":
		v := platform.Today().Format("2006-01-02")
		return &v
	case "@ME":
		if p.EmployeeID == nil {
			return nil
		}
		v := strconv.FormatInt(*p.EmployeeID, 10)
		return &v
	case "@MY_DEPT":
		if p.DeptID == nil {
			return nil
		}
		v := strconv.FormatInt(*p.DeptID, 10)
		return &v
	case "@USER":
		v := strconv.FormatInt(p.UserID, 10)
		return &v
	}
	return &d
}

// Save thêm (id == "") hoặc sửa bản ghi. Trả về khóa bản ghi.
func (e *Engine) Save(ctx context.Context, p *rbac.Principal, s *Search, id string, input map[string]any, ip string) (string, error) {
	var newID string
	var old map[string]any
	if id != "" {
		var err error
		if old, err = e.Get(ctx, p, s, id); err != nil {
			return "", err
		}
	}
	err := platform.InTx(ctx, e.DB, func(tx pgx.Tx) error {
		var err error
		newID, err = e.saveTx(ctx, tx, p, s, id, input)
		return err
	})
	if err != nil {
		return "", err
	}
	action := "INSERT"
	if id != "" {
		action = "UPDATE"
	}
	logged := map[string]any{}
	for k, v := range input {
		if f := s.Field(k); f != nil && f.CtrlType != "PASSWORD" {
			logged[k] = v
		}
	}
	platform.Audit(ctx, e.DB, p.UserID, s.FeatureCode, action, str(s.BaseTable), newID, old, logged, ip)
	return newID, nil
}

func (e *Engine) saveTx(ctx context.Context, tx pgx.Tx, p *rbac.Principal, s *Search, id string, input map[string]any) (string, error) {
	isNew := id == ""
	if s.BaseTable == nil || *s.BaseTable == "" {
		return "", platform.BadRequest("Màn %s chỉ xem, không ghi được", s.Code)
	}
	if isNew {
		if !s.AllowAdd {
			return "", platform.BadRequest("Màn %s không cho phép thêm", s.Code)
		}
		if err := p.Require(s.FeatureCode, rbac.Add); err != nil {
			return "", err
		}
	} else {
		if !s.AllowEdit {
			return "", platform.BadRequest("Màn %s không cho phép sửa", s.Code)
		}
		if err := p.Require(s.FeatureCode, rbac.Edit); err != nil {
			return "", err
		}
	}
	tcols, err := e.TableColumns(ctx, *s.BaseTable)
	if err != nil {
		return "", err
	}
	sens := canSensitive(p)
	row := Row{}
	writable := map[string]*Field{}
	for i := range s.Fields {
		f := &s.Fields[i]
		if !f.FormShow || f.DBColumn == nil || *f.DBColumn == "" || (f.IsSensitive && !sens) {
			continue
		}
		if f.FormReadonly || (!isNew && f.FieldName == s.PKField) {
			continue
		}
		raw, present := input[f.FieldName]
		val := toText(raw)
		if prefix, width, auto := f.autoCode(); auto && val == nil {
			if !isNew {
				continue // xóa trắng ô mã khi sửa: giữ mã cũ
			}
			code, err := NextAutoCode(ctx, tx, *s.BaseTable, *f.DBColumn, prefix, width)
			if err != nil {
				return "", err
			}
			val = &code
		}
		if isNew && val == nil && f.DefaultValue != nil && *f.DefaultValue != "" {
			val = resolveDefault(ctx, p, *f.DefaultValue)
			present = true
		}
		if !isNew && !present {
			continue // sửa từng phần: trường không gửi thì giữ nguyên
		}
		if f.FormRequired && val == nil {
			return "", platform.BadRequest("Thiếu %s", f.Label)
		}
		if val != nil && f.ValidateRegex != nil && *f.ValidateRegex != "" {
			re, err := regexp.Compile(*f.ValidateRegex)
			if err == nil && !re.MatchString(*val) {
				return "", platform.BadRequest("%s không đúng định dạng", f.Label)
			}
		}
		if f.CtrlType == "FILE" && val != nil {
			// Chỉ gắn tệp mình tải lên; sửa bản ghi mà giữ nguyên tệp cũ thì được
			var ok bool
			if err := tx.QueryRow(ctx, fmt.Sprintf(`SELECT EXISTS (SELECT 1 FROM sys_file WHERE id::text = $1 AND uploaded_by = $2)
				OR EXISTS (SELECT 1 FROM %s WHERE %s::text = $3 AND %s::text = $1)`, ident(*s.BaseTable), ident(s.PKField), ident(*f.DBColumn)), *val, p.UserID, id).Scan(&ok); err != nil {
				return "", err
			}
			if !ok {
				return "", platform.BadRequest("%s: tệp không hợp lệ", f.Label)
			}
		}
		if f.CtrlType == "CHECKBOX" && val == nil {
			v := "false"
			val = &v
		}
		row[f.FieldName] = val
		writable[f.FieldName] = f
	}
	// Bắt buộc với bản ghi mới kể cả khi không có trong input
	if isNew {
		for _, f := range s.Fields {
			if f.FormShow && f.FormRequired && f.DBColumn != nil && *f.DBColumn != "" && !f.FormReadonly && (!f.IsSensitive || sens) {
				if _, ok := row[f.FieldName]; !ok {
					return "", platform.BadRequest("Thiếu %s", f.Label)
				}
			}
		}
	}
	h := hooks[s.Code]
	if h.BeforeSave != nil {
		if err := h.BeforeSave(ctx, tx, p, row, input, isNew); err != nil {
			return "", err
		}
	}
	cols := []string{}
	vals := []string{}
	args := []any{}
	add := func(col string, v any, castType string) {
		args = append(args, v)
		cols = append(cols, ident(col))
		if castType != "" {
			vals = append(vals, fmt.Sprintf("$%d::text::%s", len(args), castType))
		} else {
			vals = append(vals, fmt.Sprintf("$%d", len(args)))
		}
	}
	names := make([]string, 0, len(row))
	for k := range row {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, k := range names {
		col := k
		if f := writable[k]; f != nil {
			col = *f.DBColumn
		} else if f := s.Field(k); f != nil && f.DBColumn != nil && *f.DBColumn != "" {
			col = *f.DBColumn // hook đặt thêm giá trị cho trường khai báo
		}
		typ, ok := tcols[col]
		if !ok {
			if writable[k] == nil && s.Field(k) == nil {
				// hook đặt trực tiếp tên cột
				if typ, ok = tcols[k]; !ok {
					return "", platform.BadRequest("Cột %s không có trong bảng %s", k, *s.BaseTable)
				}
			} else {
				return "", platform.BadRequest("Cột %s không có trong bảng %s", col, *s.BaseTable)
			}
		}
		var v any
		if row[k] != nil {
			v = *row[k]
		}
		add(col, v, typ)
	}
	pk := ident(s.PKField)
	var outID string
	if isNew {
		if _, ok := tcols["created_by"]; ok {
			add("created_by", p.UserID, "")
		}
		if len(cols) == 0 {
			return "", platform.BadRequest("Không có dữ liệu để ghi")
		}
		sql := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s) RETURNING %s::text", ident(*s.BaseTable), strings.Join(cols, ", "), strings.Join(vals, ", "), pk)
		if err := tx.QueryRow(ctx, sql, args...).Scan(&outID); err != nil {
			return "", err
		}
	} else {
		if _, ok := tcols["updated_at"]; ok {
			cols = append(cols, ident("updated_at"))
			vals = append(vals, "now()")
		}
		if _, ok := tcols["updated_by"]; ok {
			add("updated_by", p.UserID, "")
		}
		sets := make([]string, len(cols))
		for i := range cols {
			sets[i] = cols[i] + " = " + vals[i]
		}
		args = append(args, id)
		sql := fmt.Sprintf("UPDATE %s SET %s WHERE %s::text = $%d RETURNING %s::text", ident(*s.BaseTable), strings.Join(sets, ", "), pk, len(args), pk)
		if len(sets) == 0 {
			outID = id
		} else if err := tx.QueryRow(ctx, sql, args...).Scan(&outID); err != nil {
			return "", err
		}
	}
	if h.AfterSave != nil {
		if err := h.AfterSave(ctx, tx, p, outID, input, isNew); err != nil {
			return "", err
		}
	}
	return outID, nil
}

// Delete xóa (mềm nếu bảng có deleted_at và khai báo soft_delete).
func (e *Engine) Delete(ctx context.Context, p *rbac.Principal, s *Search, id, ip string) error {
	if s.BaseTable == nil || !s.AllowDelete {
		return platform.BadRequest("Màn %s không cho phép xóa", s.Code)
	}
	if err := p.Require(s.FeatureCode, rbac.Delete); err != nil {
		return err
	}
	old, err := e.Get(ctx, p, s, id)
	if err != nil {
		return err
	}
	tcols, err := e.TableColumns(ctx, *s.BaseTable)
	if err != nil {
		return err
	}
	err = platform.InTx(ctx, e.DB, func(tx pgx.Tx) error {
		if h := hooks[s.Code]; h.BeforeDelete != nil {
			if err := h.BeforeDelete(ctx, tx, p, id); err != nil {
				return err
			}
		}
		_, hasDel := tcols["deleted_at"]
		if s.SoftDelete && hasDel {
			set := "deleted_at = now()"
			args := []any{id}
			if _, ok := tcols["deleted_by"]; ok {
				args = append(args, p.UserID)
				set += ", deleted_by = $2"
			}
			_, err := tx.Exec(ctx, fmt.Sprintf("UPDATE %s SET %s WHERE %s::text = $1", ident(*s.BaseTable), set, ident(s.PKField)), args...)
			return err
		}
		_, err := tx.Exec(ctx, fmt.Sprintf("DELETE FROM %s WHERE %s::text = $1", ident(*s.BaseTable), ident(s.PKField)), id)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, e.DB, p.UserID, s.FeatureCode, "DELETE", *s.BaseTable, id, old, nil, ip)
	return nil
}

// Option là một lựa chọn cho LOOKUP.
type Option struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

// Lookup lấy danh sách lựa chọn cho trường LOOKUP / MLOOKUP của màn s.
func (e *Engine) Lookup(ctx context.Context, p *rbac.Principal, s *Search, fieldName, kw string) ([]Option, error) {
	if err := p.Require(s.FeatureCode, rbac.View); err != nil {
		return nil, err
	}
	f := s.Field(fieldName)
	if f == nil || f.LookupSearch == nil || f.LookupValue == nil || f.LookupText == nil {
		return nil, platform.BadRequest("Trường %s không phải LOOKUP", fieldName)
	}
	return e.Options(ctx, *f.LookupSearch, *f.LookupValue, *f.LookupText, kw)
}

// Options chạy SEARCH nguồn để lấy giá trị / nhãn (không áp phạm vi, chỉ dùng cho danh mục).
func (e *Engine) Options(ctx context.Context, srcCode, valueCol, textCol, kw string) ([]Option, error) {
	src, err := e.Load(ctx, srcCode)
	if err != nil {
		return nil, err
	}
	if src.Field(valueCol) != nil && src.Field(valueCol).IsSensitive || src.Field(textCol) != nil && src.Field(textCol).IsSensitive {
		return nil, platform.BadRequest("Không dùng trường nhạy cảm làm lookup")
	}
	args := []any{}
	sql := fmt.Sprintf("SELECT DISTINCT %s::text AS value, %s::text AS label FROM (%s) q", ident("q", valueCol), ident("q", textCol), src.SQLText)
	if kw = strings.TrimSpace(kw); kw != "" {
		args = append(args, "%"+kw+"%")
		sql += fmt.Sprintf(" WHERE f_unaccent(%s::text) LIKE f_unaccent($1)", ident("q", textCol))
	}
	sql += " ORDER BY label LIMIT 2000"
	rows, _, err := e.QueryRO(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	out := make([]Option, 0, len(rows))
	for _, r := range rows {
		v, _ := r["value"].(string)
		l, _ := r["label"].(string)
		out = append(out, Option{Value: v, Label: l})
	}
	return out, nil
}

// SelectOptions đọc options_json của trường SELECT.
func (f *Field) SelectOptions() []Option {
	var raw []struct{ V, T string }
	if len(f.OptionsJSON) == 0 || json.Unmarshal(f.OptionsJSON, &raw) != nil {
		return nil
	}
	out := make([]Option, len(raw))
	for i, o := range raw {
		out[i] = Option{Value: o.V, Label: o.T}
	}
	return out
}

// SuggestLimit: số gợi ý tối đa trả về.
const SuggestLimit = 12

// Suggest trả các giá trị đã nhập của một trường chữ, dùng nhiều nhất trước, trong phạm vi dữ liệu người dùng được xem.
func (e *Engine) Suggest(ctx context.Context, p *rbac.Principal, s *Search, fieldName, kw string) ([]string, error) {
	if err := p.Require(s.FeatureCode, rbac.View); err != nil {
		return nil, err
	}
	f := s.Field(fieldName)
	if f == nil || !s.SuggestOn(f) || (f.IsSensitive && !canSensitive(p)) {
		return []string{}, nil
	}
	args := []any{}
	where, err := e.buildWhere(ctx, p, s, url.Values{}, &args)
	if err != nil {
		return nil, err
	}
	col := ident("q", f.FieldName)
	where = append(where, fmt.Sprintf("NULLIF(btrim(%s::text), '') IS NOT NULL", col))
	if kw = strings.TrimSpace(kw); kw != "" {
		args = append(args, "%"+kw+"%")
		where = append(where, fmt.Sprintf("f_unaccent(%s::text) LIKE f_unaccent($%d)", col, len(args)))
	}
	sql := fmt.Sprintf("SELECT btrim(%s::text) AS v, count(*) AS n FROM (%s) q WHERE %s GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT %d",
		col, s.SQLText, strings.Join(where, " AND "), SuggestLimit)
	rows, _, err := e.QueryRO(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(rows))
	for _, r := range rows {
		if v, ok := r["v"].(string); ok {
			out = append(out, v)
		}
	}
	return out, nil
}
