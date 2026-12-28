package vehicle

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"path/filepath"
	"strings"
	"time"

	"hrm-ops/internal/platform"
)

const zaloWebhookMaxBody = 1 << 20

type zaloWebhookEvent struct {
	AppID     string          `json:"app_id"`
	Timestamp json.RawMessage `json:"timestamp"`
	EventName string          `json:"event_name"`
	Message   struct {
		Attachments []struct {
			Type    string `json:"type"`
			Payload struct {
				URL string `json:"url"`
			} `json:"payload"`
		} `json:"attachments"`
	} `json:"message"`
}

// ZaloWebhook nhận webhook OA và đẩy ảnh vào hàng đợi bóc tách phiếu.
func (s *Service) ZaloWebhook(w http.ResponseWriter, r *http.Request) {
	if r.Method == http.MethodGet {
		challenge := r.URL.Query().Get("hub.challenge")
		if challenge == "" {
			http.Error(w, "missing hub.challenge", http.StatusBadRequest)
			return
		}
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		_, _ = io.WriteString(w, challenge)
		return
	}
	if r.Method != http.MethodPost {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	if s.ZaloAppID == "" || s.ZaloOASecretKey == "" {
		platform.JSON(w, http.StatusServiceUnavailable, map[string]string{"error": "Webhook OA chưa được cấu hình"})
		return
	}
	body, err := io.ReadAll(io.LimitReader(r.Body, zaloWebhookMaxBody+1))
	if err != nil {
		platform.JSON(w, http.StatusBadRequest, map[string]string{"error": "Không đọc được webhook"})
		return
	}
	if len(body) > zaloWebhookMaxBody {
		platform.JSON(w, http.StatusRequestEntityTooLarge, map[string]string{"error": "Webhook vượt giới hạn kích thước"})
		return
	}
	var event zaloWebhookEvent
	if err := json.Unmarshal(body, &event); err != nil {
		platform.JSON(w, http.StatusBadRequest, map[string]string{"error": "Payload webhook không hợp lệ"})
		return
	}
	if event.AppID != s.ZaloAppID || !validZaloWebhook(r, body, event, s.ZaloOASecretKey) {
		platform.JSON(w, http.StatusUnauthorized, map[string]string{"error": "Chữ ký webhook không hợp lệ"})
		return
	}
	if event.EventName != "user_send_image" {
		platform.JSON(w, http.StatusOK, map[string]any{"accepted": 0})
		return
	}

	urls := zaloImageURLs(event)
	if len(urls) == 0 {
		slog.Warn("Zalo OA gửi sự kiện ảnh không có URL ảnh", "app_id", event.AppID)
		platform.JSON(w, http.StatusOK, map[string]any{"accepted": 0})
		return
	}

	created := make([]map[string]any, 0, len(urls))
	duplicates := make([]map[string]any, 0)
	for i, mediaURL := range urls {
		data, contentType, err := downloadZaloMedia(r.Context(), mediaURL)
		if err != nil {
			slog.Warn("không tải được ảnh từ webhook Zalo", "err", err)
			platform.JSON(w, http.StatusBadGateway, map[string]string{"error": "Không tải được ảnh Zalo; hãy thử gửi lại"})
			return
		}
		hash := sha256.Sum256(data)
		hashText := hex.EncodeToString(hash[:])
		if dup := s.findDupUpload(r.Context(), hashText); dup != nil {
			duplicates = append(duplicates, dup)
			continue
		}
		ext := extensionForImage(contentType)
		filename := fmt.Sprintf("zalo-%d-%d%s", time.Now().UnixNano(), i+1, ext)
		stored, err := s.Files.SaveBytes(r.Context(), filename, contentType, data, nil)
		if err != nil {
			slog.Error("lưu ảnh Zalo lỗi", "err", err)
			platform.JSON(w, http.StatusInternalServerError, map[string]string{"error": "Không lưu được ảnh Zalo"})
			return
		}
		var uploadID int64
		if err := s.DB.QueryRow(r.Context(),
			`INSERT INTO vt_upload (file_id, source) VALUES ($1,'ZALO') RETURNING id`, stored.ID,
		).Scan(&uploadID); err != nil {
			slog.Error("tạo upload Zalo lỗi", "err", err)
			platform.JSON(w, http.StatusInternalServerError, map[string]string{"error": "Không đưa được ảnh Zalo vào hàng đợi"})
			return
		}
		created = append(created, map[string]any{"id": uploadID, "file_id": stored.ID, "name": filename})
	}
	if len(created) > 0 {
		s.Wake()
	}
	platform.JSON(w, http.StatusOK, map[string]any{
		"accepted": len(created), "created": created, "duplicates": duplicates,
	})
}

// Zalo ký X-ZEvent-Signature bằng SHA-256(app_id + raw_body + timestamp + OA secret key).
func validZaloWebhook(r *http.Request, body []byte, event zaloWebhookEvent, secret string) bool {
	timestamp, ok := rawJSONText(event.Timestamp)
	if !ok || secret == "" {
		return false
	}
	header := strings.TrimSpace(r.Header.Get("X-ZEvent-Signature"))
	mac, ok := strings.CutPrefix(header, "mac=")
	if !ok {
		return false
	}
	got, err := hex.DecodeString(mac)
	if err != nil {
		return false
	}
	input := event.AppID + string(body) + timestamp + secret
	want := sha256.Sum256([]byte(input))
	return hmac.Equal(got, want[:])
}

func rawJSONText(raw json.RawMessage) (string, bool) {
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return "", false
	}
	var text string
	if raw[0] == '"' {
		if err := json.Unmarshal(raw, &text); err != nil || text == "" {
			return "", false
		}
		return text, true
	}
	text = strings.TrimSpace(string(raw))
	if text == "" || strings.ContainsAny(text, "{}[]\"") {
		return "", false
	}
	return text, true
}

