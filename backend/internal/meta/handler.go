package meta

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/xuri/excelize/v2"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func (e *Engine) Routes(r chi.Router) {
	r.Get("/meta/feature/{feature}", platform.H(e.hFeatureSearches))
	r.Get("/meta/{code}", platform.H(e.hMeta))
	r.Get("/meta/{code}/lookup/{field}", platform.H(e.hLookup))
	r.Get("/crud/{code}", platform.H(e.hList))
	r.Get("/crud/{code}/export", platform.H(e.hExport))
	r.Get("/crud/{code}/template", platform.H(e.hTemplate))
	r.Post("/crud/{code}/import", platform.H(e.hImport))
	r.Get("/crud/{code}/{id}", platform.H(e.hGet))
	r.Post("/crud/{code}", platform.H(e.hCreate))
	r.Put("/crud/{code}/{id}", platform.H(e.hUpdate))
	r.Delete("/crud/{code}/{id}", platform.H(e.hDelete))

	r.Get("/admin/search", platform.H(e.hAdminList))
	r.Get("/admin/search/{code}", platform.H(e.hAdminGet))
	r.Put("/admin/search/{code}", platform.H(e.hAdminSave))
	r.Delete("/admin/search/{code}", platform.H(e.hAdminDelete))
	r.Post("/admin/search/{code}/columns", platform.H(e.hAdminColumns))
}

func (e *Engine) load(r *http.Request) (*Search, *rbac.Principal, error) {
	s, err := e.Load(r.Context(), chi.URLParam(r, "code"))
	if err != nil {
		return nil, nil, err
	}
	return s, rbac.From(r.Context()), nil
}

// publicMeta là khai báo trả cho client: bỏ SQL (trừ người có quyền 1004) và trường nhạy cảm khi không có 1205.
func publicMeta(p *rbac.Principal, s *Search) map[string]any {
	fields := []Field{}
	for _, f := range s.Fields {
		if f.IsSensitive && !canSensitive(p) {
			continue
		}
		v := s.SuggestOn(&f) // client chỉ cần biết có gợi ý hay không
		f.Suggest = &v
		fields = append(fields, f)
	}
	pm := p.Perms[s.FeatureCode]
	out := map[string]any{
		"code": s.Code, "feature_code": s.FeatureCode, "title": s.Title, "pk_field": s.PKField,
		"page_size": s.PageSize, "base_table": s.BaseTable,
		"m_title_field": s.MTitleField, "m_sub_fields": s.MSubFields, "m_right_field": s.MRightField,
		"allow_add":    s.AllowAdd && s.BaseTable != nil && pm.A,
		"allow_edit":   s.AllowEdit && s.BaseTable != nil && pm.E,
		"allow_delete": s.AllowDelete && s.BaseTable != nil && pm.D,
		"allow_export": pm.X,
		"allow_import": s.AllowAdd && s.BaseTable != nil && pm.A,
		"fields":       fields,
		"perm":         map[string]any{"ops": pm.Ops(), "scope": pm.Scope},
	}
	return out
}

func (e *Engine) hFeatureSearches(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	fc := chi.URLParam(r, "feature")
	if err := p.Require(fc, rbac.View); err != nil {
		return err
	}
	rows, err := e.DB.Query(r.Context(), `SELECT code, title FROM sys_search WHERE feature_code = $1 AND code <> 'ROLE' AND code <> 'MODULE' ORDER BY seq, code`, fc)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]string{}
	for rows.Next() {
		var c, t string
		if err := rows.Scan(&c, &t); err != nil {
			return err
		}
		out = append(out, map[string]string{"code": c, "title": t})
	}
	platform.OK(w, out)
	return nil
}

func (e *Engine) hMeta(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	if err := p.Require(s.FeatureCode, rbac.View); err != nil {
		return err
	}
	platform.OK(w, publicMeta(p, s))
	return nil
}

func (e *Engine) hLookup(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	opts, err := e.Lookup(r.Context(), p, s, chi.URLParam(r, "field"), r.URL.Query().Get("q"))
	if err != nil {
		return err
	}
	platform.OK(w, opts)
	return nil
}

func (e *Engine) hList(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	res, err := e.List(r.Context(), p, s, r.URL.Query(), 500)
	if err != nil {
		return err
	}
	platform.OK(w, res)
	return nil
}

func (e *Engine) hGet(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	row, err := e.Get(r.Context(), p, s, chi.URLParam(r, "id"))
	if err != nil {
		return err
	}
	platform.OK(w, row)
	return nil
}

