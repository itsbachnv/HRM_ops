package payroll

import "testing"

func params() Params {
	return Params{StdDays: 26, StdHours: 8, OTRateNormal: 1.5, OTRateWeekend: 2, InsRate: 0.105, InsTypes: ParseTypes("OFFICIAL"), RoundTo: 1000}
}

func TestMonthlyOfficial(t *testing.T) {
	// 8.000.000/26 × 24 công = 7.384.615 → 7.385.000; OT: 8tr/26/8 = 38.461,5/giờ × 4h × 1,5 = 230.769 → 231.000
	// BH: 5.000.000 × 10,5% = 525.000; phụ cấp 730.000; tạm ứng 1.000.000
	l := Calculate(Input{EmpType: "OFFICIAL", SalaryType: "MONTH", BaseSalary: 8000000, InsuranceSalary: 5000000, WorkDays: 24,
		OTNormalHours: 4, Allowance: 730000, Advance: 1000000}, params())
	if l.SalaryByWork != 7385000 || l.OTAmount != 231000 || l.Insurance != 525000 {
		t.Fatalf("got %+v", l)
	}
	if want := 7385000.0 + 231000 + 730000 - 525000 - 1000000; l.Net != want {
		t.Fatalf("net = %v want %v", l.Net, want)
	}
	if len(l.Steps) < 3 {
		t.Fatal("phải có diễn giải từng bước")
	}
}

func TestDailyLoaderNoInsurance(t *testing.T) {
	// Bốc xếp lương ngày: 300.000 × 20 công, OT Chủ nhật 3h × (300.000/8) × 2 = 225.000, tiền bốc xếp 1.200.000, không BH
	l := Calculate(Input{EmpType: "LOADER", SalaryType: "DAY", BaseSalary: 300000, WorkDays: 20, OTWeekendHours: 3, Loading: 1200000}, params())
	if l.SalaryByWork != 6000000 || l.OTAmount != 225000 || l.Insurance != 0 || l.Loading != 1200000 {
		t.Fatalf("got %+v", l)
	}
	if l.Net != 6000000+225000+1200000 {
		t.Fatalf("net = %v", l.Net)
	}
}

func TestInsuranceFallbackAndDefaults(t *testing.T) {
	p := params()
	p.StdDays, p.StdHours = 0, 0 // thiếu tham số → mặc định 26/8
	l := Calculate(Input{EmpType: "OFFICIAL", SalaryType: "MONTH", BaseSalary: 10400000, WorkDays: 26}, p)
	if l.SalaryByWork != 10400000 {
		t.Fatalf("đủ công phải bằng lương tháng: %v", l.SalaryByWork)
	}
	if l.Insurance != 1092000 { // chưa khai lương BH → lấy lương cơ bản
		t.Fatalf("BH = %v", l.Insurance)
	}
	if l.HourRate != 50000 {
		t.Fatalf("đơn giá giờ = %v", l.HourRate)
	}
}

func TestParseTypes(t *testing.T) {
	m := ParseTypes(" official, seasonal ,,")
	if !m["OFFICIAL"] || !m["SEASONAL"] || len(m) != 2 {
		t.Fatalf("%v", m)
	}
}
