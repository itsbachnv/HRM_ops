// Package meta là engine SEARCH / SEARCHFLD: dựng CRUD từ khai báo trong DB.
package meta

import (
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
)

type Field struct {
	ID            int64           `json:"id,omitempty"`
	FieldName     string          `json:"field_name"`
	Label         string          `json:"label"`
	DataType      string          `json:"data_type"`
	CtrlType      string          `json:"ctrl_type"`
	Seq           int             `json:"seq"`
	GroupName     *string         `json:"group_name"`
	ColSpan       int             `json:"col_span"`
	ListShow      bool            `json:"list_show"`
	ListWidth     *int            `json:"list_width"`
	ListSortable  bool            `json:"list_sortable"`
	FilterShow    bool            `json:"filter_show"`
	FilterOp      string          `json:"filter_op"`
	FormShow      bool            `json:"form_show"`
	FormRequired  bool            `json:"form_required"`
	FormReadonly  bool            `json:"form_readonly"`
	DBColumn      *string         `json:"db_column"`
	DefaultValue  *string         `json:"default_value"`
	OptionsJSON   json.RawMessage `json:"options_json"`
	LookupSearch  *string         `json:"lookup_search"`
	LookupValue   *string         `json:"lookup_value"`
	LookupText    *string         `json:"lookup_text"`
	ValidateRegex *string         `json:"validate_regex"`
	IsSensitive   bool            `json:"is_sensitive"`
	// Suggest: gợi ý giá trị đã nhập (null = tự quyết theo CanSuggest).
	Suggest *bool `json:"suggest"`
}

var reNoSuggest = regexp.MustCompile(`(?i)(code|_no$|^no$|email|phone|username|password|id_number|bank_account|full_name|^id$|_id$)`)

// CanSuggest: ô chữ tự do (không nhạy cảm, không phải mã/số định danh) thì gợi ý các giá trị đã nhập.
func (f *Field) CanSuggest() bool {
	if f.Suggest != nil {
		return *f.Suggest && !f.IsSensitive
	}
	if f.IsSensitive || f.DataType != "TEXT" || (f.CtrlType != "TEXT" && f.CtrlType != "TEXTAREA") {
		return false
	}
	if f.ValidateRegex != nil && *f.ValidateRegex != "" {
		return false
	}
	return !reNoSuggest.MatchString(f.FieldName)
}

// SuggestOn: như CanSuggest, nhưng ở chế độ tự động bỏ cột tiêu đề của bản ghi (tên phòng ban, tên ca…)
// vì đó là giá trị định danh — gợi ý tên đã có dễ tạo bản ghi trùng.
func (s *Search) SuggestOn(f *Field) bool {
	if f.Suggest == nil && s.MTitleField != nil && *s.MTitleField == f.FieldName {
		return false
	}
	return f.CanSuggest()
}

type Search struct {
	Code           string  `json:"code"`
	FeatureCode    string  `json:"feature_code"`
	Title          string  `json:"title"`
	SQLText        string  `json:"sql_text,omitempty"`
	BaseTable      *string `json:"base_table"`
	PKField        string  `json:"pk_field"`
	DefaultOrder   *string `json:"default_order"`
	PageSize       int     `json:"page_size"`
	ScopeEmpField  *string `json:"scope_emp_field"`
	ScopeDeptField *string `json:"scope_dept_field"`
	MTitleField    *string `json:"m_title_field"`
	MSubFields     *string `json:"m_sub_fields"`
	MRightField    *string `json:"m_right_field"`
	AllowAdd       bool    `json:"allow_add"`
	AllowEdit      bool    `json:"allow_edit"`
	AllowDelete    bool    `json:"allow_delete"`
	SoftDelete     bool    `json:"soft_delete"`
	Seq            int     `json:"seq"`
	Note           *string `json:"note"`
	Fields         []Field `json:"fields"`
}

func (s *Search) Field(name string) *Field {
	for i := range s.Fields {
		if s.Fields[i].FieldName == name {
			return &s.Fields[i]
		}
	}
	return nil
}

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

type Engine struct {
	DB *pgxpool.Pool // ghi
	RO *pgxpool.Pool // đọc, user hrm_ro

	mu     sync.RWMutex
	cache  map[string]*Search
	colsMu sync.Mutex
	cols   map[string]map[string]string // bảng -> cột -> kiểu (format_type)
}

func NewEngine(db, ro *pgxpool.Pool) *Engine {
	return &Engine{DB: db, RO: ro, cache: map[string]*Search{}, cols: map[string]map[string]string{}}
}

func (e *Engine) InvalidateCache() {
	e.mu.Lock()
	e.cache = map[string]*Search{}
	e.mu.Unlock()
	e.colsMu.Lock()
	e.cols = map[string]map[string]string{}
	e.colsMu.Unlock()
}

const searchCols = `code, feature_code, title, sql_text, base_table, pk_field, default_order, page_size,
	scope_emp_field, scope_dept_field, m_title_field, m_sub_fields, m_right_field,
	allow_add, allow_edit, allow_delete, soft_delete, seq, note`

