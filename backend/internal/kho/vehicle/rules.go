package vehicle

import (
	"math"
	"regexp"
	"strconv"
	"strings"
	"time"

	"hrm-ops/internal/platform"
)

// Issue là một vi phạm quy tắc trên phiếu.
type Issue struct {
	Field   string `json:"field"`
	Rule    string `json:"rule"`
	Message string `json:"message"`
	Hard    bool   `json:"hard"` // lỗi cứng: phải sửa mới xác nhận được
}

// Ticket là dữ liệu phiếu cân (giá trị đã chuẩn hóa).
type Ticket struct {
	TicketNo     *string    `json:"ticket_no"`
	WeighTime    *time.Time `json:"weigh_time"`
	VehiclePlate *string    `json:"vehicle_plate"`
	DriverName   *string    `json:"driver_name"`
	Customer     *string    `json:"customer"`
	GoodsName    *string    `json:"goods_name"`
	GrossKg      *float64   `json:"gross_kg"`
	TareKg       *float64   `json:"tare_kg"`
	NetKg        *float64   `json:"net_kg"`
	UnitPrice    *float64   `json:"unit_price"`
	PriceUnit    string     `json:"price_unit"` // KG | TON
	Amount       *float64   `json:"amount"`
	// Công ty & trừ lồ
	PartnerID *int64   `json:"partner_id"`
	LoCount   *float64 `json:"lo_count"`   // số lồ
	LoKgEach  *float64 `json:"lo_kg_each"` // kg / lồ
	LoKg      *float64 `json:"lo_kg"`      // tổng kg trừ lồ
	// Tính ra (chỉ đọc)
	NetAfterKg  *float64 `json:"net_after_kg"`
	LoAmount    *float64 `json:"lo_amount"`
	AmountAfter *float64 `json:"amount_after"`
}

// Partner là mặc định trừ lồ / đơn giá của một công ty.
type Partner struct {
	ID        int64    `json:"id"`
	Code      string   `json:"code"`
	Name      string   `json:"name"`
	LoMode    string   `json:"lo_mode"` // PER_UNIT | PERCENT | NONE
	LoKgEach  *float64 `json:"lo_kg_each"`
	LoPercent *float64 `json:"lo_percent"`
	UnitPrice *float64 `json:"unit_price"`
	PriceUnit string   `json:"price_unit"`
}

// ApplyPartner điền mặc định của công ty vào chỗ phiếu còn trống (không ghi đè số đã có).
func ApplyPartner(t *Ticket, p *Partner) {
	if p == nil {
		return
	}
	id := p.ID
	t.PartnerID = &id
	switch p.LoMode {
	case "PER_UNIT":
		if t.LoKgEach == nil && p.LoKgEach != nil {
			v := *p.LoKgEach
			t.LoKgEach = &v
		}
	case "PERCENT":
		if t.LoKg == nil && t.LoCount == nil && p.LoPercent != nil && t.NetKg != nil {
			v := math.Round(*t.NetKg**p.LoPercent/100*1000) / 1000
			t.LoKg = &v
		}
	}
	if t.UnitPrice == nil && p.UnitPrice != nil {
		v := *p.UnitPrice
		t.UnitPrice = &v
		if p.PriceUnit == "KG" || p.PriceUnit == "TON" {
			t.PriceUnit = p.PriceUnit
		}
	}
}

// Compute tính trừ lồ và thành tiền:
//
//	lo_kg        = số lồ × kg/lồ (nếu có đủ), ngược lại giữ số nhập tay
//	net_after_kg = KL hàng − lo_kg
//	amount (gốc) = số in trên phiếu; trống thì = KL hàng × đơn giá
//	lo_amount    = lo_kg × đơn giá
//	amount_after = amount − lo_amount
func Compute(t *Ticket) {
	if t.LoCount != nil && t.LoKgEach != nil {
		v := math.Round(*t.LoCount**t.LoKgEach*1000) / 1000
		t.LoKg = &v
	}
	t.NetAfterKg, t.LoAmount, t.AmountAfter = nil, nil, nil
	if t.NetKg == nil {
		return
	}
	lo := 0.0
	if t.LoKg != nil {
		lo = *t.LoKg
	}
	na := math.Round((*t.NetKg-lo)*1000) / 1000
	t.NetAfterKg = &na
	if t.UnitPrice == nil {
		return
	}
	gross := ExpectedAmount(*t.NetKg, *t.UnitPrice, t.PriceUnit)
	if t.Amount != nil {
		gross = *t.Amount
	}
	la := ExpectedAmount(lo, *t.UnitPrice, t.PriceUnit)
	after := gross - la
	t.LoAmount, t.AmountAfter = &la, &after
}

