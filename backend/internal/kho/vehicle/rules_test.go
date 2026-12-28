package vehicle

import (
	"testing"
	"time"

	"hrm-ops/internal/platform"
)

func ptr[T any](v T) *T { return &v }

func TestNormalizePlate(t *testing.T) {
	cases := map[string]string{
		"29c 12345":   "29C-123.45", // xe tải: 5 số
		"29C12345":    "29C-123.45",
		"29C-12345":   "29C-123.45",
		"29C-123.45":  "29C-123.45",
		"51C123456":   "51C1-234.56", // có số sê-ri
		"51c1-23456":  "51C1-234.56",
		"30A1234":     "30A-1234", // biển cũ 4 số
		"51LD 12345":  "51LD-123.45",
		" 29c_12345 ": "29C-123.45",
	}
	for in, want := range cases {
		if got := NormalizePlate(in); got != want {
			t.Errorf("NormalizePlate(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestValidPlate(t *testing.T) {
	for _, ok := range []string{"29C-123.45", "51C1-234.56", "30A-1234", "51LD-123.45"} {
		if !ValidPlate(ok) {
			t.Errorf("%s phải hợp lệ", ok)
		}
	}
	for _, bad := range []string{"", "29C", "ABC-123.45", "29C-12.345", "29C123.45"} {
		if ValidPlate(bad) {
			t.Errorf("%s phải không hợp lệ", bad)
		}
	}
}

func TestParseNumberVN(t *testing.T) {
	cases := map[string]float64{
		"32.480":    32480,
		"1.803.700": 1803700,
		"21,5":      21.5,
		"1,234.5":   1234.5,
		"1.234,5":   1234.5,
		"3000000":   3000000,
		"32.480 kg": 32480,
		"150.000 đ": 150000,
		"-5":        -5,
	}
	for in, want := range cases {
		got, ok := ParseNumberVN(in)
		if !ok || got != want {
			t.Errorf("ParseNumberVN(%q) = %v,%v want %v", in, got, ok, want)
		}
	}
	if _, ok := ParseNumberVN("không rõ"); ok {
		t.Error("chuỗi không có số phải trả về false")
	}
}

func TestParseTimeVN(t *testing.T) {
	for _, s := range []string{"22/12/2026 08:30", "2026-12-22 08:30", "2026-12-22T08:30", "22/12/2026 08:30:15"} {
		tm, ok := ParseTimeVN(s)
		if !ok {
			t.Fatalf("không đọc được %q", s)
		}
		if tm.Location() != platform.VN || tm.Hour() != 8 || tm.Day() != 22 {
			t.Errorf("%q → %v", s, tm)
		}
	}
	if _, ok := ParseTimeVN("hôm qua"); ok {
		t.Error("chuỗi rác phải lỗi")
	}
}

func hasRule(is []Issue, field, rule string) *Issue {
	for i := range is {
		if is[i].Field == field && is[i].Rule == rule {
			return &is[i]
		}
	}
	return nil
}

func goodTicket(now time.Time) *Ticket {
	wt := now.Add(-2 * time.Hour)
	return &Ticket{TicketNo: ptr("PC-1"), WeighTime: &wt, VehiclePlate: ptr("29C-123.45"), GrossKg: ptr(32000.0), TareKg: ptr(12000.0),
		NetKg: ptr(20000.0), UnitPrice: ptr(150000.0), PriceUnit: "TON", Amount: ptr(3000000.0), PartnerID: ptr(int64(1))}
}

func TestCheckClean(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, platform.VN)
	if is := Check(goodTicket(now), now, 30); len(is) != 0 {
		t.Fatalf("phiếu đúng không được có cảnh báo: %+v", is)
	}
}

func TestCheckRules(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, platform.VN)
	tk := goodTicket(now)
	tk.TicketNo = nil
	tk.VehiclePlate = ptr("29C123")
	future := now.Add(2 * time.Hour)
	tk.WeighTime = &future
	tk.NetKg = ptr(19000.0)    // 32000-12000 ≠ 19000
	tk.Amount = ptr(5000000.0) // ≠ 19 tấn × 150.000
	is := Check(tk, now, 30)
	for _, c := range []struct {
		f, r string
		hard bool
	}{{"ticket_no", "REQUIRED", true}, {"vehicle_plate", "PLATE_FORMAT", true}, {"weigh_time", "FUTURE", true}, {"net_kg", "GROSS_MINUS_TARE", false}, {"amount", "AMOUNT", false}} {
		x := hasRule(is, c.f, c.r)
		if x == nil {
			t.Errorf("thiếu cảnh báo %s/%s", c.f, c.r)
		} else if x.Hard != c.hard {
			t.Errorf("%s/%s hard=%v want %v", c.f, c.r, x.Hard, c.hard)
		}
	}
	old := now.AddDate(0, 0, -45)
	tk2 := goodTicket(now)
	tk2.WeighTime = &old
	if hasRule(Check(tk2, now, 30), "weigh_time", "TOO_OLD") == nil {
		t.Error("phiếu quá 30 ngày phải cảnh báo")
	}
	tk3 := goodTicket(now)
	tk3.GrossKg, tk3.TareKg, tk3.NetKg = nil, nil, ptr(0.0)
	tk3.Amount = nil
	if x := hasRule(Check(tk3, now, 30), "net_kg", "POSITIVE"); x == nil || !x.Hard {
		t.Error("KL hàng = 0 phải là lỗi cứng")
	}
}

func TestAmountTolerance(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, platform.VN)
	tk := goodTicket(now)
	tk.Amount = ptr(3000900.0) // lệch 900đ < 1000 → chấp nhận (làm tròn trên phiếu)
	if hasRule(Check(tk, now, 30), "amount", "AMOUNT") != nil {
		t.Error("lệch nhỏ hơn ngưỡng không được cảnh báo")
	}
	if got := ExpectedAmount(20000, 150000, "TON"); got != 3000000 {
		t.Errorf("ExpectedAmount TON = %v", got)
	}
	if got := ExpectedAmount(20000, 150, "KG"); got != 3000000 {
		t.Errorf("ExpectedAmount KG = %v", got)
	}
}

