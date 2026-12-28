package main

import (
	"net/http/httptest"
	"testing"
	"testing/fstest"
)

func TestSpaHandler(t *testing.T) {
	h := spaHandler(fstest.MapFS{
		"index.html":    {Data: []byte("<html>app</html>")},
		"assets/moi.js": {Data: []byte("1")},
	})
	for path, want := range map[string]int{
		"/": 200, "/f/1101": 200, "/assets/moi.js": 200, "/assets/cu.js": 404,
	} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != want {
			t.Errorf("%s: nhận %d, cần %d", path, w.Code, want)
		}
	}
}
