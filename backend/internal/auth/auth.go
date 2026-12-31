// Package auth: đăng nhập, JWT, middleware xác thực.
package auth

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/crypto/bcrypt"

	"hrm-ops/internal/config"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

const (
	accessTTL  = 15 * time.Minute
	refreshTTL = 7 * 24 * time.Hour
	cookieName = "hrm_refresh"
)

type Service struct {
	DB           *pgxpool.Pool
	Secret       []byte
	CookieSecure bool
}

type claims struct {
	Ver int    `json:"ver"`
	Typ string `json:"typ"`
	jwt.RegisteredClaims
}

func (s *Service) sign(userID int64, ver int, typ string, ttl time.Duration) (string, error) {
	c := claims{Ver: ver, Typ: typ, RegisteredClaims: jwt.RegisteredClaims{
		Subject:   itoa(userID),
		ExpiresAt: jwt.NewNumericDate(time.Now().Add(ttl)),
		IssuedAt:  jwt.NewNumericDate(time.Now()),
	}}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, c).SignedString(s.Secret)
}

func (s *Service) parse(tok, typ string) (int64, int, error) {
	c := &claims{}
	t, err := jwt.ParseWithClaims(tok, c, func(t *jwt.Token) (any, error) { return s.Secret, nil },
		jwt.WithValidMethods([]string{"HS256"}))
	if err != nil || !t.Valid || c.Typ != typ {
		return 0, 0, platform.Err(401, "UNAUTHORIZED", "Phiên đăng nhập hết hạn")
	}
	return atoi(c.Subject), c.Ver, nil
}

func HashPassword(pw string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), bcrypt.DefaultCost)
	return string(b), err
}

