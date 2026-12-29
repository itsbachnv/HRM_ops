package auth

import (
	"reflect"
	"testing"
)

func TestCleanQuick(t *testing.T) {
	got, err := cleanQuick([]string{"1201", "1108", "1201"})
	if err != nil || !reflect.DeepEqual(got, []string{"1201", "1108"}) {
		t.Fatalf("giữ thứ tự, bỏ trùng: %v %v", got, err)
	}
	if got, err := cleanQuick([]string{}); err != nil || got != nil {
		t.Fatalf("rỗng phải là mặc định (nil): %v %v", got, err)
	}
	for _, bad := range [][]string{{"abc"}, {"12011"}, {"1", "2"}, {"1101", "1102", "1103", "1104", "1105", "1106", "1107", "1108", "1109"}} {
		if _, err := cleanQuick(bad); err == nil {
			t.Fatalf("phải từ chối %v", bad)
		}
	}
}