func scanSearch(row pgx.Row) (*Search, error) {
	s := &Search{}
	err := row.Scan(&s.Code, &s.FeatureCode, &s.Title, &s.SQLText, &s.BaseTable, &s.PKField, &s.DefaultOrder, &s.PageSize,
		&s.ScopeEmpField, &s.ScopeDeptField, &s.MTitleField, &s.MSubFields, &s.MRightField,
		&s.AllowAdd, &s.AllowEdit, &s.AllowDelete, &s.SoftDelete, &s.Seq, &s.Note)
	return s, err
}

// Load đọc khai báo (có cache).
func (e *Engine) Load(ctx context.Context, code string) (*Search, error) {
	e.mu.RLock()
	if s, ok := e.cache[code]; ok {
		e.mu.RUnlock()
		return s, nil
	}
	e.mu.RUnlock()
	s, err := scanSearch(e.DB.QueryRow(ctx, `SELECT `+searchCols+` FROM sys_search WHERE code = $1`, code))
	if err == pgx.ErrNoRows {
		return nil, platform.NotFound("Không có khai báo SEARCH %q", code)
	}
	if err != nil {
		return nil, err
	}
	s.Fields, err = e.loadFields(ctx, code)
	if err != nil {
		return nil, err
	}
	e.mu.Lock()
	e.cache[code] = s
	e.mu.Unlock()
	return s, nil
}

