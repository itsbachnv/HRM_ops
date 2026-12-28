package vehicle

import (
	"testing"
)

// Phiếu thật “CÔNG TY TNHH MÔI TRƯỜNG NGÔI SAO XANH” (ảnh chụp xoay ngang): số có dấu phẩy ngăn nghìn,
// năm 2 chữ số, 2 giờ cân, biển số in liền, viết tay trừ 18 kg (380 → 362).
// JSON dưới đây là dạng mô hình trả về; mô hình có thể giữ nguyên định dạng in trên phiếu nên cố ý để "6,650".
const ngoiSaoXanhJSON = `{
 "ticket_no": {"value": "261222GD113007", "confidence": 0.95},
 "weigh_time": {"value": "22/12/26 08:07:00", "confidence": 0.9},
 "vehicle_plate": {"value": "99H00627", "confidence": 0.95},
 "driver_name": {"value": null, "confidence": 0},
 "customer": {"value": "CÔNG TY TNHH TÙNG PHÚC BẮC NINH", "confidence": 0.95},
 "goods_name": {"value": "Mếch LDPE dính băng dính", "confidence": 0.9},
 "gross_kg": {"value": "6,650", "confidence": 0.95},
 "tare_kg": {"value": "6,270", "confidence": 0.95},
 "net_kg": {"value": "380", "confidence": 0.95},
 "unit_price": {"value": null, "confidence": 0},
 "amount": {"value": null, "confidence": 0},
 "price_unit": "KG",
 "lo_count": {"value": null, "confidence": 0},
 "lo_kg": {"value": "18", "confidence": 0.7},
 "handwritten_note": {"value": "96-AP", "confidence": 0.5}
}`

func TestExtractNgoiSaoXanh(t *testing.T) {
	x, err := ParseExtractJSON([]byte(ngoiSaoXanhJSON), "test")
	if err != nil {
		t.Fatal(err)
	}
	if x.Note != "96-AP" {
		t.Fatalf("note=%q", x.Note)
	}
	tk, conf := ToTicket(x)
	Compute(tk)
	if tk.TicketNo == nil || *tk.TicketNo != "261222GD113007" {
		t.Fatalf("ticket_no=%v", tk.TicketNo)
	}
	if tk.WeighTime == nil || tk.WeighTime.Format("2006-01-02 15:04") != "2026-12-22 08:07" {
		t.Fatalf("weigh_time=%v", tk.WeighTime)
	}
	if tk.VehiclePlate == nil || *tk.VehiclePlate != "99H-006.27" || !ValidPlate(*tk.VehiclePlate) {
		t.Fatalf("plate=%v", *tk.VehiclePlate)
	}
	if !near(tk.GrossKg, 6650) || !near(tk.TareKg, 6270) || !near(tk.NetKg, 380) {
		t.Fatalf("gross=%v tare=%v net=%v", *tk.GrossKg, *tk.TareKg, *tk.NetKg)
	}
	if !near(tk.LoKg, 18) || !near(tk.NetAfterKg, 362) || conf["lo_kg"] != 0.7 {
		t.Fatalf("lo_kg=%v net_after=%v conf=%v", tk.LoKg, tk.NetAfterKg, conf["lo_kg"])
	}
	// đơn giá theo công ty: 5.000 đ/kg → gốc 1.900.000, tiền lồ 90.000, sau trừ 1.810.000
	ApplyPartner(tk, &Partner{ID: 1, LoMode: "PER_UNIT", UnitPrice: ptr(5000.0), PriceUnit: "KG"})
	Compute(tk)
	if !near(tk.LoKg, 18) || !near(tk.LoAmount, 90000) || !near(tk.AmountAfter, 1810000) {
		t.Fatalf("lo_kg=%v lo_amount=%v after=%v", *tk.LoKg, *tk.LoAmount, *tk.AmountAfter)
	}
}

func TestExtractLoCountWins(t *testing.T) {
	x, _ := ParseExtractJSON([]byte(`{"net_kg":{"value":"1.000","confidence":0.9},"lo_count":{"value":"10","confidence":0.8},"lo_kg":{"value":"25","confidence":0.6},"price_unit":"KG"}`), "t")
	tk, _ := ToTicket(x)
	if !near(tk.LoCount, 10) || tk.LoKg != nil {
		t.Fatalf("có số lồ thì không lấy kg trừ viết tay: count=%v kg=%v", tk.LoCount, tk.LoKg)
	}
}
