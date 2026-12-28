package module

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"

	"hrm-ops/internal/rbac"
)

func TestMountGuard(t *testing.T) {
	ok := func(path string) func(chi.Router) {
		return func(r chi.Router) {
			r.Get(path, func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
		}
	}
	on := map[string]bool{"13": true}
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			next.ServeHTTP(w, req.WithContext(rbac.With(req.Context(), &rbac.Principal{Modules: on})))
		})
	})
	Mount(r, []Module{
		{Codes: []string{"13"}, Routes: ok("/tasks")},
		{Codes: []string{"15"}, Routes: ok("/vehicle")},
		{Codes: []string{"11", "13"}, Routes: ok("/shifts")},
	})
	for path, want := range map[string]int{"/tasks": 200, "/vehicle": 403, "/shifts": 200} {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want {
			t.Errorf("%s = %d, cần %d", path, w.Code, want)
		}
		if want == 403 && !strings.Contains(w.Body.String(), "MODULE_DISABLED") {
			t.Errorf("%s thiếu mã MODULE_DISABLED: %s", path, w.Body)
		}
	}
}