func (e *Engine) hCreate(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	var in map[string]any
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	ctx, extras := withExtras(r.Context(), false)
	id, err := e.Save(ctx, p, s, "", in, platform.ClientIP(r))
	if err != nil {
		return err
	}
	platform.JSON(w, 201, extras.merge(map[string]any{"id": id}))
	return nil
}

func (e *Engine) hUpdate(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	var in map[string]any
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	id, err := e.Save(r.Context(), p, s, chi.URLParam(r, "id"), in, platform.ClientIP(r))
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"id": id})
	return nil
}

func (e *Engine) hDelete(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	if err := e.Delete(r.Context(), p, s, chi.URLParam(r, "id"), platform.ClientIP(r)); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// ===== Excel =====

func cellText(f *Field, v any) any {
	if v == nil {
		return ""
	}
	if f.CtrlType == "SELECT" {
		s := fmt.Sprint(v)
		for _, o := range f.SelectOptions() {
			if o.Value == s {
				return o.Label
			}
		}
	}
	if b, ok := v.(bool); ok {
		if b {
			return "Có"
		}
		return "Không"
	}
	if f.DataType == "DATETIME" {
		if s, ok := v.(string); ok {
			if t, err := time.Parse(time.RFC3339, s); err == nil {
				return t.In(platform.VN).Format("02/01/2006 15:04")
			}
		}
	}
	if f.DataType == "DATE" {
		if s, ok := v.(string); ok {
			if t, err := time.Parse("2006-01-02", s); err == nil {
				return t.Format("02/01/2006")
			}
		}
	}
	return v
}

// WriteXLSX ghi bảng ra response dạng Excel.
func WriteXLSX(w http.ResponseWriter, filename, sheet string, header []string, rows [][]any, widths []float64) error {
	x := excelize.NewFile()
	defer x.Close()
	x.SetSheetName("Sheet1", sheet)
	st, _ := x.NewStyle(&excelize.Style{Font: &excelize.Font{Bold: true}, Fill: excelize.Fill{Type: "pattern", Color: []string{"#B8F5D0"}, Pattern: 1}})
	for i, h := range header {
		c, _ := excelize.CoordinatesToCellName(i+1, 1)
		x.SetCellValue(sheet, c, h)
		x.SetCellStyle(sheet, c, c, st)
		col, _ := excelize.ColumnNumberToName(i + 1)
		wd := 18.0
		if i < len(widths) && widths[i] > 0 {
			wd = widths[i]
		}
		x.SetColWidth(sheet, col, col, wd)
	}
	for ri, row := range rows {
		for ci, v := range row {
			c, _ := excelize.CoordinatesToCellName(ci+1, ri+2)
			x.SetCellValue(sheet, c, v)
		}
	}
	x.SetPanes(sheet, &excelize.Panes{Freeze: true, YSplit: 1, TopLeftCell: "A2", ActivePane: "bottomLeft"})
	w.Header().Set("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, asciiName(filename), url.PathEscape(filename)))
	return x.Write(w)
}

func asciiName(s string) string {
	b := []rune{}
	for _, r := range s {
		if r < 128 && r != '"' {
			b = append(b, r)
		} else {
			b = append(b, '_')
		}
	}
	return string(b)
}

func (e *Engine) hExport(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	if err := p.Require(s.FeatureCode, rbac.Export); err != nil {
		return err
	}
	q := r.URL.Query()
	q.Set("page", "1")
	q.Set("size", "20000")
	res, err := e.List(r.Context(), p, s, q, 20000)
	if err != nil {
		return err
	}
	var fields []*Field
	header := []string{}
	for i := range s.Fields {
		f := &s.Fields[i]
		if f.ListShow && (!f.IsSensitive || canSensitive(p)) && f.CtrlType != "PASSWORD" {
			fields = append(fields, f)
			header = append(header, f.Label)
		}
	}
	rows := make([][]any, 0, len(res.Rows))
	for _, row := range res.Rows {
		line := make([]any, len(fields))
		for i, f := range fields {
			line[i] = cellText(f, row[f.FieldName])
		}
		rows = append(rows, line)
	}
	platform.Audit(r.Context(), e.DB, p.UserID, s.FeatureCode, "EXPORT", str(s.BaseTable), "", nil, map[string]any{"filter": r.URL.RawQuery, "rows": len(rows)}, platform.ClientIP(r))
	return WriteXLSX(w, fmt.Sprintf("%s-%s-%s.xlsx", s.Code, s.Title, platform.Today().Format("20060102")), "Data", header, rows, nil)
}

func importFields(p *rbac.Principal, s *Search) []*Field {
	var out []*Field
	for i := range s.Fields {
		f := &s.Fields[i]
		if f.FormShow && f.DBColumn != nil && *f.DBColumn != "" && !f.FormReadonly && f.CtrlType != "FILE" && f.CtrlType != "PASSWORD" && (!f.IsSensitive || canSensitive(p)) {
			out = append(out, f)
		}
	}
	return out
}

func (e *Engine) hTemplate(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	if err := p.Require(s.FeatureCode, rbac.Add); err != nil {
		return err
	}
	header := []string{}
	note := []any{}
	for _, f := range importFields(p, s) {
		h := f.Label
		if f.FormRequired {
			h += " *"
		}
		header = append(header, h)
		hint := ""
		switch f.CtrlType {
		case "SELECT":
			ls := []string{}
			for _, o := range f.SelectOptions() {
				ls = append(ls, o.Label)
			}
			hint = strings.Join(ls, " / ")
		case "DATE":
			hint = "dd/mm/yyyy"
		case "LOOKUP":
			hint = "Nhập tên hoặc mã"
		case "CHECKBOX":
			hint = "Có / Không"
		}
		note = append(note, hint)
	}
	return WriteXLSX(w, fmt.Sprintf("Mau-import-%s.xlsx", s.Code), "Data", header, [][]any{note}, nil)
}

func normHeader(s string) string {
	s = strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(s), "*"))
	return strings.ToLower(s)
}

