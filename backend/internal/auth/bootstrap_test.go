package auth

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"hrm-ops/internal/config"
)

// Chạy với DB dev khi đặt TEST_DB_URL; dùng tên tài khoản riêng và dọn sau khi chạy.
func TestBootstrapSync(t *testing.T) {
	url := os.Getenv("TEST_DB_URL")
	if url == "" {
		t.Skip("đặt TEST_DB_URL để chạy")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	const u = "zz_bootstrap_test"
	cleanup := func() { db.Exec(ctx, `DELETE FROM sys_user WHERE username = $1`, u) }
	cleanup()
	defer cleanup()

	check := func(pw string, wantMust, wantActive bool) {
		t.Helper()
		var h string
		var must, active, isAdmin bool
		if err := db.QueryRow(ctx, `SELECT password_hash, must_change_pw, is_active,
			EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = 'ADMIN')
			FROM sys_user u WHERE username = $1`, u).Scan(&h, &must, &active, &isAdmin); err != nil {
			t.Fatal(err)
		}
		if bcrypt.CompareHashAndPassword([]byte(h), []byte(pw)) != nil || must != wantMust || active != wantActive || !isAdmin {
			t.Fatalf("pw ok=%v must=%v active=%v admin=%v", bcrypt.CompareHashAndPassword([]byte(h), []byte(pw)) == nil, must, active, isAdmin)
		}
	}
	// Không sync và DB đã có người dùng → không tạo thêm.
	if err := Bootstrap(ctx, db, config.Admin{Username: u, Password: "A@1"}); err != nil {
		t.Fatal(err)
	}
	var n int
	db.QueryRow(ctx, `SELECT count(*) FROM sys_user WHERE username = $1`, u).Scan(&n)
	if n != 0 {
		t.Fatal("không được tạo admin khi đã có người dùng và không bật ADMIN_SYNC")
	}
	// Sync → tạo.
	if err := Bootstrap(ctx, db, config.Admin{Username: u, Password: "A@1", Sync: true}); err != nil {
		t.Fatal(err)
	}
	check("A@1", false, true)
	// Người dùng đổi mật khẩu + bị khóa; sync đặt lại theo config.
	db.Exec(ctx, `UPDATE sys_user SET password_hash = 'x', is_active = false WHERE username = $1`, u)
	if err := Bootstrap(ctx, db, config.Admin{Username: u, Password: "B@2", MustChangePW: true, Sync: true}); err != nil {
		t.Fatal(err)
	}
	check("B@2", true, true)
	// Không sync → giữ nguyên.
	if err := Bootstrap(ctx, db, config.Admin{Username: u, Password: "C@3"}); err != nil {
		t.Fatal(err)
	}
	check("B@2", true, true)
	if err := Bootstrap(ctx, db, config.Admin{Username: u, Password: ""}); err == nil {
		t.Fatal("phải báo lỗi khi mật khẩu trống")
	}
}
