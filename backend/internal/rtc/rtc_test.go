package rtc

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestServers(t *testing.T) {
	n, code := 0, 201
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		n++
		if r.Header.Get("Authorization") != "Bearer bimat" || r.URL.Path != "/v1/turn/keys/k/credentials/generate-ice-servers" {
			t.Errorf("gọi sai: %s %v", r.URL.Path, r.Header)
		}
		w.WriteHeader(code)
		w.Write([]byte(`{"iceServers":[{"urls":["stun:a"]},{"urls":["turn:a"],"username":"u","credential":"c"}]}`))
	}))
	defer srv.Close()
	s := &Service{STUN: []string{"stun:x"}, KeyID: "k", KeySecret: "bimat", base: srv.URL}
	code = 500
	if l := s.Servers(context.Background()); len(l) != 1 {
		t.Fatalf("TURN lỗi thì vẫn phải còn STUN: %v", l)
	}
	code = 201
	for range 3 {
		if l := s.Servers(context.Background()); len(l) != 3 || l[2].Username != "u" {
			t.Fatalf("%v", l)
		}
	}
	if n != 2 {
		t.Errorf("phải dùng lại mật khẩu tạm, đã gọi %d lần", n)
	}
	l := (&Service{TURN: List("turn:a, turns:b"), Secret: "bimat"}).Servers(context.Background())
	if len(l) != 1 || len(l[0].URLs) != 2 || l[0].Credential == "" || l[0].Credential == "bimat" {
		t.Fatalf("coturn: %v", l)
	}
	if (*Service)(nil).HasRelay() || (&Service{STUN: []string{"x"}}).HasRelay() || !s.HasRelay() {
		t.Error("HasRelay sai")
	}
}
