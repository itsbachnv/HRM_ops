package files

import (
	"context"
	"path/filepath"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
)

// SetPhoto gắn ảnh vào một dòng của wh_item, sl_product hoặc sl_sku. photo nil: giữ nguyên; 0: bỏ ảnh.
// Chỉ nhận ảnh do chính người lưu tải lên (hoặc ảnh dòng đó đang dùng), để không ai mượn mã tệp của người khác mà xem được nội dung.
func SetPhoto(ctx context.Context, tx pgx.Tx, table string, id int64, photo *int64, uid int64) error {
	if photo == nil {
		return nil
	}
	if *photo != 0 {
		var path string
		err := tx.QueryRow(ctx, `SELECT f.path FROM sys_file f WHERE f.id = $1 AND (f.uploaded_by = $2 OR EXISTS (SELECT 1 FROM `+table+` t WHERE t.id = $3 AND t.photo_id = f.id))`, *photo, uid, id).Scan(&path)
		if err == pgx.ErrNoRows {
			return platform.BadRequest("Ảnh không còn, hãy chọn lại ảnh")
		}
		if err != nil {
			return err
		}
		if !strings.HasPrefix(contentType[strings.ToLower(filepath.Ext(path))], "image/") {
			return platform.BadRequest("Tệp này không phải ảnh")
		}
	}
	_, err := tx.Exec(ctx, `UPDATE `+table+` SET photo_id = NULLIF($2::bigint, 0) WHERE id = $1`, id, *photo)
	return err
}
