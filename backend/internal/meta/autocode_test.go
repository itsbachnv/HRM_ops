package meta

import "testing"

func TestAutoCodeSpec(t *testing.T) {
	for in, want := range map[string]struct {
		prefix string
		width  int
		ok     bool
	}{
		"@CODE:PB:2": {"PB", 2, true}, "@CODE:NV:4": {"NV", 4, true},
		"@CODE::2": {}, "@CODE:PB": {}, "@CODE:P'B:2": {}, "@TODAY": {}, "PER_UNIT": {},
	} {
		in := in
		p, w, ok := (&Field{DefaultValue: &in}).autoCode()
		if p != want.prefix || w != want.width || ok != want.ok {
			t.Errorf("%s → %q %d %v", in, p, w, ok)
		}
	}
	if _, _, ok := (&Field{}).autoCode(); ok {
		t.Error("không có default_value thì không tự sinh mã")
	}
}
