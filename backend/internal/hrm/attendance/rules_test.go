package attendance

import (
	"testing"
	"time"
)

func TestWorkValue(t *testing.T) {
	cases := []struct {
		st           string
		shift, leave float64
		want         float64
	}{
		{"PRESENT", 1, 1, 1}, {"PRESENT", 0, 1, 1}, {"PRESENT", 1.5, 1, 1.5},
		{"HALF", 1, 1, 0.5}, {"HALF", 0, 1, 0.5},
		{"LEAVE", 1, 1, 1}, {"LEAVE", 1, 0, 0},
		{"ABSENT", 1, 1, 0}, {"???", 1, 1, 0},
	}
	for _, c := range cases {
		if got := WorkValue(c.st, c.shift, c.leave); got != c.want {
			t.Errorf("WorkValue(%s,%v,%v) = %v want %v", c.st, c.shift, c.leave, got, c.want)
		}
	}
}

func TestOTFromCheckout(t *testing.T) {
	end := time.Date(2026, 12, 22, 17, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		min  int
		want float64
	}{{-30, 0}, {0, 0}, {29, 0}, {30, 0.5}, {59, 0.5}, {60, 1}, {95, 1.5}, {150, 2.5}} {
		if got := OTFromCheckout(end, end.Add(time.Duration(c.min)*time.Minute)); got != c.want {
			t.Errorf("OT sau %d phút = %v want %v", c.min, got, c.want)
		}
	}
}

func TestSymbol(t *testing.T) {
	for _, c := range []struct {
		st   string
		wv   float64
		want string
	}{{"PRESENT", 1, "X"}, {"PRESENT", 0.5, "/"}, {"HALF", 0.5, "/"}, {"ABSENT", 0, "V"}, {"LEAVE", 1, "P"}, {"", 0, ""}} {
		if got := Symbol(c.st, c.wv); got != c.want {
			t.Errorf("Symbol(%s,%v) = %q want %q", c.st, c.wv, got, c.want)
		}
	}
}
