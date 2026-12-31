package system

import (
	"bytes"
	"strings"
	"testing"
	"time"

	"github.com/xuri/excelize/v2"
)

func testBook(t *testing.T, set func(put func(sheet, cell string, v any))) []bookRow {
	t.Helper()
	x, err := excelize.OpenReader(bytes.NewReader(bookTemplate))
	if err != nil {
		t.Fatal(err)
	}
	put := func(sh, c string, v any) {
		if err := x.SetCellValue(sh, c, v); err != nil {
			t.Fatal(err)
		}
	}
	put(bookIDSheet, bookIDCell, "20261231-test")
	put("DM Hàng bán", "A5", "CF01 · Cà phê sữa")
	put("DM Hàng bán", "B5", "CF01")
	put("DM Hàng bán", "F5", 30000)
	set(put)
	d := bookData{
		lGoods: label([]named{{1, "CF01 · Cà phê sữa"}, {2, "TR01 · Trà đào"}}, func(n named) (int64, string) { return n.ID, n.Name }),
		lCus:   label([]named{{7, "Lan · 0901"}, {8, "Lan · 0902"}}, func(n named) (int64, string) { return n.ID, n.Name }),
		lShop:  label([]named{{3, "Quán Mộc"}}, func(n named) (int64, string) { return n.ID, n.Name }),
		lStaff: label([]named{{5, "NV01 · An"}}, func(n named) (int64, string) { return n.ID, n.Name }),
	}
	_, _, rows, err := readBook(x, d, time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC))
	if err != nil {
		t.Fatal(err)
	}
	return rows
}

func TestReadBook(t *testing.T) {
	day := time.Date(2026, 12, 31, 0, 0, 0, 0, time.UTC)
	rows := testBook(t, func(put func(string, string, any)) {
		sale := func(row, no, goods string, qty any, pay string) {
			put("Bán hàng", "A"+row, day)
			put("Bán hàng", "C"+row, no)
			put("Bán hàng", "F"+row, goods)
			put("Bán hàng", "I"+row, qty)
			put("Bán hàng", "N"+row, pay)
		}
		sale("5", "T1", "CF01 · Cà phê sữa", 2, "Tiền mặt")
		sale("6", "t1", "cf01", 1, "Tiền mặt")
		sale("7", "", "Cà phê muối", 1, "Tiền mặt")
		sale("8", "T2", "CF01", 1, "Tiền mặt")
		sale("9", "T2", "CF01", 0, "Tiền mặt")
		sale("10", "", "CF01", 1, "Ghi nợ")
		put("Bán hàng", "E10", "Lan")
		sale("11", "", "CF01", 1, "Tiền mặt")
		put("Bán hàng", "B11", 0.4375)
		put("Bán hàng", "K11", 35000)
		put("Chấm công", "A5", day)
		put("Chấm công", "B5", "An")
		put("Chấm công", "E5", 8)
		put("Chấm công", "F5", "17:30")
		put("Chấm công", "H5", "Có mặt")
	})
	want := []struct{ state, msg string }{{"READY", ""}, {"READY", ""}, {"ERROR", "Không tìm thấy hàng"}, {"ERROR", "Dòng khác của số T2"}, {"ERROR", "số lượng phải lớn hơn 0"}, {"ERROR", "nhiều khách"}, {"READY", ""}, {"READY", ""}}
	if len(rows) != len(want) {
		t.Fatalf("đọc %d dòng, cần %d: %+v", len(rows), len(want), rows)
	}
	for i, w := range want {
		if r := rows[i]; r.State != w.state || !strings.Contains(r.Msg, w.msg) {
			t.Errorf("%s dòng %d: %s %q, cần %s %q", r.Sheet, r.Row, r.State, r.Msg, w.state, w.msg)
		}
	}
	if rows[0].Group != rows[1].Group || *rows[0].Price != 30000 || rows[0].Shop != 3 {
		t.Errorf("hai dòng cùng số phải chung hóa đơn, giá lấy từ sổ: %+v", rows[0])
	}
	if rows[6].In != "10:30" || *rows[6].Price != 35000 {
		t.Errorf("giờ, giá khác: %+v", rows[6])
	}
	if rows[7].In != "08:00" || rows[7].Out != "17:30" || rows[7].Item != 5 {
		t.Errorf("chấm công: %+v", rows[7])
	}
}

func TestPair(t *testing.T) {
	p := 30000.0
	row := func(at string, cus int64) []*bookRow {
		return []*bookRow{{Sheet: "SALE", Date: "2026-12-31", In: at, Item: 1, Qty: 1, Price: &p, Cus: cus}}
	}
	web := func(at string, total float64) webDoc {
		x, _ := time.Parse(time.RFC3339, "2026-12-31T"+at+":00+07:00")
		return webDoc{At: x, Total: total}
	}
	docs := []webDoc{web("09:00", 30000), web("10:25", 30000)}
	for _, c := range []struct {
		name string
		rows []*bookRow
		used map[int]bool
		want int
	}{
		{"gần giờ nhất", row("10:30", 0), nil, 1},
		{"lệch giờ quá 30 phút", row("12:00", 0), nil, -1},
		{"một chứng từ web chỉ ghép một lần", row("10:30", 0), map[int]bool{1: true}, -1},
		{"không ghi giờ thì so số tiền", row("", 0), nil, 0},
	} {
		if got := pair(c.rows, docs, c.used); got != c.want {
			t.Errorf("%s: %d, cần %d", c.name, got, c.want)
		}
	}
	if got := pair(row("", 0), []webDoc{web("09:00", 45000)}, nil); got != -1 {
		t.Error("khác số tiền, không ghi giờ thì không phải trùng")
	}
	d := web("10:30", 30000)
	d.Cus = 9
	if got := pair(row("10:30", 7), []webDoc{d}, nil); got != -1 {
		t.Error("khác khách thì không phải trùng")
	}
}
