package wms

import (
	"fmt"
	"math"
	"strings"
	"testing"
	"time"
)

// Các con số lấy nguyên từ mục "Ví dụ minh họa" của đặc tả WMS bên nfactory-web.

var today = time.Date(2026, 12, 9, 0, 0, 0, 0, time.UTC)
var block = modes{"BLOCK", "BLOCK", "BLOCK", "BLOCK", "WARN", "SUPPLIER"}

func ymd(y, m, d int) time.Time  { return time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC) }
func ptr(t time.Time) *time.Time { return &t }
func near(a, b float64) bool     { return math.Abs(a-b) < 1e-6 }
func kinds(ps []problem) (s string) {
	for _, p := range ps {
		s += p.Kind + " "
	}
	return strings.TrimSpace(s)
}

// mkRack dựng kho 1 › kệ 2 với các ô id = 100*khoang + tầng.
func mkRack(kind string, sections, levels, slots int, cap float64) *space {
	us := []*unitT{{ID: 1, Kind: "ROOT", Code: "K", Active: true}, {ID: 2, Parent: 1, Kind: "RACK", RackKind: kind, Code: "K01", Cap: cap * float64(sections*levels), Active: true}}
	for c := 1; c <= sections; c++ {
		for l := 1; l <= levels; l++ {
			us = append(us, &unitT{ID: int64(100*c + l), Parent: 2, Kind: "CELL", Code: fmt.Sprintf("K01-%02d-%d", c, l), Slots: slots, Section: c, Level: l, Cap: cap, Active: true})
		}
	}
	return newSpace(us)
}

func TestPutawayRack(t *testing.T) { // Goods Receipts 7.1
	s := mkRack("PALLET", 2, 1, 4, 2)
	a, b := &itemT{ID: 1, Volume: 0.01, Policy: "FIFO"}, &itemT{ID: 2, Volume: 0.01}
	s.add(101, stockT{Item: a, Qty: 20, LotNo: "L-01", Slot: 1})
	s.add(101, stockT{Item: b, Qty: 50, Slot: 2})
	for _, c := range []struct {
		lot  string
		qty  float64
		unit int64
		slot int
		bad  string
	}{{"l-01", 25, 101, 1, ""}, {"L-02", 40, 101, 3, ""}, {"L-03", 90, 201, 1, "SLOT"}} {
		x := stockT{Item: a, Qty: c.qty, LotNo: c.lot}
		u, slot := s.putaway(s.leaves(2, false), x, block, 0)
		if u == nil || u.ID != c.unit || slot != c.slot {
			t.Fatalf("%s: %v chỗ %d", c.lot, u, slot)
		}
		if k := kinds(s.try(u, x, slot)); k != c.bad {
			t.Errorf("%s: %q", c.lot, k)
		}
		x.Slot = slot
		s.add(u.ID, x)
	}
	if u, _ := s.putaway(s.leaves(1, false), stockT{Item: a, Qty: 500}, block, 0); u != nil {
		t.Error("không được xếp vượt sức chứa cả ô")
	}
}

func TestSaveCheck(t *testing.T) { // Goods Receipts 7.2 và R40, R41
	c := &itemT{ID: 3, Code: "C", Volume: 0.01, Weight: 10}
	s := mkRack("PALLET", 1, 1, 4, 2)
	line := func(q float64, slot int) []placed { return []placed{{101, slot, stockT{Item: c, Qty: q, Slot: slot}}} }
	if ps := s.check(line(30, 2), s); len(ps) != 0 {
		t.Error("phiếu đang mở khác không được tính:", ps)
	}
	if k := kinds(mkRack("PALLET", 1, 1, 4, 2).check(line(90, 0), s)); k != "SLOT" {
		t.Error("chưa có số chỗ thì phải tự vừa một chỗ:", k)
	}
	s = mkRack("PALLET", 1, 1, 4, 2)
	s.units[2].MaxKg = 250
	if k := kinds(s.check(line(30, 1), s)); k != "WEIGHT" {
		t.Error("tải của kệ:", k)
	}
	s = mkRack("PALLET", 1, 1, 4, 2)
	s.units[101].L, s.units[101].W, s.units[101].H = 2, 1, 0.5
	long := &itemT{ID: 4, Code: "D", Length: 0.4, Width: 1.9, Height: 0.9}
	if tooBig(s.units[101], long) {
		t.Error("xoay được thì phải lọt")
	}
	long.Height = 1.1
	if !tooBig(s.units[101], long) {
		t.Error("cạnh giữa quá khổ")
	}
}