var Fields = []string{"ticket_no", "weigh_time", "vehicle_plate", "driver_name", "customer", "goods_name",
	"gross_kg", "tare_kg", "net_kg", "unit_price", "amount"}

var rePlate = regexp.MustCompile(`^\d{2}[A-Z]{1,2}\d?-(\d{3}\.\d{2}|\d{4,5})$`)

// NormalizePlate chuẩn hóa biển số: viết hoa, bỏ khoảng trắng, thêm dấu - và . nếu thiếu.
func NormalizePlate(s string) string {
	s = strings.ToUpper(strings.Join(strings.Fields(s), ""))
	s = strings.ReplaceAll(s, "_", "-")
	if !strings.Contains(s, "-") {
		// 51C12345 -> 51C-123.45 ; 51C123456 -> 51C1-234.56 ; 51C1234 -> 51C-1234
		raw := strings.ReplaceAll(s, ".", "")
		for _, re := range []*regexp.Regexp{rePlate5, rePlateSeries5, rePlate4} {
			if m := re.FindStringSubmatch(raw); m != nil {
				s = m[1] + "-" + m[2]
				break
			}
		}
	}
	if m := rePlateTail.FindStringSubmatch(s); m != nil {
		s = m[1] + m[2] + "." + m[3]
	}
	return s
}

var (
	rePlate5       = regexp.MustCompile(`^(\d{2}[A-Z]{1,2})(\d{5})$`)
	rePlateSeries5 = regexp.MustCompile(`^(\d{2}[A-Z]{1,2}\d)(\d{5})$`)
	rePlate4       = regexp.MustCompile(`^(\d{2}[A-Z]{1,2}\d?)(\d{4})$`)
	rePlateTail    = regexp.MustCompile(`^(\d{2}[A-Z]{1,2}\d?-)(\d{3})(\d{2})$`)
)

func ValidPlate(s string) bool { return rePlate.MatchString(s) }

// ParseNumberVN đọc số kiểu Việt Nam/quốc tế: "32.480" = 32480, "1.803.700" = 1803700, "21,5" = 21.5, "1,234.5" = 1234.5.
func ParseNumberVN(s string) (float64, bool) {
	var b strings.Builder
	for _, r := range s {
		if (r >= '0' && r <= '9') || r == '.' || r == ',' || r == '-' {
			b.WriteRune(r)
		}
	}
	t := b.String()
	if t == "" || t == "-" {
		return 0, false
	}
	hasDot, hasComma := strings.Contains(t, "."), strings.Contains(t, ",")
	switch {
	case hasDot && hasComma:
		if strings.LastIndex(t, ".") > strings.LastIndex(t, ",") {
			t = strings.ReplaceAll(t, ",", "")
		} else {
			t = strings.ReplaceAll(strings.ReplaceAll(t, ".", ""), ",", ".")
		}
	case hasDot:
		t = fixSingleSep(t, ".")
	case hasComma:
		t = fixSingleSep(t, ",")
	}
	v, err := strconv.ParseFloat(t, 64)
	return v, err == nil
}

func fixSingleSep(t, sep string) string {
	parts := strings.Split(t, sep)
	if len(parts) > 2 || len(parts[len(parts)-1]) == 3 {
		return strings.ReplaceAll(t, sep, "") // phân cách hàng nghìn
	}
	return strings.ReplaceAll(t, sep, ".")
}

// ParseTimeVN đọc ngày giờ theo giờ VN.
func ParseTimeVN(s string) (*time.Time, bool) {
	s = strings.TrimSpace(s)
	for _, l := range []string{time.RFC3339, "2006-01-02T15:04:05", "2006-01-02T15:04", "2006-01-02 15:04:05", "2006-01-02 15:04",
		"02/01/2006 15:04:05", "02/01/2006 15:04", "02/01/06 15:04:05", "02/01/06 15:04", "2/1/06 15:04", "2006-01-02T15:04:05Z07:00", "2/1/2006 15:04", "02-01-2006 15:04", "2006-01-02", "02/01/2006"} {
		if t, err := time.ParseInLocation(l, s, platform.VN); err == nil {
			return &t, true
		}
	}
	return nil, false
}

