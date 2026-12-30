// Package files: tải lên / tải về file (ảnh phiếu, giấy tờ).
package files

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct {
	DB  *pgxpool.Pool
	Dir string
}

// IsImage: theo đuôi tệp, là thứ quyết định cách trả tệp về sau.
func IsImage(fh *multipart.FileHeader) bool {
	return strings.HasPrefix(contentType[strings.ToLower(filepath.Ext(fh.Filename))], "image/")
}

// CheckDir ghi thử vào thư mục lưu tệp, để sai quyền thì biết ngay lúc khởi động chứ không đợi người dùng gửi ảnh.
func (s *Service) CheckDir() error {
	if err := os.MkdirAll(s.Dir, 0o750); err != nil {
		return err
	}
	f, err := os.CreateTemp(s.Dir, ".thu-ghi-*")
	if err != nil {
		return err
	}
	f.Close()
	return os.Remove(f.Name())
}

type Stored struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Mime string `json:"mime"`
	Size int64  `json:"size"`
}

var allowed = map[string]bool{".jpg": true, ".jpeg": true, ".png": true, ".webp": true, ".gif": true, ".heic": true,
	".pdf": true, ".doc": true, ".docx": true, ".xls": true, ".xlsx": true, ".txt": true}

// contentType khi trả tệp: theo đuôi tệp, không theo loại do người tải lên khai (khai text/html là chạy được mã trong app).
var contentType = map[string]string{".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp", ".gif": "image/gif",
	".heic": "image/heic", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8", ".doc": "application/msword",
	".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".xls": "application/vnd.ms-excel",
	".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}

func (s *Service) Routes(r chi.Router) {
	r.Post("/files", platform.H(s.upload))
	r.Get("/files/{id}", platform.H(s.download))
}

// Save lưu một file multipart, trả bản ghi sys_file.
func (s *Service) Save(ctx context.Context, fh *multipart.FileHeader, userID int64) (*Stored, []byte, error) {
	ext := strings.ToLower(filepath.Ext(fh.Filename))
	if !allowed[ext] {
		return nil, nil, platform.BadRequest("Loại file %s không được phép", ext)
	}
	f, err := fh.Open()
	if err != nil {
		return nil, nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 25<<20))
	if err != nil {
		return nil, nil, err
	}
	mime := fh.Header.Get("Content-Type")
	if mime == "" || mime == "application/octet-stream" {
		mime = http.DetectContentType(data)
	}
	st, err := s.SaveBytes(ctx, fh.Filename, mime, data, &userID)
	return st, data, err
}