func TestFloorStack(t *testing.T) { // Goods Receipts 7.4
	s := mkRack("FLOOR", 2, 2, 2, 2)
	a, b := &itemT{ID: 1, PerPallet: 1, Policy: "FIFO"}, &itemT{ID: 2, PerPallet: 1}
	s.add(101, stockT{Item: a, Qty: 1, Slot: 1})
	s.add(201, stockT{Item: b, Qty: 1, Slot: 1})
	for i, want := range [][2]int{{101, 2}, {201, 2}, {102, 1}, {102, 2}, {202, 2}, {202, 1}} {
		x := stockT{Item: a, Qty: 1}
		u, slot := s.putaway(s.leaves(1, true), x, block, 0)
		if u == nil || u.ID != int64(want[0]) || slot != want[1] {
			t.Fatalf("pallet %d: %v chỗ %d, cần %v", i+1, u, slot, want)
		}
		if k := kinds(s.try(u, x, slot)); (k == "MIXED") != (i == 5) {
			t.Errorf("pallet %d: %q", i+1, k)
		}
		x.Slot = slot
		s.add(u.ID, x)
	}
	if u, _ := s.putaway(s.leaves(1, true), stockT{Item: a, Qty: 1}, block, 0); u != nil {
		t.Error("sàn đã đầy")
	}
	e := mkRack("FLOOR", 1, 2, 2, 2)
	up := placed{102, 1, stockT{Item: a, Qty: 1, Slot: 1}}
	if k := kinds(e.check([]placed{up}, e)); k != "STAND" {
		t.Error("lơ lửng:", k)
	}
	e = mkRack("FLOOR", 1, 2, 2, 2)
	if k := kinds(e.check([]placed{up, {101, 1, stockT{Item: a, Qty: 1, Slot: 1}}}, mkRack("FLOOR", 1, 2, 2, 2))); k != "" {
		t.Error("dòng cùng phiếu làm chỗ đỡ:", k)
	}
}

func TestBranchCap(t *testing.T) { // Warehouse Structure 7.2, 7.3
	s := newSpace([]*unitT{{ID: 1, Kind: "ROOT", Active: true, Cap: 200},
		{ID: 2, Parent: 1, Kind: "AREA", Cap: 60, Active: true}, {ID: 3, Parent: 2, Kind: "AREA", Cap: 5, Active: true}, {ID: 4, Parent: 2, Kind: "AREA", Cap: 5, Active: true},
		{ID: 5, Parent: 1, Kind: "AREA", Cap: 100, Active: true}, {ID: 6, Parent: 5, Kind: "RACK", Cap: 45, Active: true}, {ID: 7, Parent: 5, Kind: "RACK", Cap: 45, Active: true},
		{ID: 8, Parent: 1, Kind: "AREA", Cap: 40}})
	if v := s.branchCap(1); !near(v, 150) {
		t.Error("tổng kho:", v)
	}
	a := newSpace([]*unitT{{ID: 1, Kind: "AREA", Cap: 20, Active: true}, {ID: 2, Parent: 1, Kind: "RACK", Cap: 12, Active: true}, {ID: 3, Parent: 1, Kind: "RACK", Cap: 30},
		{ID: 4, Parent: 1, Kind: "AREA", Active: true}, {ID: 5, Parent: 4, Kind: "RACK", Cap: 9, Active: true}})
	if v := a.childSum(1); !near(v, 21) {
		t.Error("phần con chiếm:", v)
	}
}

func TestIssueOrder(t *testing.T) { // Goods Issues 7.1
	lots := []*lotT{{ID: 1, LotNo: "L-A", Available: 10, Received: ymd(2026, 10, 1), Expiry: ptr(ymd(2027, 6, 30))},
		{ID: 2, LotNo: "L-B", Available: 10, Received: ymd(2026, 11, 1), Expiry: ptr(ymd(2027, 1, 15))},
		{ID: 3, LotNo: "L-C", Available: 10, Received: ymd(2026, 9, 1), Expiry: ptr(ymd(2026, 12, 8))}}
	for _, c := range []struct {
		policy  string
		qty     float64
		want    string
		missing float64
	}{{"FIFO", 15, "L-A:10 L-B:5", 0}, {"FIFO", 25, "L-A:10 L-B:10", 5}, {"LIFO", 15, "L-B:10 L-A:5", 0}, {"FEFO", 4, "L-B:4", 0}} {
		got, miss := allot(lots, c.policy, c.qty, today)
		if s := show(got); s != c.want || miss != c.missing {
			t.Errorf("%s %v: %s thiếu %v", c.policy, c.qty, s, miss)
		}
	}
	for _, c := range []struct {
		policy string
		taken  map[int64]float64
		bad    int
	}{{"FIFO", map[int64]float64{1: 10, 2: 3}, 0}, {"FIFO", map[int64]float64{1: 4, 2: 3}, 1}, {"FEFO", map[int64]float64{1: 5}, 1}, {"FIFO", map[int64]float64{3: 1}, 1}} {
		if p := orderProblems("X", lots, c.policy, c.taken, today); len(p) != c.bad {
			t.Errorf("%s %v: %v", c.policy, c.taken, p)
		}
	}
	if (&lotT{Expiry: &today}).expired(today) {
		t.Error("đúng ngày hết hạn vẫn dùng được")
	}
}

