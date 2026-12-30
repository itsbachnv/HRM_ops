package sales

import "testing"

// Cùng các con số với frontend/src/features/kho/sales/calc.test.ts.
func TestPriceOf(t *testing.T) {
	ton := 24e6
	k := &skuT{Product: 1, Unit: "kg", Price: 25000, Units: []uom{{"bao", 25, nil}, {"tấn", 1000, &ton}}}
	for _, c := range []struct {
		name, unit string
		qty        float64
		rules      []rule
		want       float64
	}{
		{"niêm yết", "kg", 1, nil, 25000},
		{"quy đổi", "bao", 1, nil, 625000},
		{"giá riêng của đơn vị", "tấn", 1, nil, 24e6},
		{"chưa tới bậc", "bao", 79, []rule{{Product: 1, Price: 24000}, {Product: 1, Min: 2000, Price: 23000}}, 600000},
		{"tới bậc theo đơn vị gốc", "bao", 80, []rule{{Product: 1, Price: 24000}, {Product: 1, Min: 2000, Price: 23000}}, 575000},
		{"giá khách trước bảng giá", "kg", 5000, []rule{{Product: 1, Min: 2000, Price: 20000}, {Customer: true, Product: 1, Price: 24500}}, 24500},
		{"đúng đơn vị trước quy đổi", "bao", 1, []rule{{Product: 1, Price: 24000}, {Product: 1, Unit: "bao", Price: 590000}}, 590000},
		{"sản phẩm khác", "kg", 1, []rule{{Product: 2, Price: 1}}, 25000},
	} {
		if got := priceOf(k, k.uom(c.unit), c.qty, c.rules); got != c.want {
			t.Errorf("%s: %v, cần %v", c.name, got, c.want)
		}
	}
}

func TestPromoOff(t *testing.T) {
	one, two := int64(1), int64(2)
	ls := []*lineIn{{Qty: 2, amount: 100000, sku: &skuT{Product: 1}}, {Qty: 1, amount: 50000, sku: &skuT{Product: 2}}}
	for _, c := range []struct {
		p    promo
		want float64
	}{{promo{Kind: "PERCENT", Value: 10}, 15000}, {promo{Kind: "PERCENT", Value: 10, MinTotal: 200000}, 0}, {promo{Kind: "AMOUNT", Value: 60000, Product: &two}, 50000}, {promo{Kind: "AMOUNT", Value: 5000, Product: &one}, 10000}} {
		if got := c.p.off(150000, ls); got != c.want {
			t.Errorf("%+v: %v, cần %v", c.p, got, c.want)
		}
	}
}

// Chia tiền theo đợt giao: các đợt cộng lại phải đúng tổng đơn, kể cả khi chia lẻ.
func TestShare(t *testing.T) {
	s := &saleT{Gross: 100000, Total: 107999, Lines: []*soldT{{Qty: 3, Price: 33333.33}}}
	sum, prev := 0.0, 0.0
	for i := 1; i <= 3; i++ {
		s.Lines[0].Delivered = float64(i)
		n := s.share(s.value(func(l *soldT) float64 { return l.Delivered }))
		sum, prev = sum+n-prev, n
	}
	if sum != s.Total {
		t.Errorf("cộng các đợt %v, tổng đơn %v", sum, s.Total)
	}
}