// ImportRowError lỗi từng dòng.
type ImportRowError struct {
	Row     int    `json:"row"`
	Message string `json:"message"`
}

func (e *Engine) hImport(w http.ResponseWriter, r *http.Request) error {
	s, p, err := e.load(r)
	if err != nil {
		return err
	}
	if err := p.Require(s.FeatureCode, rbac.Add); err != nil {
		return err
	}
	if err := r.ParseMultipartForm(20 << 20); err != nil {
		return platform.BadRequest("Không đọc được file tải lên")
	}
	file, _, err := r.FormFile("file")
	if err != nil {
		return platform.BadRequest("Thiếu file")
	}
	defer file.Close()
	x, err := excelize.OpenReader(file)
	if err != nil {
		return platform.BadRequest("File không phải Excel hợp lệ")
	}
	defer x.Close()
	rows, err := x.GetRows(x.GetSheetName(0))
	if err != nil || len(rows) < 2 {
		return platform.BadRequest("File không có dữ liệu")
	}
	fields := importFields(p, s)
	colIdx := map[int]*Field{}
	for i, h := range rows[0] {
		nh := normHeader(h)
		for _, f := range fields {
			if nh == strings.ToLower(f.Label) || nh == f.FieldName {
				colIdx[i] = f
			}
		}
	}
	if len(colIdx) == 0 {
		return platform.BadRequest("Không nhận ra cột nào. Hãy dùng file mẫu.")
	}
	// Bộ nhớ lookup: nhãn/giá trị -> giá trị
	lookups := map[string]map[string]string{}
	for _, f := range colIdx {
		if f.CtrlType == "LOOKUP" && f.LookupSearch != nil {
			opts, err := e.Options(r.Context(), *f.LookupSearch, str(f.LookupValue), str(f.LookupText), "")
			if err != nil {
				return err
			}
			m := map[string]string{}
			for _, o := range opts {
				m[strings.ToLower(o.Label)] = o.Value
				m[strings.ToLower(o.Value)] = o.Value
				if code, _, ok := strings.Cut(o.Label, " – "); ok {
					m[strings.ToLower(code)] = o.Value
				}
			}
			lookups[f.FieldName] = m
		}
	}
	commit := r.URL.Query().Get("commit") == "true"
	saveCtx, extras := withExtras(r.Context(), !commit)
	var errs []ImportRowError
	ok := 0
	tx, err := e.DB.Begin(r.Context())
	if err != nil {
		return err
	}
	defer tx.Rollback(r.Context())
	for ri, line := range rows[1:] {
		rowNo := ri + 2
		input := map[string]any{}
		empty := true
		var rowErr string
		for ci, f := range colIdx {
			if ci >= len(line) {
				continue
			}
			v := strings.TrimSpace(line[ci])
			if v == "" {
				continue
			}
			empty = false
			conv, err := convertImport(f, v, lookups[f.FieldName])
			if err != nil {
				rowErr = err.Error()
				break
			}
			input[f.FieldName] = conv
		}
		if empty {
			continue
		}
		if rowErr == "" {
			sp, err := tx.Begin(r.Context())
			if err != nil {
				return err
			}
			if _, err := e.saveTx(saveCtx, sp, p, s, "", input); err != nil {
				rowErr = errMessage(err)
				_ = sp.Rollback(r.Context())
			} else {
				_ = sp.Commit(r.Context())
				ok++
			}
		}
		if rowErr != "" {
			errs = append(errs, ImportRowError{Row: rowNo, Message: rowErr})
		}
	}
	committed := false
	if commit && len(errs) == 0 && ok > 0 {
		if err := tx.Commit(r.Context()); err != nil {
			return err
		}
		committed = true
		platform.Audit(r.Context(), e.DB, p.UserID, s.FeatureCode, "IMPORT", str(s.BaseTable), "", nil, map[string]any{"rows": ok}, platform.ClientIP(r))
	}
	if errs == nil {
		errs = []ImportRowError{}
	}
	out := map[string]any{"valid_rows": ok, "errors": errs, "committed": committed}
	if committed {
		extras.merge(out)
	}
	platform.OK(w, out)
	return nil
}

