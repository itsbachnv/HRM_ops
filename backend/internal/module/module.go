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
