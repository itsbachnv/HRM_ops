package system

import (
	"reflect"
	"testing"
)

func TestParseMobileTabs(t *testing.T) {
	got, err := parseMobileTabs(" 2101, 1303,,2101 ,1101")
	if err != nil || !reflect.DeepEqual(got, []string{"2101", "1303", "1101"}) {
		t.Fatalf("giữ thứ tự, bỏ trùng và khoảng trắng: %v %v", got, err)
	}
	for _, bad := range []string{"", " , ", "abc", "21011", "2101;1303", "1101,1102,1103,1104,1105,1106,1107,1108,1201"} {
		if _, err := parseMobileTabs(bad); err == nil {
			t.Fatalf("phải từ chối %q", bad)
		}
	}
}

func TestCheckFileDays(t *testing.T) {
	for _, ok := range []string{"0", "32", " 365 "} {
		if err := checkFileDays(ok); err != nil {
			t.Fatalf("phải nhận %q: %v", ok, err)
		}
	}
	for _, bad := range []string{"", "3", "31", "-1", "abc", "1.5"} {
		if checkFileDays(bad) == nil {
			t.Fatalf("phải từ chối %q", bad)
		}
	}
}
