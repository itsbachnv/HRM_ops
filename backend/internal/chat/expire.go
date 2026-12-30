package chat

import (
	"context"
	"log/slog"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
)

// MinFileDays: dài hơn mọi tháng. Tệp lưu theo tháng và mã nội dung, nên tệp quá hạn không bao giờ
// trùng đường dẫn với tệp đang được tải lên.
const MinFileDays = 32

// Start dọn ảnh và tệp quá hạn lưu (tham số CHAT_FILE_DAYS; 0 = giữ mãi).
func (s *Service) Start(ctx context.Context) {
	go func() {
		t := time.NewTicker(15 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				s.sweep()
			}
		}
	}()
	go func() {
		t := time.NewTicker(time.Hour)
		defer t.Stop()
		for {
			if n, err := s.expire(ctx); err != nil {
				slog.Error("chat: dọn tệp quá hạn", "err", err)
			} else if n > 0 {
				slog.Info("chat: đã xóa tệp quá hạn", "số tệp", n)
			}
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
}

func (s *Service) expire(ctx context.Context) (int, error) {
	days, err := strconv.Atoi(platform.Param(ctx, s.DB, "CHAT_FILE_DAYS", "0"))
	if err != nil || days < MinFileDays {
		return 0, nil
	}
	total := 0
	for {
		var paths []string
		n := 0
		err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
			// Một tệp có thể nằm trong nhiều tin (chuyển tiếp): chỉ gỡ khỏi tin đã quá hạn
			rows, err := tx.Query(ctx, `WITH d AS (DELETE FROM chat_message_file WHERE (message_id, file_id) IN (
				  SELECT f.message_id, f.file_id FROM chat_message_file f JOIN chat_message m ON m.id = f.message_id
				  WHERE m.created_at < now() - make_interval(days => $1) LIMIT 500) RETURNING message_id, file_id),
				u AS (UPDATE chat_message m SET files_gone = files_gone + x.n FROM (SELECT message_id, count(*) n FROM d GROUP BY 1) x WHERE m.id = x.message_id)
				SELECT file_id FROM d`, days)
			if err != nil {
				return err
			}
			ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
			if err != nil {
				return err
			}
			n = len(ids)
			seen := map[int64]bool{}
			for _, id := range ids {
				if seen[id] {
					continue
				}
				seen[id] = true
				var path string
				// Còn nơi khác dùng (phiếu cân, hợp đồng, tin mới hơn...) thì khóa ngoại chặn: giữ lại tệp
				sp, err := tx.Begin(ctx)
				if err != nil {
					return err
				}
				if err := sp.QueryRow(ctx, `DELETE FROM sys_file WHERE id = $1 AND created_at < now() - make_interval(days => $2) RETURNING path`, id, days).Scan(&path); err != nil {
					_ = sp.Rollback(ctx)
					continue
				}
				if err := sp.Commit(ctx); err != nil {
					return err
				}
				paths = append(paths, path)
			}
			return nil
		})
		if err != nil {
			return total, err
		}
		for _, p := range paths {
			var used bool
			if err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sys_file WHERE path = $1)`, p).Scan(&used); err != nil {
				return total, err
			}
			if used {
				continue
			}
			if err := os.Remove(filepath.Join(s.FileDir, filepath.Clean("/"+p))); err != nil && !os.IsNotExist(err) {
				slog.Warn("chat: không xóa được tệp", "path", p, "err", err)
			}
		}
		total += n
		if n < 500 {
			return total, nil
		}
	}
}
