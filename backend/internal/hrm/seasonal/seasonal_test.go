package seasonal

import (
	"reflect"
	"testing"
)

func TestDayStatus(t *testing.T) {
	f := func(v float64) *float64 { return &v }
	for _, c := range []struct {
		it   dayItem
		want string
		bad  bool
	}{
		{dayItem{WorkValue: f(1), Kg: 350.5, OTHours: 2}, "PRESENT", false},
		{dayItem{WorkValue: f(0.5)}, "HALF", false},
		{dayItem{WorkValue: f(0)}, "ABSENT", false},
		{dayItem{}, "", false},
		{dayItem{WorkValue: f(0), Kg: 10}, "", true},
		{dayItem{Kg: 10}, "", true},
		{dayItem{WorkValue: f(2)}, "", true},
		{dayItem{WorkValue: f(1), Kg: -1}, "", true},
		{dayItem{WorkValue: f(1), OTHours: 17}, "", true},
	} {
		got, err := c.it.status()
		if got != c.want || (err != nil) != c.bad {
			t.Errorf("%+v → %q, %v", c.it, got, err)
		}
	}
}

func TestCleanNames(t *testing.T) {
	if got := CleanNames([]string{"  Nguyễn  Văn A ", "", "Trần B"}); !reflect.DeepEqual(got, []string{"Nguyễn Văn A", "Trần B"}) {
		t.Error(got)
	}
}