// Check kiểm tra quy tắc nghiệp vụ trên phiếu. now và maxAgeDays để kiểm tra ngày cân.
func Check(t *Ticket, now time.Time, maxAgeDays int) []Issue {
	var out []Issue
	if t.TicketNo == nil || strings.TrimSpace(*t.TicketNo) == "" {
		out = append(out, Issue{Field: "ticket_no", Rule: "REQUIRED", Message: "Thiếu mã phiếu cân", Hard: true})
	}
	if t.WeighTime == nil {
		out = append(out, Issue{Field: "weigh_time", Rule: "REQUIRED", Message: "Thiếu ngày giờ cân"})
	} else {
		if t.WeighTime.After(now.Add(10 * time.Minute)) {
			out = append(out, Issue{Field: "weigh_time", Rule: "FUTURE", Message: "Ngày giờ cân ở tương lai", Hard: true})
		}
		if maxAgeDays > 0 && t.WeighTime.Before(now.AddDate(0, 0, -maxAgeDays)) {
			out = append(out, Issue{Field: "weigh_time", Rule: "TOO_OLD", Message: "Phiếu cân quá " + strconv.Itoa(maxAgeDays) + " ngày"})
		}
	}
	if t.VehiclePlate == nil || *t.VehiclePlate == "" {
		out = append(out, Issue{Field: "vehicle_plate", Rule: "REQUIRED", Message: "Thiếu biển số", Hard: true})
	} else if !ValidPlate(*t.VehiclePlate) {
		out = append(out, Issue{Field: "vehicle_plate", Rule: "PLATE_FORMAT", Message: "Biển số sai định dạng (vd 51C-123.45)", Hard: true})
	}
	if t.GrossKg != nil && t.TareKg != nil && t.NetKg != nil {
		if math.Abs(*t.GrossKg-*t.TareKg-*t.NetKg) > 1 {
			out = append(out, Issue{Field: "net_kg", Rule: "GROSS_MINUS_TARE", Message: "Tổng − bì ≠ khối lượng hàng"})
		}
	}
	if t.NetKg == nil {
		out = append(out, Issue{Field: "net_kg", Rule: "REQUIRED", Message: "Thiếu khối lượng hàng"})
	} else if *t.NetKg <= 0 {
		out = append(out, Issue{Field: "net_kg", Rule: "POSITIVE", Message: "Khối lượng hàng phải lớn hơn 0", Hard: true})
	}
	if t.NetKg != nil && t.UnitPrice != nil && t.Amount != nil {
		qty := *t.NetKg
		if t.PriceUnit != "KG" {
			qty = qty / 1000
		}
		exp := qty * *t.UnitPrice
		if math.Abs(exp-*t.Amount) > math.Max(1000, exp*0.005) {
			out = append(out, Issue{Field: "amount", Rule: "AMOUNT", Message: "Thành tiền ≠ khối lượng × đơn giá"})
		}
	}
	if t.PartnerID == nil {
		out = append(out, Issue{Field: "partner_id", Rule: "PARTNER", Message: "Chưa chọn công ty — cần có để lên bảng kê hạch toán"})
	}
	if (t.LoCount != nil && *t.LoCount < 0) || (t.LoKgEach != nil && *t.LoKgEach < 0) || (t.LoKg != nil && *t.LoKg < 0) {
		out = append(out, Issue{Field: "lo_kg", Rule: "LO_NEGATIVE", Message: "Số lồ / kg trừ lồ không được âm", Hard: true})
	}
	if t.LoKg != nil && t.NetKg != nil && *t.LoKg >= *t.NetKg && *t.NetKg > 0 {
		out = append(out, Issue{Field: "lo_kg", Rule: "LO_TOO_BIG", Message: "Trừ lồ ≥ khối lượng hàng", Hard: true})
	}
	if t.LoCount != nil && *t.LoCount > 0 && t.LoKgEach == nil && t.LoKg == nil {
		out = append(out, Issue{Field: "lo_kg", Rule: "LO_KG_EACH", Message: "Có số lồ nhưng chưa có kg/lồ"})
	}
	return out
}

// ExpectedAmount = khối lượng × đơn giá theo đơn vị giá.
func ExpectedAmount(netKg, price float64, unit string) float64 {
	if unit == "KG" {
		return math.Round(netKg * price)
	}
	return math.Round(netKg / 1000 * price)
}
