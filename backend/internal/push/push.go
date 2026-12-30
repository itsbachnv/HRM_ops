// Package push: thông báo đẩy (Web Push) tới điện thoại / trình duyệt khi app đang đóng.
//
// Nội dung được mã hóa theo RFC 8291 nên máy chủ của Google / Apple / Mozilla chỉ chuyển hộ, không đọc được.
package push

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"
	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

const (
	workers    = 4
	maxDevices = 10
	ttl        = 24 * 3600
)

type Service struct {
	DB     *pgxpool.Pool
	client *http.Client
	allow  func(*url.URL) bool
	queue  chan job
}

// topic đổi nhãn thành tiêu đề Topic: Apple chỉ nhận chuỗi giải mã được theo base64url, tối đa 32 ký tự ("hello" bị từ chối).
func topic(tag string) string {
	if tag == "" {
		return ""
	}
	h := sha256.Sum256([]byte(tag))
	return base64.RawURLEncoding.EncodeToString(h[:24])
}

// Note là một thông báo. Tag giống nhau thì thông báo sau thay thông báo trước.
type Note struct {
	Title string `json:"title"`
	Body  string `json:"body"`
	URL   string `json:"url"`
	Tag   string `json:"tag"`
	Call  bool   `json:"call,omitempty"` // đang đổ chuông: rung và giữ thông báo trên màn hình
	TTL   int    `json:"-"`              // giây; 0 = mặc định. Cuộc gọi quá giờ chuông thì không báo nữa
}

type job struct {
	user int64
	skip map[int64]bool
	note Note
}

