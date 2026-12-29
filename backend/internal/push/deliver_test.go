package push

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ecdh"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Cần PostgreSQL đã chạy migration: PUSH_TEST_DB=postgres://… go test ./internal/push
func TestDeliver(t *testing.T) {
	dsn := os.Getenv("PUSH_TEST_DB")
	if dsn == "" {
		t.Skip("chưa đặt PUSH_TEST_DB")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var user int64
	if err := db.QueryRow(ctx, `INSERT INTO sys_user (username, password_hash, is_active, token_version) VALUES ('push-test','x',true,3) RETURNING id`).Scan(&user); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(ctx, `DELETE FROM sys_user WHERE id = $1`, user)

	priv, _ := ecdh.P256().GenerateKey(rand.Reader)
	secret := make([]byte, 16)
	rand.Read(secret)
	b64 := base64.RawURLEncoding.EncodeToString
	got := map[string]Note{}
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/gone" {
			w.WriteHeader(http.StatusGone)
			return
		}
		if !strings.HasPrefix(r.Header.Get("Authorization"), "vapid t=") || r.Header.Get("Topic") != topic("room-5") || r.Header.Get("Urgency") != "high" {
			t.Errorf("thiếu tiêu đề: %v", r.Header)
		}
		// Giải mã đúng như trình duyệt (RFC 8291)
		b, _ := io.ReadAll(r.Body)
		salt, server, data := b[:16], b[21:86], b[86:]
		pk, err := ecdh.P256().NewPublicKey(server)
		if err != nil {
			t.Error(err)
			return
		}
		shared, _ := priv.ECDH(pk)
		ikm, _ := hkdf.Key(sha256.New, shared, secret, "WebPush: info\x00"+string(priv.PublicKey().Bytes())+string(server), 32)
		key, _ := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: aes128gcm\x00", 16)
		nonce, _ := hkdf.Key(sha256.New, ikm, salt, "Content-Encoding: nonce\x00", 12)
		blk, _ := aes.NewCipher(key)
		gcm, _ := cipher.NewGCM(blk)
		plain, err := gcm.Open(nil, nonce, data, nil)
		if err != nil {
			t.Error("không giải mã được:", err)
			return
		}
		var n Note
		if err := json.Unmarshal([]byte(strings.TrimRight(string(plain), "\x00\x02")), &n); err != nil {
			t.Error(err)
		}
		got[r.URL.Path] = n
		w.WriteHeader(http.StatusCreated)
	}))
	defer srv.Close()
	ids := map[string]int64{}
	for path, ver := range map[string]int{"/ok": 3, "/skip": 3, "/gone": 3, "/old": 2} {
		var id int64
		if err := db.QueryRow(ctx, `INSERT INTO sys_push_sub (user_id, endpoint, p256dh, auth, origin, token_version) VALUES ($1,$2,$3,$4,'https://hrm.example',$5) RETURNING id`,
			user, srv.URL+path, b64(priv.PublicKey().Bytes()), b64(secret), ver).Scan(&id); err != nil {
			t.Fatal(err)
		}
		ids[path] = id
	}
	s := New(db)
	s.client, s.allow = srv.Client(), func(*url.URL) bool { return true }
	want := Note{Title: "Đội xe · Bốc", Body: "Có tin nhắn mới", URL: "/f/2101?r=5", Tag: "room-5"}
	s.deliver(ctx, job{user, map[int64]bool{ids["/skip"]: true}, want})
	if len(got) != 1 || got["/ok"] != want {
		t.Fatalf("chỉ máy /ok được nhận, đúng nội dung: %+v", got)
	}
	var left int
	db.QueryRow(ctx, `SELECT count(*) FROM sys_push_sub WHERE id = $1`, ids["/gone"]).Scan(&left)
	if left != 0 {
		t.Fatal("máy đã gỡ app phải bị xóa đăng ký")
	}
	if _, err := db.Exec(ctx, `UPDATE sys_user SET is_active = false WHERE id = $1`, user); err != nil {
		t.Fatal(err)
	}
	clear(got)
	s.deliver(ctx, job{user, nil, want})
	if len(got) != 0 {
		t.Fatal("tài khoản bị khóa không được nhận nữa")
	}
}