func errMessage(err error) string {
	rec := &recorder{h: http.Header{}}
	platform.Fail(rec, &http.Request{URL: &url.URL{}}, err)
	if i := strings.Index(rec.body, `"message":"`); i >= 0 {
		m := rec.body[i+11:]
		if j := strings.Index(m, `"`); j >= 0 {
			return m[:j]
		}
	}
	return err.Error()
}

type recorder struct {
	h    http.Header
	body string
}

func (r *recorder) Header() http.Header         { return r.h }
func (r *recorder) Write(b []byte) (int, error) { r.body += string(b); return len(b), nil }
func (r *recorder) WriteHeader(int)             {}

func convertImport(f *Field, v string, lk map[string]string) (any, error) {
	switch f.CtrlType {
	case "SELECT":
		for _, o := range f.SelectOptions() {
			if strings.EqualFold(o.Label, v) || strings.EqualFold(o.Value, v) {
				return o.Value, nil
			}
		}
		return nil, fmt.Errorf("%s: giá trị %q không hợp lệ", f.Label, v)
	case "LOOKUP":
		if val, ok := lk[strings.ToLower(v)]; ok {
			return val, nil
		}
		return nil, fmt.Errorf("%s: không tìm thấy %q", f.Label, v)
	case "CHECKBOX":
		switch strings.ToLower(v) {
		case "có", "co", "x", "1", "true", "yes":
			return true, nil
		}
		return false, nil
	}
	switch f.DataType {
	case "DATE":
		for _, layout := range []string{"02/01/2006", "2/1/2006", "2006-01-02", "01-02-06"} {
			if t, err := time.Parse(layout, v); err == nil {
				return t.Format("2006-01-02"), nil
			}
		}
		if n, err := strconv.ParseFloat(v, 64); err == nil { // số serial Excel
			t, _ := excelize.ExcelDateToTime(n, false)
			return t.Format("2006-01-02"), nil
		}
		return nil, fmt.Errorf("%s: ngày %q không hợp lệ (dd/mm/yyyy)", f.Label, v)
	case "INT", "DECIMAL":
		c := strings.ReplaceAll(strings.ReplaceAll(v, " ", ""), ",", "")
		if n := strings.Count(c, "."); n > 1 || (n == 1 && len(c)-strings.Index(c, ".") == 4) {
			c = strings.ReplaceAll(c, ".", "") // dấu . phân cách hàng nghìn kiểu VN
		}
		if _, err := strconv.ParseFloat(c, 64); err != nil {
			return nil, fmt.Errorf("%s: số %q không hợp lệ", f.Label, v)
		}
		return c, nil
	}
	return v, nil
}

// ===== 1004 – Khai báo =====

func (e *Engine) hAdminList(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1004", rbac.View); err != nil {
		return err
	}
	rows, err := e.DB.Query(r.Context(), `SELECT s.code, s.feature_code, s.title, s.base_table, s.updated_at,
		(SELECT count(*) FROM sys_searchfld f WHERE f.search_code = s.code) FROM sys_search s ORDER BY s.feature_code, s.seq, s.code`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var code, fc, title string
		var bt *string
		var up time.Time
		var n int
		if err := rows.Scan(&code, &fc, &title, &bt, &up, &n); err != nil {
			return err
		}
		out = append(out, map[string]any{"code": code, "feature_code": fc, "title": title, "base_table": bt, "updated_at": up, "field_count": n})
	}
	platform.OK(w, out)
	return nil
}