func (e *Engine) loadFields(ctx context.Context, code string) ([]Field, error) {
	rows, err := e.DB.Query(ctx, `SELECT id, field_name, label, data_type, ctrl_type, seq, group_name, col_span,
		list_show, list_width, list_sortable, filter_show, COALESCE(filter_op,'EQ'), form_show, form_required, form_readonly,
		db_column, default_value, options_json, lookup_search, lookup_value, lookup_text, validate_regex, is_sensitive, suggest
		FROM sys_searchfld WHERE search_code = $1 ORDER BY seq, id`, code)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Field
	for rows.Next() {
		var f Field
		var opts []byte
		if err := rows.Scan(&f.ID, &f.FieldName, &f.Label, &f.DataType, &f.CtrlType, &f.Seq, &f.GroupName, &f.ColSpan,
			&f.ListShow, &f.ListWidth, &f.ListSortable, &f.FilterShow, &f.FilterOp, &f.FormShow, &f.FormRequired, &f.FormReadonly,
			&f.DBColumn, &f.DefaultValue, &opts, &f.LookupSearch, &f.LookupValue, &f.LookupText, &f.ValidateRegex, &f.IsSensitive, &f.Suggest); err != nil {
			return nil, err
		}
		if len(opts) > 0 {
			f.OptionsJSON = opts
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// ===== An toàn SQL =====

var (
	reForbidden = regexp.MustCompile(`(?i)\b(insert|update|delete|drop|alter|create|grant|revoke|truncate|copy|vacuum|call|do|execute|prepare|listen|notify|lock|set|reset|pg_sleep|pg_read_file|pg_ls_dir|lo_import|lo_export|dblink|into|pg_terminate_backend|pg_cancel_backend|set_config)\b`)
	reIdent     = regexp.MustCompile(`^[a-z_][a-z0-9_]{0,62}$`)
	reOrder     = regexp.MustCompile(`(?i)^[a-z0-9_]+( (asc|desc))?( nulls (first|last))?(, ?[a-z0-9_]+( (asc|desc))?( nulls (first|last))?)*$`)
	reStartSel  = regexp.MustCompile(`(?is)^\s*(select|with)\s`)
)

// stripLiterals bỏ chuỗi '...' và $$...$$ để kiểm tra từ khóa không bị nhầm trong giá trị hằng.
func stripLiterals(s string) string {
	re1 := regexp.MustCompile(`'(?:[^']|'')*'`)
	s = re1.ReplaceAllString(s, "''")
	return s
}

// ValidateSQL: chỉ 1 câu SELECT / WITH … SELECT, không ; không comment, không từ khóa ghi.
// Lớp bảo vệ chính vẫn là user DB chỉ đọc + transaction READ ONLY + timeout.
func ValidateSQL(sql string) error {
	t := strings.TrimSpace(sql)
	if t == "" {
		return platform.BadRequest("SQL rỗng")
	}
	if !reStartSel.MatchString(t + " ") {
		return platform.BadRequest("SQL phải bắt đầu bằng SELECT hoặc WITH")
	}
	clean := stripLiterals(t)
	if strings.Contains(clean, ";") {
		return platform.BadRequest("SQL không được chứa dấu ;")
	}
	if strings.Contains(clean, "--") || strings.Contains(clean, "/*") || strings.Contains(clean, "$$") {
		return platform.BadRequest("SQL không được chứa comment hoặc chuỗi $$")
	}
	if m := reForbidden.FindString(clean); m != "" {
		return platform.BadRequest("SQL chứa từ khóa không cho phép: %s", strings.ToUpper(m))
	}
	return nil
}

func ident(parts ...string) string { return pgx.Identifier(parts).Sanitize() }

// ===== Đọc qua user chỉ đọc =====

type Col struct {
	Name     string `json:"name"`
	DataType string `json:"data_type"`
}

func oidType(oid uint32) string {
	switch oid {
	case pgtype.Int2OID, pgtype.Int4OID, pgtype.Int8OID:
		return "INT"
	case pgtype.NumericOID, pgtype.Float4OID, pgtype.Float8OID:
		return "DECIMAL"
	case pgtype.DateOID:
		return "DATE"
	case pgtype.TimestamptzOID, pgtype.TimestampOID:
		return "DATETIME"
	case pgtype.BoolOID:
		return "BOOL"
	}
	return "TEXT"
}

func convert(v any, oid uint32) any {
	switch x := v.(type) {
	case nil:
		return nil
	case time.Time:
		if oid == pgtype.DateOID {
			return x.Format("2006-01-02")
		}
		return x.In(platform.VN).Format(time.RFC3339)
	case pgtype.Numeric:
		if !x.Valid {
			return nil
		}
		f, _ := x.Float64Value()
		return f.Float64
	case pgtype.Time:
		if !x.Valid {
			return nil
		}
		us := x.Microseconds
		return fmt.Sprintf("%02d:%02d", us/3600e6, (us/60e6)%60)
	case [16]byte:
		return fmt.Sprintf("%x", x)
	case *big.Int:
		return x.String()
	}
	return v
}

// QueryRO chạy câu đọc trong transaction READ ONLY, timeout 5s, bằng user hrm_ro.
func (e *Engine) QueryRO(ctx context.Context, sql string, args ...any) ([]map[string]any, []Col, error) {
	tx, err := e.RO.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, nil, err
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, "SET LOCAL statement_timeout = 5000"); err != nil {
		return nil, nil, err
	}
	rows, err := tx.Query(ctx, sql, args...)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	fds := rows.FieldDescriptions()
	cols := make([]Col, len(fds))
	for i, fd := range fds {
		cols[i] = Col{Name: fd.Name, DataType: oidType(fd.DataTypeOID)}
	}
	var out []map[string]any
	for rows.Next() {
		vals, err := rows.Values()
		if err != nil {
			return nil, nil, err
		}
		m := make(map[string]any, len(vals))
		for i, v := range vals {
			m[fds[i].Name] = convert(v, fds[i].DataTypeOID)
		}
		out = append(out, m)
	}
	return out, cols, rows.Err()
}

// TableColumns trả cột của bảng gốc (tên -> kiểu) để kiểm tra & ép kiểu khi ghi.
func (e *Engine) TableColumns(ctx context.Context, table string) (map[string]string, error) {
	// Tin nhắn riêng tư: không khai làm bảng ghi được, vì khi sửa / xóa nội dung cũ sẽ lọt vào nhật ký
	if t := strings.ToLower(table); strings.HasPrefix(t, "chat_") || strings.HasPrefix(t, "sys_push_") {
		return nil, platform.BadRequest("Bảng %s là dữ liệu riêng tư, không khai báo ở đây được", table)
	}
	e.colsMu.Lock()
	defer e.colsMu.Unlock()
	if c, ok := e.cols[table]; ok {
		return c, nil
	}
	if !reIdent.MatchString(table) {
		return nil, platform.BadRequest("Tên bảng không hợp lệ: %s", table)
	}
	rows, err := e.DB.Query(ctx, `SELECT a.attname, format_type(a.atttypid, a.atttypmod)
		FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = 'public' AND c.relname = $1 AND a.attnum > 0 AND NOT a.attisdropped`, table)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	m := map[string]string{}
	for rows.Next() {
		var n, t string
		if err := rows.Scan(&n, &t); err != nil {
			return nil, err
		}
		m[n] = t
	}
	if len(m) == 0 {
		return nil, platform.BadRequest("Bảng %s không tồn tại", table)
	}
	e.cols[table] = m
	return m, nil
}

// toText chuẩn hóa giá trị từ JSON thành chuỗi (nil = NULL).
func toText(v any) *string {
	var s string
	switch x := v.(type) {
	case nil:
		return nil
	case string:
		s = strings.TrimSpace(x)
		if s == "" {
			return nil
		}
	case bool:
		s = strconv.FormatBool(x)
	case float64:
		s = strconv.FormatFloat(x, 'f', -1, 64)
	case json.Number:
		s = x.String()
	case []any:
		parts := make([]string, 0, len(x))
		for _, it := range x {
			if t := toText(it); t != nil {
				parts = append(parts, *t)
			}
		}
		if len(parts) == 0 {
			return nil
		}
		s = strings.Join(parts, ",")
	default:
		b, _ := json.Marshal(x)
		s = string(b)
	}
	return &s
}

func regexpCompile(s string) (*regexp.Regexp, error) { return regexp.Compile(s) }
