package platform

import "testing"

func TestUnaccent(t *testing.T) {
	if got := Unaccent("Nguyễn Văn Đức – Đội Bốc Xếp"); got != "nguyen van duc – doi boc xep" {
		t.Fatalf("%q", got)
	}
}

func TestRoundTo(t *testing.T) {
	for _, c := range []struct{ v, u, want float64 }{{7384615, 1000, 7385000}, {7384499, 1000, 7384000}, {1234.4, 0, 1234}, {1500, 1000, 2000}} {
		if got := RoundTo(c.v, c.u); got != c.want {
			t.Errorf("RoundTo(%v,%v) = %v want %v", c.v, c.u, got, c.want)
		}
	}
}

func TestValidPeriod(t *testing.T) {
	if p, err := ValidPeriod("2026-12"); err != nil || p.Month() != 12 || p.Day() != 1 || p.Location() != VN {
		t.Fatalf("%v %v", p, err)
	}
	for _, bad := range []string{"2026-13", "202612", "12/2026", ""} {
		if _, err := ValidPeriod(bad); err == nil {
			t.Errorf("%q phải lỗi", bad)
		}
	}
}