func (e *Engine) hAdminGet(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1004", rbac.View); err != nil {
		return err
	}
	e.InvalidateCache()
	s, err := e.Load(r.Context(), chi.URLParam(r, "code"))
	if err != nil {
		return err
	}
	platform.OK(w, s)
	return nil
}

// ValidateSearch kiểm tra khai báo: SQL chạy được (LIMIT 0), trường có trong kết quả, db_column có trong bảng gốc.
func (e *Engine) ValidateSearch(ctx context.Context, s *Search) ([]Col, error) {
	if err := ValidateSQL(s.SQLText); err != nil {
		return nil, err
	}
	_, cols, err := e.QueryRO(ctx, "SELECT q.* FROM ("+s.SQLText+") q LIMIT 0")
	if err != nil {
		return nil, platform.BadRequest("SQL lỗi: %v", err)
	}
	have := map[string]bool{}
	for _, c := range cols {
		have[c.Name] = true
	}
	if !have[s.PKField] {
		return nil, platform.BadRequest("SQL thiếu cột khóa %s", s.PKField)
	}
	for _, c := range []*string{s.ScopeEmpField, s.ScopeDeptField} {
		if c != nil && *c != "" && !have[*c] {
			return nil, platform.BadRequest("Cột phạm vi %s không có trong SQL", *c)
		}
	}
	if d := str(s.DefaultOrder); d != "" && !reOrder.MatchString(d) {
		return nil, platform.BadRequest("Sắp xếp mặc định không hợp lệ")
	}
	var tcols map[string]string
	if s.BaseTable != nil && *s.BaseTable != "" {
		if tcols, err = e.TableColumns(ctx, *s.BaseTable); err != nil {
			return nil, err
		}
	}
	seen := map[string]bool{}
	for _, f := range s.Fields {
		if !reIdent.MatchString(f.FieldName) {
			return nil, platform.BadRequest("Tên trường không hợp lệ: %s", f.FieldName)
		}
		if seen[f.FieldName] {
			return nil, platform.BadRequest("Trường %s bị trùng", f.FieldName)
		}
		seen[f.FieldName] = true
		if !have[f.FieldName] {
			return nil, platform.BadRequest("Trường %s không có trong kết quả SQL", f.FieldName)
		}
		if f.DBColumn != nil && *f.DBColumn != "" {
			if tcols == nil {
				return nil, platform.BadRequest("Trường %s có db_column nhưng màn không có bảng gốc", f.FieldName)
			}
			if _, ok := tcols[*f.DBColumn]; !ok {
				return nil, platform.BadRequest("Cột %s không có trong bảng %s", *f.DBColumn, *s.BaseTable)
			}
		}
		if f.ValidateRegex != nil && *f.ValidateRegex != "" {
			if _, err := regexpCompile(*f.ValidateRegex); err != nil {
				return nil, platform.BadRequest("Regex của %s không hợp lệ", f.FieldName)
			}
		}
	}
	return cols, nil
}

