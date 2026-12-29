package auth

import (
	"net/http"
	"regexp"
	"strings"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// MaxQuick: số ô mở nhanh tối đa ở Trang chủ (2 hàng × 4 ô).
const MaxQuick = 8

var featureCode = regexp.MustCompile(`^\d{4}$`)

// cleanQuick kiểm tra danh sách ô mở nhanh: đúng dạng mã, không trùng, không quá MaxQuick.
// Trả nil khi rỗng (= dùng mặc định).
func cleanQuick(codes []string) ([]string, error) {
	if len(codes) > MaxQuick {
		return nil, platform.BadRequest("Chỉ chọn được tối đa 8 ô mở nhanh")
	}
	seen := map[string]bool{}
	var out []string
	for _, c := range codes {
		if !featureCode.MatchString(c) {
			return nil, platform.BadRequest("Mã tính năng không hợp lệ")
		}
		if !seen[c] {
			seen[c] = true
			out = append(out, c)
		}
	}
	return out, nil
}

// setQuick lưu ô mở nhanh của chính người đang đăng nhập. Chỉ là cách sắp xếp:
// mở màn nào vẫn theo quyền, giao diện tự bỏ những ô không còn quyền.
func (s *Service) setQuick(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Codes []string `json:"codes"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	codes, err := cleanQuick(in.Codes)
	if err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `UPDATE sys_user SET home_quick = $1 WHERE id = $2`, codes, rbac.From(r.Context()).UserID); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"home_quick": codes})
	return nil
}

// mobileTabs tách tham số MOBILE_TABS (1005) thành danh sách mã; rỗng thì giao diện dùng mặc định.
func mobileTabs(v string) []string {
	out := []string{}
	for _, c := range strings.Split(v, ",") {
		if c = strings.TrimSpace(c); featureCode.MatchString(c) {
			out = append(out, c)
		}
	}
	return out
}
