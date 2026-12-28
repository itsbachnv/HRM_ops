// Package payroll: 16xx lương nháp.
package payroll

import (
	"math"
	"strings"
)

// Params là tham số lương (1601).
type Params struct {
	StdDays       float64
	StdHours      float64
	OTRateNormal  float64
	OTRateWeekend float64
	InsRate       float64
	InsTypes      map[string]bool
	RoundTo       float64
}

// DefaultParams giá trị mặc định khi thiếu tham số.
func DefaultParams() Params {
	return Params{StdDays: 26, StdHours: 8, OTRateNormal: 1.5, OTRateWeekend: 2, InsRate: 0, InsTypes: map[string]bool{"OFFICIAL": true}, RoundTo: 1000}
}

func ParseTypes(s string) map[string]bool {
	m := map[string]bool{}
	for _, t := range strings.Split(s, ",") {
		if t = strings.TrimSpace(strings.ToUpper(t)); t != "" {
			m[t] = true
		}
	}
	return m
}

// Input dữ liệu một nhân viên trong kỳ.
type Input struct {
	EmpType         string
	SalaryType      string // MONTH | DAY
	BaseSalary      float64
	InsuranceSalary float64
	WorkDays        float64
	OTNormalHours   float64
	OTWeekendHours  float64
	Allowance       float64
	Loading         float64
	Advance         float64
	OtherDeduction  float64
}

// Line kết quả.
type Line struct {
	SalaryByWork float64          `json:"salary_by_work"`
	HourRate     float64          `json:"hour_rate"`
	OTAmount     float64          `json:"ot_amount"`
	Allowance    float64          `json:"allowance"`
	Loading      float64          `json:"loading_amount"`
	Insurance    float64          `json:"insurance"`
	Deduction    float64          `json:"deduction"`
	Net          float64          `json:"net_amount"`
	Steps        []map[string]any `json:"steps"`
}

func round(v, unit float64) float64 {
	if unit <= 0 {
		unit = 1
	}
	return math.Round(v/unit) * unit
}

// Calculate tính lương nháp theo công thức mục 7.7 của tài liệu thiết kế.
func Calculate(in Input, p Params) Line {
	if p.StdDays <= 0 {
		p.StdDays = 26
	}
	if p.StdHours <= 0 {
		p.StdHours = 8
	}
	var l Line
	var dayRate float64
	if in.SalaryType == "DAY" {
		dayRate = in.BaseSalary
		l.SalaryByWork = dayRate * in.WorkDays
		l.Steps = append(l.Steps, map[string]any{"name": "Lương theo công", "formula": "đơn giá ngày × số công", "value": l.SalaryByWork})
	} else {
		dayRate = in.BaseSalary / p.StdDays
		l.SalaryByWork = dayRate * in.WorkDays
		l.Steps = append(l.Steps, map[string]any{"name": "Lương theo công", "formula": "lương tháng / ngày công chuẩn × số công", "value": l.SalaryByWork})
	}
	l.HourRate = dayRate / p.StdHours
	l.OTAmount = l.HourRate*in.OTNormalHours*p.OTRateNormal + l.HourRate*in.OTWeekendHours*p.OTRateWeekend
	l.Steps = append(l.Steps, map[string]any{"name": "Tiền OT", "formula": "đơn giá giờ × giờ OT × hệ số", "value": l.OTAmount})
	l.Allowance = in.Allowance
	l.Loading = in.Loading
	if p.InsTypes[in.EmpType] {
		base := in.InsuranceSalary
		if base <= 0 && in.SalaryType != "DAY" {
			base = in.BaseSalary
		}
		l.Insurance = base * p.InsRate
		l.Steps = append(l.Steps, map[string]any{"name": "Bảo hiểm", "formula": "lương đóng BH × tỷ lệ", "value": l.Insurance})
	}
	l.Deduction = in.Advance + in.OtherDeduction
	l.SalaryByWork = round(l.SalaryByWork, p.RoundTo)
	l.OTAmount = round(l.OTAmount, p.RoundTo)
	l.Insurance = round(l.Insurance, p.RoundTo)
	l.HourRate = math.Round(l.HourRate)
	l.Net = l.SalaryByWork + l.OTAmount + l.Allowance + l.Loading - l.Insurance - l.Deduction
	l.Steps = append(l.Steps, map[string]any{"name": "Thực lĩnh (nháp)", "formula": "lương công + OT + phụ cấp + bốc xếp − BH − khấu trừ", "value": l.Net})
	return l
}
