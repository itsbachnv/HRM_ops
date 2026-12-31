package platform

import (
	"context"
	"encoding/json"
	"fmt"
	"strconv"
	"time"
)

// NextNo sinh số chứng từ dạng PREFIX-YYMM-0001 (vd CV-2612-0001), an toàn khi chạy song song.
func NextNo(ctx context.Context, q Querier, prefix string, t time.Time) (string, error) {
	key := fmt.Sprintf("%s-%s", prefix, t.In(VN).Format("0601"))
	var n int
	err := q.QueryRow(ctx, `INSERT INTO sys_seq (prefix, last_no) VALUES ($1, 1)
		ON CONFLICT (prefix) DO UPDATE SET last_no = sys_seq.last_no + 1 RETURNING last_no`, key).Scan(&n)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s-%04d", key, n), nil
}

// NextCode sinh mã liên tục không theo tháng, vd NV0001.
func NextCode(ctx context.Context, q Querier, prefix string, width int) (string, error) {
	var n int
	err := q.QueryRow(ctx, `INSERT INTO sys_seq (prefix, last_no) VALUES ($1, 1)
		ON CONFLICT (prefix) DO UPDATE SET last_no = sys_seq.last_no + 1 RETURNING last_no`, "CODE:"+prefix).Scan(&n)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%0*d", prefix, width, n), nil
}

// FreeCode như NextCode nhưng bỏ qua mã người dùng đã tự đặt. Bỏ qua ngay trong một lần gọi: nếu để báo trùng rồi
// giao dịch hủy thì số đếm cũng lùi lại, lần sau vẫn trùng. tables là tên bảng viết sẵn trong code.
func FreeCode(ctx context.Context, q Querier, prefix string, width int, tables ...string) (string, error) {
next:
	for {
		code, err := NextCode(ctx, q, prefix, width)
		if err != nil {
			return "", err
		}
		for _, t := range tables {
			var used bool
			if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM `+t+` WHERE lower(code) = lower($1))`, code).Scan(&used); err != nil {
				return "", err
			}
			if used {
				continue next
			}
		}
		return code, nil
	}
}

// Audit ghi nhật ký thao tác (lỗi ghi log không chặn nghiệp vụ).
func Audit(ctx context.Context, q Querier, userID int64, feature, action, entity string, entityID any, oldData, newData any, ip string) {
	toJSON := func(v any) any {
		if v == nil {
			return nil
		}
		b, err := json.Marshal(v)
		if err != nil || string(b) == "null" {
			return nil
		}
		return string(b)
	}
	_, _ = q.Exec(ctx, `INSERT INTO sys_audit_log (user_id, feature_code, action, entity, entity_id, old_data, new_data, ip)
		VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7::jsonb,$8)`, userID, feature, action, entity, fmt.Sprint(entityID), toJSON(oldData), toJSON(newData), ip)
}

// Param đọc tham số hệ thống.
func Param(ctx context.Context, q Querier, code, def string) string {
	var v *string
	if err := q.QueryRow(ctx, `SELECT value FROM sys_param WHERE code = $1`, code).Scan(&v); err != nil || v == nil || *v == "" {
		return def
	}
	return *v
}

func ParamFloat(ctx context.Context, q Querier, code string, def float64) float64 {
	f, err := strconv.ParseFloat(Param(ctx, q, code, ""), 64)
	if err != nil {
		return def
	}
	return f
}

// RoundTo làm tròn tiền đến bội số unit (vd 1000).
func RoundTo(v float64, unit float64) float64 {
	if unit <= 0 {
		unit = 1
	}
	if v >= 0 {
		return float64(int64(v/unit+0.5)) * unit
	}
	return -float64(int64(-v/unit+0.5)) * unit
}

// PeriodLocked kiểm tra kỳ công đã khóa chưa.
func PeriodLocked(ctx context.Context, q Querier, d time.Time) (bool, error) {
	var st string
	err := q.QueryRow(ctx, `SELECT status FROM att_period WHERE period = $1`, d.In(VN).Format("2006-01")).Scan(&st)
	if err != nil {
		return false, nil
	}
	return st == "LOCKED", nil
}

// OwnFile chắc chắn tệp đính kèm do chính người này tải lên. Thiếu kiểm tra này thì gắn số tệp bất kỳ
// vào bản ghi của mình là mở được tệp của người khác.
func OwnFile(ctx context.Context, q Querier, id *int64, userID int64) error {
	if id == nil {
		return nil
	}
	var ok bool
	if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sys_file WHERE id = $1 AND uploaded_by = $2)`, *id, userID).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return BadRequest("Tệp đính kèm không hợp lệ")
	}
	return nil
}