func New(db *pgxpool.Pool) *Service {
	return &Service{DB: db, allow: knownHost, queue: make(chan job, 1000), client: &http.Client{Timeout: 10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func (s *Service) Start(ctx context.Context) {
	for range workers {
		go func() {
			for {
				select {
				case <-ctx.Done():
					return
				case j := <-s.queue:
					s.deliver(ctx, j)
				}
			}
		}()
	}
}

// Send không chặn người gọi. skip: các máy đang mở app, không cần báo.
func (s *Service) Send(user int64, skip map[int64]bool, n Note) {
	select {
	case s.queue <- job{user, skip, n}:
	default:
		slog.Warn("push: hàng đợi đầy, bỏ một thông báo")
	}
}

// knownHost: địa chỉ do trình duyệt gửi lên nên chỉ nhận dịch vụ đẩy thật, không để máy chủ bị sai gọi vào mạng nội bộ.
func knownHost(u *url.URL) bool {
	h := strings.ToLower(u.Hostname())
	if u.Scheme != "https" || u.User != nil || (u.Port() != "" && u.Port() != "443") {
		return false
	}
	if h == "fcm.googleapis.com" || h == "updates.push.services.mozilla.com" {
		return true
	}
	return strings.HasSuffix(h, ".push.apple.com") || strings.HasSuffix(h, ".notify.windows.com")
}

func (s *Service) keys(ctx context.Context) (pub, priv string, err error) {
	const q = `SELECT public_key, private_key FROM sys_push_key`
	if err = s.DB.QueryRow(ctx, q).Scan(&pub, &priv); err != pgx.ErrNoRows {
		return
	}
	if priv, pub, err = webpush.GenerateVAPIDKeys(); err != nil {
		return
	}
	if _, err = s.DB.Exec(ctx, `INSERT INTO sys_push_key (public_key, private_key) VALUES ($1,$2) ON CONFLICT DO NOTHING`, pub, priv); err != nil {
		return
	}
	err = s.DB.QueryRow(ctx, q).Scan(&pub, &priv)
	return
}

func (s *Service) Routes(r chi.Router) {
	r.Get("/push/key", platform.H(s.key))
	r.Post("/push/subscribe", platform.H(s.subscribe))
	r.Post("/push/unsubscribe", platform.H(s.unsubscribe))
}

func (s *Service) key(w http.ResponseWriter, r *http.Request) error {
	pub, _, err := s.keys(r.Context())
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"key": pub})
	return nil
}

func (s *Service) subscribe(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	var in struct {
		webpush.Subscription
		Hello bool `json:"hello"` // vừa bật: gửi thử một thông báo
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	u, err := url.Parse(in.Endpoint)
	if err != nil || len(in.Endpoint) > 1000 || !s.allow(u) {
		return platform.BadRequest("Trình duyệt này chưa hỗ trợ nhận thông báo")
	}
	if in.Keys.Auth == "" || in.Keys.P256dh == "" || len(in.Keys.Auth)+len(in.Keys.P256dh) > 300 {
		return platform.BadRequest("Đăng ký thông báo không hợp lệ")
	}
	ctx := r.Context()
	var id int64
	// Cùng một máy đổi người đăng nhập: thông báo chuyển sang người mới
	if err := s.DB.QueryRow(ctx, `INSERT INTO sys_push_sub (user_id, endpoint, p256dh, auth, origin, token_version) VALUES ($1,$2,$3,$4,$5,$6)
		ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, origin = EXCLUDED.origin,
		  token_version = EXCLUDED.token_version, seen_at = now() RETURNING id`,
		p.UserID, in.Endpoint, in.Keys.P256dh, in.Keys.Auth, "https://"+r.Host, p.TokenVersion).Scan(&id); err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `DELETE FROM sys_push_sub WHERE id IN (SELECT id FROM sys_push_sub WHERE user_id = $1 ORDER BY seen_at DESC, id DESC OFFSET $2)`, p.UserID, maxDevices); err != nil {
		return err
	}
	if in.Hello {
		var others []int64
		if err := s.DB.QueryRow(ctx, `SELECT COALESCE(array_agg(id), '{}') FROM sys_push_sub WHERE user_id = $1 AND id <> $2`, p.UserID, id).Scan(&others); err != nil {
			return err
		}
		skip := map[int64]bool{}
		for _, o := range others {
			skip[o] = true
		}
		s.Send(p.UserID, skip, Note{Title: "HRM-Ops", Body: "Đã bật thông báo trên máy này", URL: "/f/2101", Tag: "hello"})
	}
	platform.OK(w, map[string]any{"id": id})
	return nil
}

func (s *Service) unsubscribe(w http.ResponseWriter, r *http.Request) error {
	var in struct {
		Endpoint string `json:"endpoint"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM sys_push_sub WHERE endpoint = $1 AND user_id = $2`, in.Endpoint, rbac.From(r.Context()).UserID); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) deliver(ctx context.Context, j job) {
	pub, priv, err := s.keys(ctx)
	if err != nil {
		slog.Error("push: khóa", "err", err)
		return
	}
	rows, err := s.DB.Query(ctx, `SELECT s.id, s.endpoint, s.p256dh, s.auth, s.origin FROM sys_push_sub s
		JOIN sys_user u ON u.id = s.user_id AND u.is_active AND u.token_version = s.token_version WHERE s.user_id = $1`, j.user)
	if err != nil {
		slog.Error("push: đọc máy nhận", "err", err)
		return
	}
	type sub struct {
		ID                             int64
		Endpoint, P256dh, Auth, Origin string
	}
	subs, err := pgx.CollectRows(rows, pgx.RowToStructByPos[sub])
	if err != nil {
		slog.Error("push: đọc máy nhận", "err", err)
		return
	}
	body, _ := json.Marshal(j.note)
	keep := ttl
	if j.note.TTL > 0 {
		keep = j.note.TTL
	}
	for _, x := range subs {
		if u, err := url.Parse(x.Endpoint); j.skip[x.ID] || err != nil || !s.allow(u) {
			continue
		}
		res, err := webpush.SendNotificationWithContext(ctx, body, &webpush.Subscription{Endpoint: x.Endpoint, Keys: webpush.Keys{Auth: x.Auth, P256dh: x.P256dh}},
			&webpush.Options{HTTPClient: s.client, Subscriber: x.Origin, Topic: topic(j.note.Tag), TTL: keep, Urgency: webpush.UrgencyHigh, VAPIDPublicKey: pub, VAPIDPrivateKey: priv})
		if err != nil {
			slog.Warn("push: gửi lỗi", "sub", x.ID, "err", err)
			continue
		}
		msg, _ := io.ReadAll(io.LimitReader(res.Body, 300))
		res.Body.Close()
		switch {
		case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone: // đã gỡ app hoặc tắt thông báo
			_, _ = s.DB.Exec(ctx, `DELETE FROM sys_push_sub WHERE id = $1`, x.ID)
		case res.StatusCode >= 300:
			slog.Warn("push: bị từ chối", "sub", x.ID, "status", res.StatusCode, "body", string(msg))
		}
	}
}
