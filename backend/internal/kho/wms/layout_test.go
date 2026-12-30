package wms

import (
	"strings"
	"testing"
)

func TestCheckLayout(t *testing.T) {
	kids := map[int64]childT{1: {"A01", 10.8, 1.1}, 2: {"A02", 10.8, 1.1}, 3: {Code: "NHAN"}}
	for _, c := range []struct {
		name string
		p    []placeT
		z    []zoneT
		bad  string
	}{
		{"sát lưng nhau", []placeT{{ID: 1, X: 0, Y: 0}, {ID: 2, X: 0, Y: 1.1}}, nil, ""},
		{"chồng", []placeT{{ID: 1, X: 0, Y: 0}, {ID: 2, X: 5, Y: 1}}, nil, "đè lên"},
		{"xoay dọc thì chạm", []placeT{{ID: 1, X: 0, Y: 0, R: true}, {ID: 2, X: 0, Y: 5}}, nil, "đè lên"},
		{"hai lần", []placeT{{ID: 1}, {ID: 1, Y: 9}}, nil, "hai lần"},
		{"không còn", []placeT{{ID: 9}}, nil, "không còn"},
		{"ngoài khung", []placeT{{ID: 1, X: 195}}, nil, "ngoài sơ đồ"},
		{"âm", []placeT{{ID: 1, X: -1}}, nil, "ngoài sơ đồ"},
		{"khu quá nhỏ", []placeT{{ID: 3, W: .4, H: 3}}, nil, "1 × 1"},
		{"kệ lấy cỡ thật, bỏ số gửi lên", []placeT{{ID: 1, W: .1, H: .1}, {ID: 3, X: 10, Y: 0, W: 2, H: 2}}, nil, "đè lên"},
		{"vùng được chồng kệ", []placeT{{ID: 1}}, []zoneT{{ID: "a", Kind: "ROOM", W: 30, H: 20}}, ""},
		{"vùng sai loại", nil, []zoneT{{ID: "a", Kind: "X", W: 3, H: 2}}, "không hợp lệ"},
		{"vùng ngoài", nil, []zoneT{{ID: "a", Kind: "DOCK", X: 199, W: 3, H: 2}}, "ngoài sơ đồ"},
	} {
		err := checkLayout(kids, c.p, c.z)
		if (c.bad == "") != (err == nil) || err != nil && !strings.Contains(err.Error(), c.bad) {
			t.Errorf("%s: %v", c.name, err)
		}
	}
}
