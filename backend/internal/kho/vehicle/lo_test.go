package vehicle

import (
	"testing"
	"time"

	"hrm-ops/internal/platform"
)

func near(a *float64, b float64) bool { return a != nil && *a > b-0.0001 && *a < b+0.0001 }

// 2.000 kg hàng, 20 lồ × 2,5 kg = 50 kg lồ, giá 12.000 đ/kg
func TestComputeLoPerUnit(t *testing.T) {
	tk := &Ticket{NetKg: ptr(2000.0), UnitPrice: ptr(12000.0), PriceUnit: "KG", LoCount: ptr(20.0), LoKgEach: ptr(2.5)}
	Compute(tk)
	if !near(tk.LoKg, 50) || !near(tk.NetAfterKg, 1950) {
		t.Fatalf("lo_kg=%v net_after=%v", *tk.LoKg, *tk.NetAfterKg)
	}
	if !near(tk.LoAmount, 600000) || !near(tk.AmountAfter, 23400000) {
		t.Fatalf("lo_amount=%v amount_after=%v", *tk.LoAmount, *tk.AmountAfter)
	}
}

// Thành tiền gốc in trên phiếu được giữ nguyên, sau trừ lồ = gốc − tiền lồ
func TestComputeKeepsPrintedAmount(t *testing.T) {
	tk := &Ticket{NetKg: ptr(20000.0), UnitPrice: ptr(150000.0), PriceUnit: "TON", Amount: ptr(3000500.0), LoKg: ptr(400.0)}
	Compute(tk)
	if !near(tk.LoAmount, 60000) || !near(tk.AmountAfter, 2940500) || !near(tk.NetAfterKg, 19600) {
		t.Fatalf("lo_amount=%v after=%v net_after=%v", *tk.LoAmount, *tk.AmountAfter, *tk.NetAfterKg)
	}
}

func TestComputeNoLoNoPrice(t *testing.T) {
	tk := &Ticket{NetKg: ptr(1000.0)}
	Compute(tk)
	if !near(tk.NetAfterKg, 1000) || tk.LoAmount != nil || tk.AmountAfter != nil {
		t.Fatalf("%+v", tk)
	}
}

func TestApplyPartner(t *testing.T) {
	p := &Partner{ID: 7, LoMode: "PER_UNIT", LoKgEach: ptr(3.0), UnitPrice: ptr(11000.0), PriceUnit: "KG"}
	tk := &Ticket{NetKg: ptr(1500.0), LoCount: ptr(10.0), PriceUnit: "TON"}
	ApplyPartner(tk, p)
	Compute(tk)
	if tk.PartnerID == nil || *tk.PartnerID != 7 || !near(tk.LoKg, 30) || tk.PriceUnit != "KG" || !near(tk.AmountAfter, 1470*11000) {
		t.Fatalf("%+v", tk)
	}
	// không ghi đè kg/lồ và đơn giá đã có trên phiếu
	tk2 := &Ticket{NetKg: ptr(1500.0), LoKgEach: ptr(2.0), UnitPrice: ptr(9000.0), PriceUnit: "KG"}
	ApplyPartner(tk2, p)
	if !near(tk2.LoKgEach, 2) || !near(tk2.UnitPrice, 9000) {
		t.Fatalf("%+v", tk2)
	}
	// trừ theo %
	tk3 := &Ticket{NetKg: ptr(2000.0)}
	ApplyPartner(tk3, &Partner{ID: 8, LoMode: "PERCENT", LoPercent: ptr(1.5)})
	if !near(tk3.LoKg, 30) {
		t.Fatalf("percent lo_kg=%v", tk3.LoKg)
	}
}

func TestCheckLoRules(t *testing.T) {
	now := time.Date(2026, 12, 22, 10, 0, 0, 0, platform.VN)
	tk := goodTicket(now)
	tk.LoKg = ptr(25000.0)
	if is := hasRule(Check(tk, now, 30), "lo_kg", "LO_TOO_BIG"); is == nil || !is.Hard {
		t.Fatal("trừ lồ lớn hơn KL hàng phải là lỗi cứng")
	}
	tk = goodTicket(now)
	tk.LoCount = ptr(-1.0)
	if hasRule(Check(tk, now, 30), "lo_kg", "LO_NEGATIVE") == nil {
		t.Fatal("số lồ âm")
	}
	tk = goodTicket(now)
	tk.PartnerID = nil
	if is := hasRule(Check(tk, now, 30), "partner_id", "PARTNER"); is == nil || is.Hard {
		t.Fatal("thiếu công ty là cảnh báo mềm")
	}
}
