package platform

import (
	"context"
	"time"
)

type bookDay struct{}

// WithBookDay đánh dấu yêu cầu đang ghi lại chuyện đã xảy ra ngày d (nạp sổ dự phòng 1010). Chỉ máy chủ đặt được.
func WithBookDay(ctx context.Context, d time.Time) context.Context {
	return context.WithValue(ctx, bookDay{}, d)
}

// BookDay: ngày của chứng từ đang nạp từ sổ dự phòng; ok = false nghĩa là yêu cầu bình thường.
func BookDay(ctx context.Context) (d time.Time, ok bool) {
	d, ok = ctx.Value(bookDay{}).(time.Time)
	return
}

// DayOf: ngày ghi sổ của yêu cầu, bình thường là hôm nay.
func DayOf(ctx context.Context) time.Time {
	if d, ok := BookDay(ctx); ok {
		return d
	}
	return Today()
}