func TestParseExtractAndToTicket(t *testing.T) {
	raw := []byte(`{
	  "ticket_no": {"value": "PC-261222-001", "confidence": 0.97},
	  "weigh_time": {"value": "22/12/2026 08:30", "confidence": 0.9},
	  "vehicle_plate": {"value": "29c 12345", "confidence": 0.8},
	  "driver_name": {"value": "  ", "confidence": 0.9},
	  "gross_kg": {"value": "32.000", "confidence": 0.95},
	  "tare_kg": {"value": "12.000", "confidence": 0.95},
	  "net_kg": {"value": null, "confidence": 0.9},
	  "unit_price": {"value": "150.000", "confidence": 1.7},
	  "amount": {"value": "ba triệu", "confidence": 0.9},
	  "price_unit": "TON"
	}`)
	x, err := ParseExtractJSON(raw, "claude-test")
	if err != nil {
		t.Fatal(err)
	}
	if x.Fields["driver_name"].Value != nil || x.Fields["driver_name"].Confidence != 0 {
		t.Error("giá trị rỗng phải thành null, tin cậy 0")
	}
	if x.Fields["unit_price"].Confidence != 1 {
		t.Error("tin cậy phải kẹp trong [0,1]")
	}
	tk, conf := ToTicket(x)
	if *tk.VehiclePlate != "29C-123.45" {
		t.Errorf("biển số chưa chuẩn hóa: %s", *tk.VehiclePlate)
	}
	if *tk.GrossKg != 32000 || *tk.TareKg != 12000 {
		t.Error("đọc số kiểu VN sai")
	}
	if tk.NetKg == nil || *tk.NetKg != 20000 || conf["net_kg"] <= 0 || conf["net_kg"] >= 0.9 {
		t.Errorf("thiếu KL hàng phải tự tính = tổng − bì với tin cậy thấp hơn: %v %v", tk.NetKg, conf["net_kg"])
	}
	if tk.Amount != nil || conf["amount"] != 0 {
		t.Error("số không đọc được phải bỏ trống, tin cậy 0")
	}
	if tk.WeighTime == nil || tk.WeighTime.Hour() != 8 {
		t.Error("đọc ngày giờ cân sai")
	}
	if _, err := ParseExtractJSON([]byte("không phải json"), "m"); err == nil {
		t.Error("JSON hỏng phải lỗi")
	}
}
