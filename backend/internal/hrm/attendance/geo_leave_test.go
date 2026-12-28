package attendance

import (
	"math"
	"testing"
	"time"
)

func f(v float64) *float64 { return &v }

func TestHaversine(t *testing.T) {
	// 0,0048 độ kinh ở vĩ độ 21 ≈ 498 m
	d := Haversine(21.0287, 105.8523, 21.0287, 105.8475)
	if math.Abs(d-498) > 30 {
		t.Fatalf("khoảng cách = %.0f m", d)
	}
	if Haversine(10, 106, 10, 106) != 0 {
		t.Fatal("cùng điểm phải = 0")
	}
}

func TestEvalGeo(t *testing.T) {
	sites := []Site{{ID: 1, Name: "Kho A", Lat: 21.0, Lng: 105.8, RadiusM: 200}, {ID: 2, Name: "Kho B", Lat: 21.1, Lng: 105.9, RadiusM: 300}}
	if r := EvalGeo(GeoIn{}, nil); r.Status != "" {
		t.Fatal("chưa khai báo điểm thì không kiểm tra")
	}
	if r := EvalGeo(GeoIn{}, sites); r.Status != "NO_GPS" {
		t.Fatal("không có tọa độ → NO_GPS")
	}
	// cách Kho A ~111 m (0.001 độ vĩ)
	if r := EvalGeo(GeoIn{Lat: f(21.001), Lng: f(105.8)}, sites); r.Status != "OK" || r.Site != "Kho A" || *r.DistM < 100 || *r.DistM > 120 {
		t.Fatalf("trong vùng Kho A: %+v", r)
	}
	// cách Kho A ~333 m: ngoài vùng, nhưng sai số GPS 150 m (tính tối đa 100) → vẫn ngoài (333-100 > 200)
	if r := EvalGeo(GeoIn{Lat: f(21.003), Lng: f(105.8), Acc: f(150)}, sites); r.Status != "OUTSIDE" || r.Site != "Kho A" {
		t.Fatalf("ngoài vùng: %+v", r)
	}
	// cách ~244 m, sai số 60 m → được chấp nhận
	if r := EvalGeo(GeoIn{Lat: f(21.0022), Lng: f(105.8), Acc: f(60)}, sites); r.Status != "OK" {
		t.Fatalf("sai số GPS phải được trừ: %+v", r)
	}
	// gần Kho B hơn
	if r := EvalGeo(GeoIn{Lat: f(21.1005), Lng: f(105.9)}, sites); r.Status != "OK" || r.Site != "Kho B" {
		t.Fatalf("chọn điểm gần: %+v", r)
	}
	if r := EvalGeo(GeoIn{Lat: f(200), Lng: f(105)}, sites); r.Status != "NO_GPS" {
		t.Fatal("tọa độ rác → NO_GPS")
	}
}

func d(y, m, dd int) *time.Time {
	t := time.Date(y, time.Month(m), dd, 0, 0, 0, 0, time.UTC)
	return &t
}

func TestLeaveEntitlement(t *testing.T) {
	cases := []struct {
		name        string
		join, leave *time.Time
		want        float64
	}{
		{"không rõ ngày vào", nil, nil, 12},
		{"đủ năm, chưa đủ 5 năm", d(2023, 3, 1), nil, 12},
		{"đủ 5 năm trong năm", d(2021, 6, 1), nil, 13},
		{"chưa tới ngày tròn 5 năm vẫn tính tới 31/12", d(2021, 12, 31), nil, 13},
		{"11 năm → +2", d(2015, 1, 1), nil, 14},
		{"vào tháng 7 → 6/12", d(2026, 7, 10), nil, 6},
		{"vào tháng 12 → 1/12 = 1", d(2026, 12, 1), nil, 1},
		{"vào năm sau", d(2027, 1, 1), nil, 0},
		{"nghỉ việc tháng 3", d(2020, 1, 1), d(2026, 3, 15), 3.5}, // 13 ngày × 3/12 = 3,25 → làm tròn 0,5,
		{"đã nghỉ năm trước", d(2020, 1, 1), d(2025, 5, 1), 0},
	}
	for _, c := range cases {
		if got := LeaveEntitlement(c.join, c.leave, 2026, 12, 5); got != c.want {
			t.Errorf("%s: %v, want %v", c.name, got, c.want)
		}
	}
	if got := LeaveEntitlement(d(2010, 1, 1), nil, 2026, 12, 0); got != 12 {
		t.Errorf("tắt thâm niên: %v", got)
	}
}