func TestAllotSameRank(t *testing.T) { // Goods Issues 7.2
	at := ymd(2026, 11, 1)
	mk := func() []*lotT {
		return []*lotT{{ID: 1, LotNo: "S", Available: 4, Received: at, Place: "A01-01-1", Level: 1}, {ID: 2, LotNo: "W", Available: 12, Received: at, Place: "A01-01-3", Level: 3}, {ID: 3, LotNo: "G", Available: 30, Received: at, Place: "A02-01-2", Level: 2}}
	}
	for q, want := range map[float64]string{10: "G:10", 40: "G:30 W:10"} {
		if got, _ := allot(mk(), "FIFO", q, today); show(got) != want {
			t.Errorf("%v: %s", q, show(got))
		}
	}
}

func show(ps []pick) string {
	var o []string
	for _, p := range ps {
		o = append(o, fmt.Sprintf("%s:%v", p.Lot.LotNo, p.Qty))
	}
	return strings.Join(o, " ")
}

func TestParseScan(t *testing.T) {
	for in, want := range map[string]scanned{
		"https://kho.vn/f/1711?u=42": {Unit: 42},
		"hrmwh:u:7":                  {Unit: 7},
		"Mã hàng: NVL-010; Lô/Serial: L-0815; Số lượng: 100": {Item: "NVL-010", Lot: "L-0815", Qty: 100},
		"Code: A:1; Lot/Serial: B 2; Qty: 2,5":               {Item: "A:1", Lot: "B 2", Qty: 2.5},
		"8934563138165":                                      {GTIN: "08934563138165"},
		"]C1010893456313816510LO1\x1d21S9":                   {GTIN: "08934563138165", Lot: "LO1", Serial: "S9"},
		"(01)08934563138165(10)AB(21)77":                     {GTIN: "08934563138165", Lot: "AB", Serial: "77"},
		"10-A05":                                             {}, // mã thường bắt đầu bằng 10 không phải GS1
		"VT0001":                                             {},
	} {
		got := parseScan(in)
		got.Plain = ""
		if got != want {
			t.Errorf("%q: %+v", in, got)
		}
	}
}

func TestNumber(t *testing.T) {
	for in, want := range map[string]float64{"1234.5": 1234.5, "1.234,5": 1234.5, "1,234.5": 1234.5, "0,006": 0.006, "12": 12} {
		if got, err := number(in); err != nil || *got != want {
			t.Error(in, got, err)
		}
	}
	if _, err := number("mười"); err == nil {
		t.Error("chữ không phải số")
	}
}

func TestNextCode(t *testing.T) { // Warehouse Structure R16
	for in, want := range map[string]string{"A01": "A02", "R-9": "R-10", "KE": "KE-2"} {
		if got := nextCode(in, map[string]bool{}); got != want {
			t.Error(in, got)
		}
	}
	if got := nextCode("A01", map[string]bool{"a02": true}); got != "A03" {
		t.Error("bỏ qua mã đã dùng:", got)
	}
}

func TestBareWarehouse(t *testing.T) { // Goods Receipts R28, R29: kho chưa chia nhỏ thì chính kho là vị trí lá
	it := &itemT{ID: 1, Code: "A", Volume: 1}
	s := newSpace([]*unitT{{ID: 1, Kind: "ROOT", Code: "K", Active: true, Cap: 10}})
	if u, _ := s.putaway(s.leaves(1, false), stockT{Item: it, Qty: 4}, modes{Volume: "BLOCK"}, 0); u == nil || u.ID != 1 {
		t.Fatal("phải cất thẳng vào kho")
	}
	if u, _ := s.putaway(s.leaves(1, false), stockT{Item: it, Qty: 11}, modes{Volume: "WARN"}, 0); u != nil {
		t.Fatal("tự xếp không được vượt sức chứa của kho")
	}
	s = newSpace([]*unitT{{ID: 1, Kind: "ROOT", Code: "K", Active: true}, {ID: 2, Parent: 1, Kind: "AREA", Code: "NHAN", Active: true}})
	if ls := s.leaves(1, false); len(ls) != 1 || ls[0].ID != 2 {
		t.Fatal("có khu thì cất vào khu, không cất vào gốc kho")
	}
}
