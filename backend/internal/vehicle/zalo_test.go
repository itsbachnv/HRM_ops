package vehicle

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestZaloImageURLsOnlyReturnsImageAttachments(t *testing.T) {
	var event zaloWebhookEvent
	body := []byte(`{"event_name":"user_send_image","message":{"attachments":[
		{"type":"image","payload":{"url":"https://example.test/photo.jpg","thumbnail":"https://example.test/thumb.jpg"}},
		{"type":"file","payload":{"url":"https://example.test/document.jpg"}},
		{"type":"image","payload":{"url":"https://example.test/photo.jpg"}}
	]}}`)
	if err := json.Unmarshal(body, &event); err != nil {
		t.Fatal(err)
	}
	got := zaloImageURLs(event)
	if len(got) != 1 || got[0] != "https://example.test/photo.jpg" {
		t.Fatalf("zaloImageURLs() = %#v", got)
	}
}

func TestValidZaloWebhookUsesZaloSignatureFormat(t *testing.T) {
	body := []byte(`{"app_id":"app-123","timestamp":"1712345678","event_name":"user_send_image"}`)
	secret := "test-secret"
	var event zaloWebhookEvent
	if err := json.Unmarshal(body, &event); err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256([]byte(event.AppID + string(body) + "1712345678" + secret))

	r, _ := http.NewRequest(http.MethodPost, "/api/zalo/webhook", nil)
	r.Header.Set("X-ZEvent-Signature", "mac="+hex.EncodeToString(sum[:]))
	if !validZaloWebhook(r, body, event, secret) {
		t.Fatal("validZaloWebhook returned false for a valid signature")
	}
	if validZaloWebhook(r, append(body, ' '), event, secret) {
		t.Fatal("validZaloWebhook accepted a modified raw body")
	}
}

func TestZaloWebhookReturnsChallenge(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "/api/zalo/webhook?hub.challenge=verify-me", nil)
	res := httptest.NewRecorder()

	(&Service{}).ZaloWebhook(res, req)

	if res.Code != http.StatusOK || res.Body.String() != "verify-me" {
		t.Fatalf("ZaloWebhook() = status %d, body %q", res.Code, res.Body.String())
	}
}
