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
		"02/01/2006 15:04:05", "02/01/2006 15:04", "2/1/2006 15:04", "02-01-2006 15:04", "2006-01-02", "02/01/2006"} {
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
	return out
}

// ExpectedAmount = khối lượng × đơn giá theo đơn vị giá.
func ExpectedAmount(netKg, price float64, unit string) float64 {
	if unit == "KG" {
		return math.Round(netKg * price)
	}
	return math.Round(netKg / 1000 * price)
}
