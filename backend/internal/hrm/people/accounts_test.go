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
