package people

import (
	"regexp"
	"testing"
)

func TestTempPassword(t *testing.T) {
	re := regexp.MustCompile(`^[a-hjkmnp-z]{6}[2-9]{4}$`)
	seen := map[string]bool{}
	for i := 0; i < 200; i++ {
		p, err := tempPassword()
		if err != nil || !re.MatchString(p) || seen[p] {
			t.Fatalf("mật khẩu tạm không đạt: %q %v", p, err)
		}
		seen[p] = true
	}
}

func TestUsernameOf(t *testing.T) {
	for name, want := range map[string]string{
		"Tran Anh": "anhtr", "nguyen van bach": "bachnv", "Nguyễn Văn Bách": "bachnv", "Trần Văn Quản": "quantv",
		"Đỗ Thị Ánh Đào": "daodta", "  Lê   An ": "anle", "An": "an", "Nguye\u0302\u0303n Va\u0306n Ba\u0301ch": "bachnv", "Nguyễn Văn A.": "anv", "李": "", "": "",
	} {
		if got := usernameOf(name); got != want {
			t.Errorf("usernameOf(%q) = %q, muốn %q", name, got, want)
		}
	}
}