func (e *Engine) hAdminSave(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1004", rbac.Edit); err != nil {
		return err
	}
	var s Search
	if err := platform.Decode(r, &s); err != nil {
		return err
	}
	s.Code = chi.URLParam(r, "code")
	if s.PKField == "" {
		s.PKField = "id"
	}
	if s.PageSize <= 0 {
		s.PageSize = 50
	}
	if s.BaseTable != nil && *s.BaseTable == "" {
		s.BaseTable = nil
	}
	for i := range s.Fields {
		f := &s.Fields[i]
		if f.ColSpan <= 0 {
			f.ColSpan = 12
		}
		if f.FilterOp == "" {
			f.FilterOp = "EQ"
		}
		if f.DataType == "" {
			f.DataType = "TEXT"
		}
		if f.CtrlType == "" {
			f.CtrlType = "TEXT"
		}
		if f.DBColumn != nil && *f.DBColumn == "" {
			f.DBColumn = nil
		}
		f.Seq = i + 1
	}
	if _, err := e.ValidateSearch(r.Context(), &s); err != nil {
		return err
	}
	e.InvalidateCache()
	old, _ := e.Load(r.Context(), s.Code)
	err := platform.InTx(r.Context(), e.DB, func(tx pgx.Tx) error {
		_, err := tx.Exec(r.Context(), `INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, pk_field, default_order, page_size,
			scope_emp_field, scope_dept_field, m_title_field, m_sub_fields, m_right_field, allow_add, allow_edit, allow_delete, soft_delete, seq, note, updated_at, updated_by)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19, now(), $20)
			ON CONFLICT (code) DO UPDATE SET feature_code=EXCLUDED.feature_code, title=EXCLUDED.title, sql_text=EXCLUDED.sql_text,
			base_table=EXCLUDED.base_table, pk_field=EXCLUDED.pk_field, default_order=EXCLUDED.default_order, page_size=EXCLUDED.page_size,
			scope_emp_field=EXCLUDED.scope_emp_field, scope_dept_field=EXCLUDED.scope_dept_field, m_title_field=EXCLUDED.m_title_field,
			m_sub_fields=EXCLUDED.m_sub_fields, m_right_field=EXCLUDED.m_right_field, allow_add=EXCLUDED.allow_add, allow_edit=EXCLUDED.allow_edit,
			allow_delete=EXCLUDED.allow_delete, soft_delete=EXCLUDED.soft_delete, seq=EXCLUDED.seq, note=EXCLUDED.note, updated_at=now(), updated_by=EXCLUDED.updated_by`,
			s.Code, s.FeatureCode, s.Title, strings.TrimSpace(s.SQLText), s.BaseTable, s.PKField, s.DefaultOrder, s.PageSize,
			nilIfEmpty(s.ScopeEmpField), nilIfEmpty(s.ScopeDeptField), nilIfEmpty(s.MTitleField), nilIfEmpty(s.MSubFields), nilIfEmpty(s.MRightField),
			s.AllowAdd, s.AllowEdit, s.AllowDelete, s.SoftDelete, s.Seq, s.Note, p.UserID)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(r.Context(), `DELETE FROM sys_searchfld WHERE search_code = $1`, s.Code); err != nil {
			return err
		}
		for _, f := range s.Fields {
			var opts any
			if len(f.OptionsJSON) > 0 && string(f.OptionsJSON) != "null" {
				opts = string(f.OptionsJSON)
			}
			_, err := tx.Exec(r.Context(), `INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, group_name, col_span,
				list_show, list_width, list_sortable, filter_show, filter_op, form_show, form_required, form_readonly, db_column, default_value,
				options_json, lookup_search, lookup_value, lookup_text, validate_regex, is_sensitive, suggest)
				VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19::jsonb,$20,$21,$22,$23,$24,$25)`,
				s.Code, f.FieldName, f.Label, f.DataType, f.CtrlType, f.Seq, nilIfEmpty(f.GroupName), f.ColSpan,
				f.ListShow, f.ListWidth, f.ListSortable, f.FilterShow, f.FilterOp, f.FormShow, f.FormRequired, f.FormReadonly, f.DBColumn, nilIfEmpty(f.DefaultValue),
				opts, nilIfEmpty(f.LookupSearch), nilIfEmpty(f.LookupValue), nilIfEmpty(f.LookupText), nilIfEmpty(f.ValidateRegex), f.IsSensitive, f.Suggest)
			if err != nil {
				return err
			}
		}
		platform.Audit(r.Context(), tx, p.UserID, "1004", "SAVE_META", "sys_search", s.Code, old, s, platform.ClientIP(r))
		return nil
	})
	e.InvalidateCache()
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (e *Engine) hAdminDelete(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1004", rbac.Delete); err != nil {
		return err
	}
	code := chi.URLParam(r, "code")
	old, _ := e.Load(r.Context(), code)
	if _, err := e.DB.Exec(r.Context(), `DELETE FROM sys_search WHERE code = $1`, code); err != nil {
		return err
	}
	e.InvalidateCache()
	platform.Audit(r.Context(), e.DB, p.UserID, "1004", "DELETE_META", "sys_search", code, old, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (e *Engine) hAdminColumns(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1004", rbac.View); err != nil {
		return err
	}
	var in struct {
		SQLText string `json:"sql_text"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if err := ValidateSQL(in.SQLText); err != nil {
		return err
	}
	_, cols, err := e.QueryRO(r.Context(), "SELECT q.* FROM ("+in.SQLText+") q LIMIT 0")
	if err != nil {
		return platform.BadRequest("SQL lỗi: %v", err)
	}
	platform.OK(w, cols)
	return nil
}

func nilIfEmpty(s *string) any {
	if s == nil || strings.TrimSpace(*s) == "" {
		return nil
	}
	return strings.TrimSpace(*s)
}
