package meta

import (
	"context"
	"fmt"
	"regexp"
	"strconv"

	"hrm-ops/internal/platform"
)

var reAutoCode = regexp.MustCompile(`^@CODE:([A-Z]{1,6}):([1-9])$`)

// autoCode đọc default_value dạng @CODE:<tiền tố>:<số chữ số>, vd @CODE:PB:2 → PB01.
func (f *Field) autoCode() (prefix string, width int, ok bool) {
	if f.DefaultValue == nil {
		return "", 0, false
	}
	m := reAutoCode.FindStringSubmatch(*f.DefaultValue)
	if m == nil {
		return "", 0, false
	}
	width, _ = strconv.Atoi(m[2])
	return m[1], width, true
}

// NextAutoCode lấy số lớn nhất đang có của tiền tố + 1, tính cả bản ghi đã xóa mềm (mã vẫn chiếm UNIQUE).
// Khóa theo bảng + tiền tố đến hết transaction nên hai người thêm cùng lúc không trùng mã.
func NextAutoCode(ctx context.Context, q platform.Querier, table, col, prefix string, width int) (string, error) {
	if _, err := q.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, "autocode:"+table+":"+prefix); err != nil {
		return "", err
	}
	var n int64
	sql := fmt.Sprintf(`SELECT COALESCE(max(substring(%[1]s FROM %[2]d)::bigint), 0) + 1 FROM %[3]s WHERE %[1]s ~ $1`,
		ident(col), len(prefix)+1, ident(table))
	if err := q.QueryRow(ctx, sql, "^"+prefix+`\d{1,9}$`).Scan(&n); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%0*d", prefix, width, n), nil
}
