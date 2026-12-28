package sales

import (
	"testing"

	"hrm-ops/internal/platform"
)

func TestOrderCheck(t *testing.T) {
	today := platform.Today().Format("2006-01-02")
	mk := func(f func(*orderInput)) *orderInput {
		in := &orderInput{OutDate: today, CustomerID: 1, VehiclePlate: " 29h-123.45 ", Lines: []line{{Product: " Hạt  PP ", Bags: 40, BagKg: 25, UnitPrice: 18000}}}
		if f != nil {
			f(in)
		}
		return in
	}
	in := mk(nil)
	if _, err := in.check(); err != nil || in.Lines[0].Product != "Hạt PP" || in.VehiclePlate != "29H-123.45" {
		t.Fatalf("%v %+v", err, in)
	}
	if _, err := mk(func(i *orderInput) { i.Lines[0].Bags, i.Lines[0].BagKg, i.Lines[0].ExtraKg = 0, 0, 12.5 }).check(); err != nil {
		t.Error("chỉ có kg lẻ phải hợp lệ:", err)
	}
	for name, f := range map[string]func(*orderInput){
		"thiếu khách":       func(i *orderInput) { i.CustomerID = 0 },
		"thiếu dòng":        func(i *orderInput) { i.Lines = nil },
		"thiếu tên hàng":    func(i *orderInput) { i.Lines[0].Product = " " },
		"thiếu kg/bao":      func(i *orderInput) { i.Lines[0].BagKg = 0; i.Lines[0].ExtraKg = 5 },
		"không khối lượng":  func(i *orderInput) { i.Lines[0].Bags = 0 },
		"giá âm":            func(i *orderInput) { i.Lines[0].UnitPrice = -1 },
		"VAT sai":           func(i *orderInput) { i.VATPercent = 101 },
		"thu lẻ đồng":       func(i *orderInput) { i.PaidNow = 1.5; i.PaidMethod = "CASH" },
		"thu sai hình thức": func(i *orderInput) { i.PaidNow = 1000 },
		"ngày tương lai":    func(i *orderInput) { i.OutDate = platform.Today().AddDate(0, 0, 1).Format("2006-01-02") },
	} {
		if _, err := mk(f).check(); err == nil {
			t.Error(name, "phải báo lỗi")
		}
	}
}
