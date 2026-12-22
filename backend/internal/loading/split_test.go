package loading

import (
	"math"
	"testing"
)

func sum(a []float64) float64 {
	s := 0.0
	for _, v := range a {
		s += v
	}
	return s
}

func TestSplitEqualRounding(t *testing.T) {
	// 12,5 tấn × 25.000 = 312.500 cho 3 người, làm tròn 1.000: người sau 104.000, người đầu nhận phần lẻ
	got := Split(312500, []float64{1, 1, 1}, "EQUAL", 1000)
	want := []float64{104500, 104000, 104000}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("Split = %v, want %v", got, want)
		}
	}
}

func TestSplitRatio(t *testing.T) {
	got := Split(300000, []float64{2, 1}, "RATIO", 1000)
	if got[0] != 200000 || got[1] != 100000 {
		t.Fatalf("RATIO 2:1 = %v", got)
	}
	// EQUAL bỏ qua hệ số
	got = Split(300000, []float64{2, 1}, "EQUAL", 1000)
	if got[0] != 150000 || got[1] != 150000 {
		t.Fatalf("EQUAL = %v", got)
	}
	// Tất cả hệ số 0 → chia đều
	got = Split(90000, []float64{0, 0, 0}, "RATIO", 1000)
	if got[0] != 30000 || got[2] != 30000 {
		t.Fatalf("hệ số 0 = %v", got)
	}
}

func TestSplitInvariant(t *testing.T) {
	for _, total := range []float64{0, 1, 999, 1001, 312500, 1234567, 7777777} {
		for n := 1; n <= 7; n++ {
			r := make([]float64, n)
			for i := range r {
				r[i] = float64(i%3 + 1)
			}
			for _, m := range []string{"EQUAL", "RATIO"} {
				for _, rt := range []float64{1, 500, 1000} {
					parts := Split(total, r, m, rt)
					if math.Abs(sum(parts)-total) > 1e-6 {
						t.Fatalf("tổng phần chia %v ≠ %v (n=%d %s %v)", sum(parts), total, n, m, rt)
					}
					for i := 1; i < n; i++ {
						if parts[i] < 0 || math.Mod(parts[i], rt) != 0 {
							t.Fatalf("phần %d = %v không làm tròn %v", i, parts[i], rt)
						}
					}
				}
			}
		}
	}
	if len(Split(1000, nil, "EQUAL", 1000)) != 0 {
		t.Fatal("không có người thì không chia")
	}
}
