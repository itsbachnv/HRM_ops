// Package module: khung ghép các phân hệ (HRM 11/12/13/16, Kho 14/15/17) vào app và bật / tắt từng phân hệ (1008).
//
// Mỗi phân hệ tự khai báo API, badge và số liệu Tổng quan của mình; phần lõi không biết bảng của phân hệ nào.
// Trạng thái bật / tắt nằm ở sys_module.is_enabled, được nạp cùng quyền (rbac.Principal.Modules).
package module

import (
	"context"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Module struct {
	// Codes: mã phân hệ (2 số). Nhiều mã = API dùng chung, chạy khi ít nhất một phân hệ bật.
	Codes  []string
	Routes func(chi.Router)
	// Badges ghi số việc chờ theo mã tính năng.
	Badges func(ctx context.Context, p *rbac.Principal, out map[string]int)
	// Dashboard ghi số liệu cho trang Tổng quan.
	Dashboard func(ctx context.Context, p *rbac.Principal, out map[string]any)
	// Cards: loại bản ghi của phân hệ gửi được vào tin nhắn (mã loại → cách tìm).
	Cards map[string]CardFinder
}

func (m Module) On(p *rbac.Principal) bool {
	for _, c := range m.Codes {
		if p.ModuleOn(c) {
			return true
		}
	}
	return false
}

// Mount gắn API của các phân hệ; phân hệ tắt thì mọi API của nó trả 403 MODULE_DISABLED.
func Mount(r chi.Router, mods []Module) {
	for _, m := range mods {
		if m.Routes == nil {
			continue
		}
		r.Group(func(g chi.Router) {
			g.Use(m.guard)
			m.Routes(g)
		})
	}
}

func (m Module) guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if p := rbac.From(r.Context()); p == nil || !m.On(p) {
			platform.Fail(w, r, rbac.ErrModuleOff(strings.Join(m.Codes, "/")))
			return
		}
		next.ServeHTTP(w, r)
	})
}

// Card là thẻ gửi được vào tin nhắn: tóm tắt một bản ghi, không có số tiền vì người nhận có thể không có quyền xem.
type Card struct {
	Kind    string `json:"kind"`
	ID      int64  `json:"id"`
	Title   string `json:"title"`
	Sub     string `json:"sub"`
	Feature string `json:"feature"` // cần quyền xem tính năng này mới mở được
	Link    string `json:"link"`
	// Name và Rows để hiện thẻ trong tin (tên ngắn, từng dòng nhãn – giá trị); Title và Sub dùng cho một dòng tóm tắt.
	Name string      `json:"name,omitempty"`
	Rows [][2]string `json:"rows,omitempty"`
}

// Row thêm một dòng vào thẻ, bỏ qua giá trị trống.
func (c *Card) Row(label, value string) {
	if value = strings.TrimSpace(value); value != "" {
		c.Rows = append(c.Rows, [2]string{label, value})
	}
}

// CardFinder tìm bản ghi người dùng được xem: id > 0 lấy đúng một bản ghi, không thì 20 bản ghi mới nhất khớp q.
type CardFinder func(ctx context.Context, p *rbac.Principal, q string, id int64) ([]Card, error)

// Join ghép các phần khác rỗng thành một dòng.
func Join(parts ...string) string {
	out := parts[:0]
	for _, s := range parts {
		if s = strings.TrimSpace(s); s != "" {
			out = append(out, s)
		}
	}
	return strings.Join(out, " · ")
}
