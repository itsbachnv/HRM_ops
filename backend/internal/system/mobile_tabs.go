package system

import (
	"context"
	"regexp"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/chat"
	"hrm-ops/internal/meta"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

const (
	mobileTabsParam = "MOBILE_TABS"
	fileDaysParam   = "CHAT_FILE_DAYS"
	pushTextParam   = "CHAT_PUSH_TEXT"
	maxMobileTabs   = 8 // chọn dư để người thiếu quyền màn đầu có màn sau thay vào; mỗi người thấy tối đa 4
)

var tabCode = regexp.MustCompile(`^\d{4}$`)

// parseMobileTabs đọc danh sách mã cách nhau dấu phẩy: giữ thứ tự, bỏ trùng và khoảng trắng.
func parseMobileTabs(v string) ([]string, error) {
	seen := map[string]bool{}
	var out []string
	for _, c := range strings.Split(v, ",") {
		if c = strings.TrimSpace(c); c == "" || seen[c] {
			continue
		}
		if !tabCode.MatchString(c) {
			return nil, platform.BadRequest("Thanh menu điện thoại: %q không phải mã tính năng 4 số", c)
		}
		seen[c] = true
		out = append(out, c)
	}
	if len(out) == 0 {
		return nil, platform.BadRequest("Thanh menu điện thoại cần ít nhất một màn")
	}
	if len(out) > maxMobileTabs {
		return nil, platform.BadRequest("Thanh menu điện thoại chỉ chọn được tối đa %d màn", maxMobileTabs)
	}
	return out, nil
}

// checkFileDays: gõ nhầm số nhỏ là mất ảnh, nên chỉ nhận 0 (giữ mãi) hoặc từ chat.MinFileDays ngày.
func checkFileDays(v string) error {
	if n, err := strconv.Atoi(strings.TrimSpace(v)); err != nil || (n != 0 && n < chat.MinFileDays) {
		return platform.BadRequest("Số ngày giữ ảnh: nhập 0 (giữ mãi) hoặc từ %d ngày trở lên", chat.MinFileDays)
	}
	return nil
}

// registerParamHook: 1005 – kiểm tra tham số dễ gõ sai dù sửa bằng bảng chọn, form hay import.
func registerParamHook() {
	meta.RegisterHook("1005", meta.Hook{
		AfterSave: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string, in map[string]any, isNew bool) error {
			if id != mobileTabsParam && id != fileDaysParam && id != pushTextParam {
				return nil
			}
			var v string
			if err := tx.QueryRow(ctx, `SELECT coalesce(value,'') FROM sys_param WHERE code = $1`, id).Scan(&v); err != nil {
				return err
			}
			if id == fileDaysParam {
				return checkFileDays(v)
			}
			if id == pushTextParam {
				if v != "0" && v != "1" {
					return platform.BadRequest("Xem trước tin nhắn: nhập 1 (hiện nội dung) hoặc 0 (ẩn)")
				}
				return nil
			}
			codes, err := parseMobileTabs(v)
			if err != nil {
				return err
			}
			var unknown *string
			if err := tx.QueryRow(ctx, `SELECT string_agg(c, ', ') FROM unnest($1::text[]) c
				WHERE NOT EXISTS (SELECT 1 FROM sys_feature f WHERE f.code = c AND f.screen_type <> 'PERM')`, codes).Scan(&unknown); err != nil {
				return err
			}
			if unknown != nil {
				return platform.BadRequest("Thanh menu điện thoại: không có màn %s", *unknown)
			}
			_, err = tx.Exec(ctx, `UPDATE sys_param SET value = $1 WHERE code = $2`, strings.Join(codes, ","), id)
			return err
		},
		BeforeDelete: func(ctx context.Context, tx pgx.Tx, p *rbac.Principal, id string) error {
			if id == mobileTabsParam {
				return platform.BadRequest("Không xóa được tham số này. Bấm “Thanh menu điện thoại” rồi “Về mặc định” để đặt lại")
			}
			return nil
		},
	})
}