// SaveBytes lưu dữ liệu nhận từ webhook hoặc dịch vụ bên ngoài.
func (s *Service) SaveBytes(ctx context.Context, filename, mime string, data []byte, userID *int64) (*Stored, error) {
	ext := strings.ToLower(filepath.Ext(filename))
	if !allowed[ext] {
		return nil, platform.BadRequest("Loại file %s không được phép", ext)
	}
	if len(data) == 0 || len(data) > 25<<20 {
		return nil, platform.BadRequest("Kích thước ảnh không hợp lệ")
	}
	sum := sha256.Sum256(data)
	hash := hex.EncodeToString(sum[:])
	now := time.Now().In(platform.VN)
	rel := filepath.Join(now.Format("2006"), now.Format("01"), hash[:16]+ext)
	full := filepath.Join(s.Dir, rel)
	if err := os.MkdirAll(filepath.Dir(full), 0o750); err != nil {
		return nil, err
	}
	if err := os.WriteFile(full, data, 0o640); err != nil {
		return nil, err
	}
	if mime == "" || mime == "application/octet-stream" {
		mime = http.DetectContentType(data)
	}
	st := &Stored{Name: filename, Mime: mime, Size: int64(len(data))}
	err := s.DB.QueryRow(ctx, `INSERT INTO sys_file (path, name, mime, size_bytes, sha256, uploaded_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
		rel, filename, mime, st.Size, hash, userID).Scan(&st.ID)
	return st, err
}

func (s *Service) upload(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := r.ParseMultipartForm(64 << 20); err != nil {
		return platform.BadRequest("Không đọc được file")
	}
	out := []*Stored{}
	for _, fhs := range r.MultipartForm.File {
		for _, fh := range fhs {
			st, _, err := s.Save(r.Context(), fh, p.UserID)
			if err != nil {
				return err
			}
			out = append(out, st)
		}
	}
	platform.OK(w, out)
	return nil
}

// canRead: người tải lên, hoặc có quyền xem tính năng đang dùng file.
func (s *Service) canRead(ctx context.Context, p *rbac.Principal, id int64, uploadedBy *int64) bool {
	if uploadedBy != nil && *uploadedBy == p.UserID {
		return true
	}
	if p.Can("2101", rbac.View) { // tệp trong tin nhắn: đúng người trong cuộc trò chuyện
		var ok bool
		if s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM chat_message_file f JOIN chat_message m ON m.id = f.message_id
			JOIN v_chat_room_user v ON v.room_id = m.room_id WHERE f.file_id = $1 AND v.user_id = $2)`, id, p.UserID).Scan(&ok) == nil && ok {
			return true
		}
	}
	for _, m := range []string{"1711", "1712", "1713", "1714", "1715", "1716", "1717", "1718", "1719", "2003", "2004", "2005", "2010"} { // ảnh hàng: ai xem được kho hoặc bán hàng
		if p.Can(m, rbac.View) {
			var ok bool
			if s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wh_item WHERE photo_id = $1) OR EXISTS (SELECT 1 FROM sl_product WHERE photo_id = $1) OR EXISTS (SELECT 1 FROM sl_sku WHERE photo_id = $1)`, id).Scan(&ok) == nil && ok {
				return true
			}
			break
		}
	}
	checks := []struct{ sql, feature string }{
		{`SELECT EXISTS (SELECT 1 FROM hr_contract WHERE file_id = $1)`, "1202"},
		{`SELECT EXISTS (SELECT 1 FROM hr_document WHERE file_id = $1)`, "1206"},
		{`SELECT EXISTS (SELECT 1 FROM vt_upload WHERE file_id = $1)`, "1502"},
		{`SELECT EXISTS (SELECT 1 FROM vt_upload WHERE file_id = $1)`, "1501"},
		{`SELECT EXISTS (SELECT 1 FROM att_adjust_request WHERE file_id = $1)`, "1103"},
		{`SELECT EXISTS (SELECT 1 FROM att_adjust_request WHERE file_id = $1)`, "1102"},
		{`SELECT EXISTS (SELECT 1 FROM wk_task_comment WHERE file_id = $1)`, "1302"},
		{`SELECT EXISTS (SELECT 1 FROM wk_task_comment WHERE file_id = $1)`, "1303"},
	}
	for _, c := range checks {
		if !p.Can(c.feature, rbac.View) {
			continue
		}
		var ok bool
		if s.DB.QueryRow(ctx, c.sql, id).Scan(&ok) == nil && ok {
			return true
		}
	}
	return false
}

func (s *Service) download(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var path, name, mime string
	var by *int64
	if err := s.DB.QueryRow(r.Context(), `SELECT path, COALESCE(name,''), COALESCE(mime,''), uploaded_by FROM sys_file WHERE id = $1`, id).
		Scan(&path, &name, &mime, &by); err != nil {
		return platform.NotFound("Không tìm thấy file")
	}
	if !s.canRead(r.Context(), p, id, by) {
		return platform.Forbidden("Không có quyền xem file này")
	}
	full := filepath.Join(s.Dir, filepath.Clean("/"+path))
	if mime = contentType[strings.ToLower(filepath.Ext(path))]; mime == "" {
		mime = "application/octet-stream"
	}
	w.Header().Set("Content-Type", mime)
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`inline; filename="%s"`, strings.ReplaceAll(name, `"`, "")))
	http.ServeFile(w, r, full)
	return nil
}

// Read đọc nội dung file theo id (dùng nội bộ, vd worker bóc tách).
func (s *Service) Read(ctx context.Context, id int64) ([]byte, string, error) {
	var path, mime string
	if err := s.DB.QueryRow(ctx, `SELECT path, COALESCE(mime,'') FROM sys_file WHERE id = $1`, id).Scan(&path, &mime); err != nil {
		return nil, "", err
	}
	b, err := os.ReadFile(filepath.Join(s.Dir, filepath.Clean("/"+path)))
	return b, mime, err
}