// Bootstrap bảo đảm tài khoản admin khai báo trong config:
//   - DB chưa có người dùng nào → tạo tài khoản admin theo config;
//   - ADMIN_SYNC=true → tạo nếu thiếu, hoặc đặt lại mật khẩu / mở khóa / gán vai trò ADMIN theo config
//     (phiên đăng nhập cũ của tài khoản đó bị thu hồi khi mật khẩu thực sự thay đổi).
func Bootstrap(ctx context.Context, db *pgxpool.Pool, a config.Admin) error {
	if a.Username == "" || a.Password == "" {
		return errors.New("ADMIN_USERNAME / ADMIN_PASSWORD không được để trống")
	}
	var n int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM sys_user`).Scan(&n); err != nil {
		return err
	}
	var id int64
	var hash string
	err := db.QueryRow(ctx, `SELECT id, password_hash FROM sys_user WHERE lower(username) = lower($1)`, a.Username).Scan(&id, &hash)
	exists := err == nil
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	if exists && !a.Sync {
		return nil
	}
	if !exists && n > 0 && !a.Sync {
		return nil // đã có người dùng khác, không tự tạo thêm admin
	}
	if exists && bcrypt.CompareHashAndPassword([]byte(hash), []byte(a.Password)) == nil {
		// Mật khẩu đã đúng config: chỉ bảo đảm còn hoạt động và có vai trò ADMIN, không thu hồi phiên.
		_, err = db.Exec(ctx, `UPDATE sys_user SET is_active = true WHERE id = $1 AND NOT is_active`, id)
		if err == nil {
			err = grantAdmin(ctx, db, id)
		}
		return err
	}
	h, err := HashPassword(a.Password)
	if err != nil {
		return err
	}
	if exists {
		_, err = db.Exec(ctx, `UPDATE sys_user SET password_hash = $2, must_change_pw = $3, is_active = true,
			token_version = token_version + 1, updated_at = now() WHERE id = $1`, id, h, a.MustChangePW)
	} else {
		err = db.QueryRow(ctx, `INSERT INTO sys_user (username, password_hash, must_change_pw) VALUES ($1, $2, $3) RETURNING id`,
			a.Username, h, a.MustChangePW).Scan(&id)
	}
	if err != nil {
		return err
	}
	slog.Info("bootstrap admin", "username", a.Username, "created", !exists)
	return grantAdmin(ctx, db, id)
}

func grantAdmin(ctx context.Context, db *pgxpool.Pool, userID int64) error {
	_, err := db.Exec(ctx, `INSERT INTO sys_user_role (user_id, role_id) SELECT $1, r.id FROM sys_role r WHERE r.code = 'ADMIN'
		ON CONFLICT DO NOTHING`, userID)
	return err
}

func (s *Service) Routes(r chi.Router) {
	r.Post("/auth/login", platform.H(s.login))
	r.Post("/auth/refresh", platform.H(s.refresh))
	r.Post("/auth/logout", platform.H(s.logout))
}

func (s *Service) issue(w http.ResponseWriter, userID int64, ver int) (string, error) {
	access, err := s.sign(userID, ver, "access", accessTTL)
	if err != nil {
		return "", err
	}
	refresh, err := s.sign(userID, ver, "refresh", refreshTTL)
	if err != nil {
		return "", err
	}
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: refresh, Path: "/api/auth", HttpOnly: true,
		Secure: s.CookieSecure, SameSite: http.SameSiteLaxMode, MaxAge: int(refreshTTL.Seconds())})
	return access, nil
}

func (s *Service) login(w http.ResponseWriter, r *http.Request) error {
	var in struct{ Username, Password string }
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	var id int64
	var hash string
	var active bool
	var ver int
	err := s.DB.QueryRow(r.Context(), `SELECT id, password_hash, is_active, token_version FROM sys_user WHERE lower(username) = lower($1)`,
		strings.TrimSpace(in.Username)).Scan(&id, &hash, &active, &ver)
	if err != nil || bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil {
		return platform.Err(401, "LOGIN_FAILED", "Sai tên đăng nhập hoặc mật khẩu")
	}
	if !active {
		return platform.Err(401, "LOGIN_FAILED", "Tài khoản đã bị khóa")
	}
	_, _ = s.DB.Exec(r.Context(), `UPDATE sys_user SET last_login_at = now() WHERE id = $1`, id)
	tok, err := s.issue(w, id, ver)
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, id, "1001", "LOGIN", "sys_user", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"access_token": tok, "expires_in": int(accessTTL.Seconds())})
	return nil
}

func (s *Service) refresh(w http.ResponseWriter, r *http.Request) error {
	c, err := r.Cookie(cookieName)
	if err != nil {
		return platform.Err(401, "UNAUTHORIZED", "Chưa đăng nhập")
	}
	id, ver, err := s.parse(c.Value, "refresh")
	if err != nil {
		return err
	}
	p, err := rbac.Load(r.Context(), s.DB, id)
	if err != nil {
		return err
	}
	if p.TokenVersion != ver {
		return platform.Err(401, "UNAUTHORIZED", "Phiên đăng nhập đã bị thu hồi")
	}
	tok, err := s.issue(w, id, ver)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"access_token": tok, "expires_in": int(accessTTL.Seconds())})
	return nil
}

func (s *Service) logout(w http.ResponseWriter, r *http.Request) error {
	http.SetCookie(w, &http.Cookie{Name: cookieName, Value: "", Path: "/api/auth", HttpOnly: true, MaxAge: -1})
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// Middleware kiểm tra access token và nạp quyền vào context.
func (s *Service) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := r.Header.Get("Authorization")
		tok := strings.TrimPrefix(h, "Bearer ")
		if tok == "" || tok == h {
			tok = r.URL.Query().Get("access_token") // cho link tải file / ảnh
		}
		if tok == "" {
			platform.Fail(w, r, platform.Err(401, "UNAUTHORIZED", "Chưa đăng nhập"))
			return
		}
		p, err := s.Verify(r.Context(), tok)
		if err != nil {
			platform.Fail(w, r, err)
			return
		}
		next.ServeHTTP(w, r.WithContext(rbac.With(r.Context(), p)))
	})
}

// Verify kiểm tra access token ngoài middleware (kết nối WebSocket của chat).
func (s *Service) Verify(ctx context.Context, tok string) (*rbac.Principal, error) {
	id, ver, err := s.parse(tok, "access")
	if err != nil {
		return nil, err
	}
	p, err := rbac.Load(ctx, s.DB, id)
	if err != nil {
		return nil, err
	}
	if p.TokenVersion != ver {
		return nil, platform.Err(401, "UNAUTHORIZED", "Phiên đăng nhập đã bị thu hồi")
	}
	return p, nil
}

// ProtectedRoutes: các API cần đăng nhập thuộc auth.
func (s *Service) ProtectedRoutes(r chi.Router) {
	r.Get("/me", platform.H(s.me))
	r.Put("/me/quick", platform.H(s.setQuick))
	r.Post("/auth/change-password", platform.H(s.changePassword))
}

func (s *Service) me(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	perms := map[string]map[string]any{}
	for code, pm := range p.Perms {
		perms[code] = map[string]any{"ops": pm.Ops(), "scope": pm.Scope}
	}
	mods := []string{}
	for code := range p.Modules {
		mods = append(mods, code)
	}
	sort.Strings(mods)
	var quick []string
	if err := s.DB.QueryRow(r.Context(), `SELECT home_quick FROM sys_user WHERE id = $1`, p.UserID).Scan(&quick); err != nil {
		return err
	}
	platform.OK(w, map[string]any{
		"user_id": p.UserID, "username": p.Username, "must_change_pw": p.MustChangePW,
		"employee_id": p.EmployeeID, "employee_name": p.EmpName, "dept_id": p.DeptID,
		"roles": p.Roles, "perms": perms, "modules": mods, "off": p.Off(), "home_quick": quick,
		"mobile_tabs": mobileTabs(platform.Param(r.Context(), s.DB, "MOBILE_TABS", "")),
	})
	return nil
}

func (s *Service) changePassword(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	var in struct {
		OldPassword string `json:"old_password"`
		NewPassword string `json:"new_password"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if len(in.NewPassword) < 6 {
		return platform.BadRequest("Mật khẩu mới tối thiểu 6 ký tự")
	}
	var hash string
	if err := s.DB.QueryRow(r.Context(), `SELECT password_hash FROM sys_user WHERE id = $1`, p.UserID).Scan(&hash); err != nil {
		return err
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.OldPassword)) != nil {
		return platform.BadRequest("Mật khẩu hiện tại không đúng")
	}
	nh, err := HashPassword(in.NewPassword)
	if err != nil {
		return err
	}
	var ver int
	if err := s.DB.QueryRow(r.Context(), `UPDATE sys_user SET password_hash = $1, must_change_pw = false, token_version = token_version + 1,
		updated_at = now() WHERE id = $2 RETURNING token_version`, nh, p.UserID).Scan(&ver); err != nil {
		return err
	}
	rbac.Invalidate()
	tok, err := s.issue(w, p.UserID, ver)
	if err != nil {
		return err
	}
	platform.Audit(r.Context(), s.DB, p.UserID, "1001", "CHANGE_PW", "sys_user", p.UserID, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"access_token": tok, "expires_in": int(accessTTL.Seconds())})
	return nil
}

func itoa(v int64) string {
	b := []byte{}
	if v == 0 {
		return "0"
	}
	for v > 0 {
		b = append([]byte{byte('0' + v%10)}, b...)
		v /= 10
	}
	return string(b)
}

func atoi(s string) int64 {
	var v int64
	for _, c := range s {
		if c < '0' || c > '9' {
			return 0
		}
		v = v*10 + int64(c-'0')
	}
	return v
}
