// Package rtc: máy chủ giúp hai điện thoại tìm thấy nhau khi gọi.
//
// STUN cho biết địa chỉ công khai, đủ khi hai mạng cho đi thẳng. TURN chuyển hộ khi bị chặn (thường gặp ở 4G); dữ liệu vẫn mã hóa giữa hai máy.
package rtc

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"strings"
	"sync"
	"time"
)

const ttl = 12 * time.Hour

type Server struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

type Service struct {
	STUN []string
	// TURN tự dựng (coturn, use-auth-secret): mật khẩu tạm sinh từ Secret, không lộ Secret ra máy khách.
	TURN   []string
	Secret string
	// Cloudflare Realtime TURN
	KeyID, KeySecret string

	base  string // thay khi kiểm thử
	mu    sync.Mutex
	cache []Server
	until time.Time
}

func List(s string) (out []string) {
	for _, x := range strings.Split(s, ",") {
		if x = strings.TrimSpace(x); x != "" {
			out = append(out, x)
		}
	}
	return
}

func (s *Service) HasRelay() bool {
	return s != nil && (len(s.TURN) > 0 && s.Secret != "" || s.KeyID != "" && s.KeySecret != "")
}

// Servers luôn trả được danh sách; TURN lỗi thì còn STUN, cuộc gọi vẫn thử nối thẳng.
func (s *Service) Servers(ctx context.Context) []Server {
	out := []Server{}
	if s == nil {
		return out
	}
	if len(s.STUN) > 0 {
		out = append(out, Server{URLs: s.STUN})
	}
	if len(s.TURN) > 0 && s.Secret != "" {
		user := fmt.Sprintf("%d:hrm", time.Now().Add(ttl).Unix())
		m := hmac.New(sha1.New, []byte(s.Secret))
		m.Write([]byte(user))
		out = append(out, Server{URLs: s.TURN, Username: user, Credential: base64.StdEncoding.EncodeToString(m.Sum(nil))})
	}
	if s.KeyID != "" && s.KeySecret != "" {
		if l, err := s.cloudflare(ctx); err != nil {
			slog.Warn("rtc: không lấy được TURN của Cloudflare", "err", err)
		} else {
			out = append(out, l...)
		}
	}
	return out
}

func (s *Service) cloudflare(ctx context.Context) ([]Server, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if time.Now().Before(s.until) {
		return s.cache, nil
	}
	base := s.base
	if base == "" {
		base = "https://rtc.live.cloudflare.com"
	}
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	b, _ := json.Marshal(map[string]any{"ttl": int(ttl.Seconds())})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/v1/turn/keys/"+s.KeyID+"/credentials/generate-ice-servers", bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+s.KeySecret)
	req.Header.Set("Content-Type", "application/json")
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode/100 != 2 {
		return nil, fmt.Errorf("mã %d", res.StatusCode)
	}
	var in struct {
		ICE []Server `json:"iceServers"`
	}
	if err := json.NewDecoder(res.Body).Decode(&in); err != nil {
		return nil, err
	}
	s.cache, s.until = in.ICE, time.Now().Add(ttl/2) // dùng lại nửa hạn: cuộc gọi nào cũng còn ít nhất 6 giờ
	return s.cache, nil
}
