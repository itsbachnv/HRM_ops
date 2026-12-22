package platform

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// AppError là lỗi nghiệp vụ trả về client.
type AppError struct {
	Status  int
	Code    string
	Message string
}

func (e *AppError) Error() string { return e.Message }

func Err(status int, code, msg string, args ...any) *AppError {
	if len(args) > 0 {
		msg = fmt.Sprintf(msg, args...)
	}
	return &AppError{Status: status, Code: code, Message: msg}
}

func BadRequest(msg string, args ...any) *AppError { return Err(400, "BAD_REQUEST", msg, args...) }
func Forbidden(msg string, args ...any) *AppError  { return Err(403, "FORBIDDEN", msg, args...) }
func NotFound(msg string, args ...any) *AppError   { return Err(404, "NOT_FOUND", msg, args...) }
func Conflict(msg string, args ...any) *AppError   { return Err(409, "CONFLICT", msg, args...) }

func JSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func OK(w http.ResponseWriter, v any) { JSON(w, 200, v) }

// Fail ghi lỗi ra response, dịch lỗi PostgreSQL thường gặp sang tiếng Việt.
func Fail(w http.ResponseWriter, r *http.Request, err error) {
	var ae *AppError
	if errors.As(err, &ae) {
		JSON(w, ae.Status, map[string]any{"error": map[string]string{"code": ae.Code, "message": ae.Message}})
		return
	}
	if errors.Is(err, pgx.ErrNoRows) {
		JSON(w, 404, map[string]any{"error": map[string]string{"code": "NOT_FOUND", "message": "Không tìm thấy dữ liệu"}})
		return
	}
	var pe *pgconn.PgError
	if errors.As(err, &pe) {
		msg, code, st := "Lỗi dữ liệu: "+pe.Message, "DB_ERROR", 400
		switch pe.Code {
		case "23505":
			msg, code, st = "Dữ liệu bị trùng ("+pe.ConstraintName+")", "DUPLICATE", 409
		case "23503":
			msg, code = "Dữ liệu đang được tham chiếu hoặc tham chiếu không tồn tại ("+pe.ConstraintName+")", "FK"
		case "23514":
			msg, code = "Giá trị không hợp lệ ("+pe.ConstraintName+")", "CHECK"
		case "23502":
			msg, code = "Thiếu giá trị bắt buộc: "+pe.ColumnName, "NOT_NULL"
		case "57014":
			msg, code, st = "Truy vấn quá thời gian cho phép", "TIMEOUT", 504
		case "22P02", "22007", "22008", "22003":
			msg, code = "Sai định dạng dữ liệu: "+pe.Message, "FORMAT"
		}
		JSON(w, st, map[string]any{"error": map[string]string{"code": code, "message": msg}})
		return
	}
	slog.Error("request failed", "path", r.URL.Path, "err", err)
	JSON(w, 500, map[string]any{"error": map[string]string{"code": "INTERNAL", "message": "Lỗi hệ thống: " + err.Error()}})
}

// H bọc handler trả error.
func H(fn func(w http.ResponseWriter, r *http.Request) error) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if err := fn(w, r); err != nil {
			Fail(w, r, err)
		}
	}
}

func Decode(r *http.Request, v any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 10<<20))
	if err := dec.Decode(v); err != nil {
		return BadRequest("Dữ liệu gửi lên không hợp lệ: %v", err)
	}
	return nil
}

func PathInt(r *http.Request, name string) (int64, error) {
	v, err := strconv.ParseInt(chi.URLParam(r, name), 10, 64)
	if err != nil {
		return 0, BadRequest("Tham số %s không hợp lệ", name)
	}
	return v, nil
}

func QInt(r *http.Request, name string, def int64) int64 {
	v, err := strconv.ParseInt(r.URL.Query().Get(name), 10, 64)
	if err != nil {
		return def
	}
	return v
}

// ParseDate đọc ngày YYYY-MM-DD theo giờ VN.
func ParseDate(s string) (time.Time, error) {
	t, err := time.ParseInLocation("2006-01-02", strings.TrimSpace(s), VN)
	if err != nil {
		return t, BadRequest("Ngày không hợp lệ: %q (cần YYYY-MM-DD)", s)
	}
	return t, nil
}

func QDate(r *http.Request, name string, def time.Time) (time.Time, error) {
	s := r.URL.Query().Get(name)
	if s == "" {
		return def, nil
	}
	return ParseDate(s)
}

// ValidPeriod kiểm tra kỳ dạng YYYY-MM.
func ValidPeriod(p string) (time.Time, error) {
	t, err := time.ParseInLocation("2006-01", p, VN)
	if err != nil {
		return t, BadRequest("Kỳ không hợp lệ: %q (cần YYYY-MM)", p)
	}
	return t, nil
}

func ClientIP(r *http.Request) string {
	if f := r.Header.Get("X-Forwarded-For"); f != "" {
		return strings.TrimSpace(strings.Split(f, ",")[0])
	}
	h := r.RemoteAddr
	if i := strings.LastIndex(h, ":"); i > 0 {
		h = h[:i]
	}
	return strings.Trim(h, "[]")
}