func zaloImageURLs(event zaloWebhookEvent) []string {
	urls := make([]string, 0, len(event.Message.Attachments))
	seen := make(map[string]bool)
	for _, attachment := range event.Message.Attachments {
		mediaURL := strings.TrimSpace(attachment.Payload.URL)
		if strings.EqualFold(attachment.Type, "image") && mediaURL != "" && !seen[mediaURL] {
			seen[mediaURL] = true
			urls = append(urls, mediaURL)
		}
	}
	return urls
}

func downloadZaloMedia(ctx context.Context, rawURL string) ([]byte, string, error) {
	u, err := url.ParseRequestURI(rawURL)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil {
		return nil, "", fmt.Errorf("URL ảnh Zalo không hợp lệ")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, "", fmt.Errorf("không tạo được yêu cầu tải ảnh Zalo")
	}
	req.Header.Set("Accept", "image/*")
	client := &http.Client{
		Timeout: 20 * time.Second,
		CheckRedirect: func(req *http.Request, _ []*http.Request) error {
			if req.URL.Scheme != "https" {
				return fmt.Errorf("URL chuyển hướng ảnh Zalo không an toàn")
			}
			return nil
		},
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("không tải được ảnh Zalo: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return nil, "", fmt.Errorf("Zalo trả media lỗi HTTP %d", resp.StatusCode)
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, (25<<20)+1))
	if err != nil {
		return nil, "", fmt.Errorf("không đọc được ảnh Zalo: %w", err)
	}
	if len(data) == 0 || len(data) > 25<<20 {
		return nil, "", fmt.Errorf("ảnh Zalo rỗng hoặc vượt quá 25 MB")
	}
	contentType := strings.ToLower(strings.TrimSpace(strings.Split(resp.Header.Get("Content-Type"), ";")[0]))
	if contentType == "" || contentType == "application/octet-stream" {
		contentType = http.DetectContentType(data)
	}
	if !strings.HasPrefix(contentType, "image/") {
		return nil, "", fmt.Errorf("media Zalo trả về không phải ảnh")
	}
	return data, contentType, nil
}

func extensionForImage(contentType string) string {
	switch contentType {
	case "image/jpeg", "image/jpg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "image/heic", "image/heif":
		return ".heic"
	default:
		extensions, _ := mime.ExtensionsByType(contentType)
		for _, ext := range extensions {
			if filepath.Ext(ext) == ext && len(ext) <= 10 {
				return ext
			}
		}
		return ".jpg"
	}
}
