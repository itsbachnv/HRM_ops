package vehicle

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/files"
)

type fakeAI func() (*TicketExtract, error)

func (fakeAI) Name() string { return "thu" }
func (f fakeAI) Extract(context.Context, []byte, string) (*TicketExtract, error) {
	return f()
}

func read(no, net string) fakeAI {
	return func() (*TicketExtract, error) {
		f := map[string]FieldValue{}
		for k, v := range map[string]string{"ticket_no": no, "net_kg": net} {
			f[k] = FieldValue{Value: &v, Confidence: 1}
		}
		return &TicketExtract{Fields: f, PriceUnit: "TON", Model: "thu"}, nil
	}
}

// AI tắt, lỗi, sập hay đọc ra số không ghi được: ảnh vẫn còn, vẫn có phiếu để nhập tay, và bóc tách lại được sau.
// Cần PostgreSQL trống đã chạy migration: VT_TEST_DB=postgres://… go test ./internal/kho/vehicle
func TestImageAlwaysKept(t *testing.T) {
	dsn := os.Getenv("VT_TEST_DB")
	if dsn == "" {
		t.Skip("chưa đặt VT_TEST_DB")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	dir := t.TempDir()
	s := &Service{DB: db, Files: &files.Service{DB: db, Dir: dir}}
	run := func(id int64, ai Extractor) (status string, waiting bool, tickets int, no string, net float64) {
		t.Helper()
		s.Extractor = ai
		for s.processOne(ctx) {
		}
		if err := db.QueryRow(ctx, `SELECT u.status, `+waitingSQL+`, (SELECT count(*) FROM vt_ticket WHERE upload_id = u.id),
			(SELECT COALESCE(ticket_no,'') FROM vt_ticket WHERE upload_id = u.id), (SELECT COALESCE(net_kg,0)::float8 FROM vt_ticket WHERE upload_id = u.id)
			FROM vt_upload u WHERE id = $1`, id).Scan(&status, &waiting, &tickets, &no, &net); err != nil {
			t.Fatal(err)
		}
		return
	}
	requeue := func(id int64) int64 {
		ct, err := db.Exec(ctx, `UPDATE vt_upload u SET status = 'QUEUED', attempts = 0 WHERE id = $1 AND `+waitingSQL, id)
		if err != nil {
			t.Fatal(err)
		}
		return ct.RowsAffected()
	}
	for name, ai := range map[string]Extractor{
		"tắt": NoneExtractor{}, "lỗi": fakeAI(func() (*TicketExtract, error) { return nil, errors.New("hết tiền") }),
		"sập": fakeAI(func() (*TicketExtract, error) { panic("hỏng") }), "số quá lớn": read("X", "99999999999999"),
	} {
		var id, fid int64
		var path string
		st, err := s.Files.SaveBytes(ctx, "phieu.jpg", "image/jpeg", []byte("anh "+name), nil)
		if err != nil {
			t.Fatal(err)
		}
		fid = st.ID
		if err := db.QueryRow(ctx, `INSERT INTO vt_upload (file_id, driver_lo_count) VALUES ($1, 3) RETURNING id`, fid).Scan(&id); err != nil {
			t.Fatal(err)
		}
		status, waiting, n, _, _ := run(id, ai)
		if !waiting || n != 1 {
			t.Errorf("%s: status %s, chờ %v, %d phiếu; muốn đang chờ và có 1 phiếu trống", name, status, waiting, n)
		}
		_ = db.QueryRow(ctx, `SELECT path FROM sys_file WHERE id = $1`, fid).Scan(&path)
		if _, err := os.Stat(filepath.Join(dir, path)); err != nil {
			t.Errorf("%s: mất ảnh: %v", name, err)
		}
		// Bật AI, bóc tách sau: điền vào đúng phiếu cũ, không đẻ phiếu mới, giữ số lồ lái xe khai
		if requeue(id) != 1 {
			t.Errorf("%s: không đưa lại vào hàng đợi được", name)
		}
		status, waiting, n, no, net := run(id, read("PC-"+name, "20000"))
		if status != "REVIEW" || waiting || n != 1 || no != "PC-"+name || net != 20000 {
			t.Errorf("%s: bóc tách sau ra %s %v %d %q %v", name, status, waiting, n, no, net)
		}
		if requeue(id) != 0 {
			t.Errorf("%s: phiếu đã có số mà vẫn bóc tách lại được", name)
		}
	}
	// Đã nhập tay thì AI không ghi đè, kể cả khi ảnh đang nằm trong hàng đợi
	st, _ := s.Files.SaveBytes(ctx, "tay.jpg", "image/jpeg", []byte("tay"), nil)
	var id int64
	_ = db.QueryRow(ctx, `INSERT INTO vt_upload (file_id) VALUES ($1) RETURNING id`, st.ID).Scan(&id)
	run(id, NoneExtractor{})
	requeue(id)
	if _, err := db.Exec(ctx, `UPDATE vt_ticket SET ticket_no = 'TAY' WHERE upload_id = $1`, id); err != nil {
		t.Fatal(err)
	}
	if _, _, n, no, _ := run(id, read("AI", "1")); n != 1 || no != "TAY" {
		t.Errorf("AI ghi đè phiếu nhập tay: %d phiếu, mã %q", n, no)
	}
}
