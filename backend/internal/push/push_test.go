package push

import (
	"net/url"
	"testing"
)

func TestKnownHost(t *testing.T) {
	for _, ok := range []string{"https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/Q", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://sg2p.notify.windows.com/w/?token=1"} {
		if u, _ := url.Parse(ok); !knownHost(u) {
			t.Errorf("phải nhận %s", ok)
		}
	}
	for _, bad := range []string{"http://fcm.googleapis.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://fcm.googleapis.com.evil.com/x", "https://evilpush.apple.com/x",
		"https://fcm.googleapis.com:5432/x", "https://a@fcm.googleapis.com/x", "https://db:5432/", "file:///etc/passwd"} {
		if u, _ := url.Parse(bad); knownHost(u) {
			t.Errorf("phải từ chối %s", bad)
		}
	}
}
