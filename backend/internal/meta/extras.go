package meta

import "context"

// Extras: dữ liệu hook trả thêm về cho client khi thêm mới / import (vd tài khoản vừa tạo).
type Extras struct {
	Preview bool // import chỉ kiểm tra, sẽ rollback
	data    map[string][]any
}

type extrasKey struct{}

func withExtras(ctx context.Context, preview bool) (context.Context, *Extras) {
	x := &Extras{Preview: preview, data: map[string][]any{}}
	return context.WithValue(ctx, extrasKey{}, x), x
}

// ExtrasFrom luôn trả về giá trị dùng được, kể cả khi client không nhận.
func ExtrasFrom(ctx context.Context) *Extras {
	if x, ok := ctx.Value(extrasKey{}).(*Extras); ok {
		return x
	}
	return &Extras{data: map[string][]any{}}
}

func (x *Extras) Add(key string, v any) { x.data[key] = append(x.data[key], v) }

func (x *Extras) merge(out map[string]any) map[string]any {
	for k, v := range x.data {
		out[k] = v
	}
	return out
}
