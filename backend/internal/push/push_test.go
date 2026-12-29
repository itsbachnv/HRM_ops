package push

import (
	"encoding/base64"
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

func TestTopic(t *testing.T) {
	for _, tag := range []string{"hello", "room-5", "room-1234"} {
		b, err := base64.RawURLEncoding.DecodeString(topic(tag))
		if err != nil || len(b) != 24 || len(topic(tag)) > 32 {
			t.Errorf("%s: Topic %q không hợp lệ với Apple", tag, topic(tag))
		}
	}
	if topic("room-1") == topic("room-2") || topic("") != "" {
		t.Error("Topic phải khác nhau giữa các phòng, nhãn trống thì bỏ")
	}
}
