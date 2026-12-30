package chat

import (
	"strings"
	"testing"
)

// Nội dung xem trước trên thông báo đẩy.
func TestSummary(t *testing.T) {
	long := strings.Repeat("ă", 200)
	for name, x := range map[string]struct {
		m    Message
		want string
	}{
		"gộp dòng, bỏ dấu in đậm": {Message{Body: "*Gấp*\n  xe tới rồi"}, "Gấp xe tới rồi"},
		"quá dài thì cắt":         {Message{Body: long}, strings.Repeat("ă", 139) + "…"},
	} {
		if got := summary(&x.m); got != x.want {
			t.Errorf("%s: %q", name, got)
		}
	}
}
