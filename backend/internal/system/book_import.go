package system

import (
	"bytes"
	"context"
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/xuri/excelize/v2"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Nạp sổ dự phòng: đọc và kiểm từng dòng (checkBook), rồi chạy nền từng chứng từ (runBook).
// Mỗi chứng từ gọi đúng API của màn tương ứng bằng quyền của người nạp, nên trừ kho, công nợ, khóa kỳ… giữ nguyên quy tắc.

const maxBook = 20 << 20

// bookRow: một dòng trong sổ và kết quả của nó.
type bookRow struct {
	Sheet string `json:"sheet"` // SALE | STOCK | ATT | TRIP | CASH
	Row   int    `json:"row"`   // số dòng trong Excel
	Text  string `json:"text"`
	State string `json:"state"`           // READY | OLD (đã nạp) | DUP (nghi trùng, chờ xác nhận) | SKIP | ERROR | DONE
	Hard  bool   `json:"hard,omitempty"`  // trùng chắc chắn, không cho nạp
	Force bool   `json:"force,omitempty"` // người nạp đã xác nhận không trùng
	Msg   string `json:"msg,omitempty"`
	Ref   string `json:"ref,omitempty"`
	Hash  string `json:"hash,omitempty"`
	Group string `json:"group,omitempty"` // các dòng cùng nhóm lập chung một chứng từ
	Order int    `json:"order"`           // nhập kho trước, rồi bán, rồi xuất

	Date    string   `json:"date,omitempty"`
	Shop    int64    `json:"shop,omitempty"`
	Site    int64    `json:"site,omitempty"`
	Cus     int64    `json:"cus,omitempty"`
	Item    int64    `json:"item,omitempty"`
	Kind    string   `json:"kind,omitempty"`
	No      string   `json:"no,omitempty"`
	Qty     float64  `json:"qty,omitempty"`
	Price   *float64 `json:"price,omitempty"`
	Off     float64  `json:"off,omitempty"`
	Pay     string   `json:"pay,omitempty"`
	Partner string   `json:"partner,omitempty"`
	Lot     string   `json:"lot,omitempty"`
	Expiry  string   `json:"expiry,omitempty"`
	In      string   `json:"in,omitempty"`
	Out     string   `json:"out,omitempty"`
	Unit    string   `json:"unit,omitempty"`
	Plate   string   `json:"plate,omitempty"`
	Driver  string   `json:"driver,omitempty"`
	Workers []int64  `json:"workers,omitempty"`
	Note    string   `json:"note,omitempty"`
}

var bookSheets = []struct{ name, code string }{{"Nhập xuất kho", "STOCK"}, {"Bán hàng", "SALE"}, {"Chấm công", "ATT"}, {"Bốc xếp", "TRIP"}, {"Thu chi", "CASH"}}

// cells: một dòng theo tên cột.
type cells map[string]string

func (c cells) empty(auto ...string) bool {
	for k, v := range c {
		if v != "" && !slices.Contains(auto, k) {
			return false
		}
	}
	return true
}

type bookReader struct {
	d     bookData
	price map[string]float64 // nhãn hoặc mã → giá lúc tải sổ
	today time.Time
}

func (b *bookReader) find(l labels, v, what string) (int64, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return 0, fmt.Errorf("Thiếu %s", what)
	}
	if id, ok := l.id[v]; ok {
		return id, nil
	}
	var hit []int64 // gõ tay mã, hoặc phần tên trước dấu ·
	for _, s := range l.list {
		a, z, _ := strings.Cut(s, " · ")
		if strings.EqualFold(a, v) || strings.EqualFold(z, v) || strings.EqualFold(s, v) {
			hit = append(hit, l.id[s])
		}
	}
	switch len(hit) {
	case 1:
		return hit[0], nil
	case 0:
		return 0, fmt.Errorf("Không tìm thấy %s “%s” trên web", what, v)
	}
	return 0, fmt.Errorf("Có nhiều %s tên “%s”, chọn trong danh sách", what, v)
}

func (b *bookReader) day(v, what string) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return "", fmt.Errorf("Thiếu %s", what)
	}
	var d time.Time
	if n, err := strconv.ParseFloat(v, 64); err == nil && n > 40000 && n < 80000 {
		d, _ = excelize.ExcelDateToTime(math.Floor(n), false)
	} else {
		for _, f := range []string{"2/1/2006", "2-1-2006", "2006-01-02"} {
			if t, err := time.Parse(f, v); err == nil {
				d = t
				break
			}
		}
	}
	if d.IsZero() {
		return "", fmt.Errorf("Sai %s “%s”", what, v)
	}
	return d.Format("2006-01-02"), nil
}

func (b *bookReader) past(v string) (string, error) {
	d, err := b.day(v, "ngày")
	if err == nil && d > b.today.Format("2006-01-02") {
		return "", fmt.Errorf("Ngày ở tương lai")
	}
	return d, err
}

func num(v, what string, must bool) (float64, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		if must {
			return 0, fmt.Errorf("Thiếu %s", what)
		}
		return 0, nil
	}
	n, err := strconv.ParseFloat(v, 64)
	if err != nil || n < 0 || math.IsInf(n, 0) || math.IsNaN(n) || n > 1e12 {
		return 0, fmt.Errorf("Sai %s “%s”", what, v)
	}
	if must && n == 0 {
		return 0, fmt.Errorf("%s phải lớn hơn 0", what)
	}
	return n, nil
}

func clock(v string) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return "", nil
	}
	if n, err := strconv.ParseFloat(v, 64); err == nil && n >= 0 && !strings.Contains(v, ":") {
		if n >= 1 && n == math.Floor(n) && n < 24 { // gõ 8 thay vì 8:00
			return fmt.Sprintf("%02d:00", int(n)), nil
		}
		m := int(math.Round((n-math.Floor(n))*1440)) % 1440
		return fmt.Sprintf("%02d:%02d", m/60, m%60), nil
	}
	for _, f := range []string{"15:04", "15:04:05", "15h04"} {
		if t, err := time.Parse(f, strings.ToLower(v)); err == nil {
			return t.Format("15:04"), nil
		}
	}
	return "", fmt.Errorf("Sai giờ “%s”", v)
}

func pickOf(m map[string]string, v, what string) (string, error) {
	v = strings.TrimSpace(v)
	if v == "" {
		return "", fmt.Errorf("Thiếu %s", what)
	}
	for k, x := range m {
		if strings.EqualFold(k, v) {
			return x, nil
		}
	}
	return "", fmt.Errorf("Sai %s “%s”", what, v)
}

var (
	payOf   = map[string]string{"Tiền mặt": "CASH", "Chuyển khoản": "BANK", "Ghi nợ": "DEBT"}
	attOf   = map[string]string{"Có mặt": "PRESENT", "Nửa ngày": "HALF", "Nghỉ phép": "LEAVE", "Vắng": "ABSENT"}
	unitOf  = map[string]string{"Tấn": "TON", "Kiện": "PACKAGE", "Chuyến": "TRIP"}
	sideOf  = map[string]string{"Nhập": "IN", "Xuất": "OUT"}
	tripPay = map[string]string{"Tiền mặt": "CASH", "Vào lương": "PAYROLL"}
	cashOf  = map[string]string{"Thu": "IN", "Chi": "OUT"}
	autoCol = []string{"Mã hàng", "ĐVT ", "Giá niêm yết", "Thành tiền", "Kiểm tra", "Mã NV", "Phòng ban", "Số giờ"}
)

// parse đọc một dòng, lỗi đầu tiên gặp thì dừng.
func (b *bookReader) parse(sheet string, c cells) (r bookRow, err error) {
	try := func(e error) bool {
		if err == nil {
			err = e
		}
		return err == nil
	}
	var e error
	r.Date, e = b.past(c["Ngày"])
	try(e)
	r.Note = c["Ghi chú"]
	switch sheet {
	case "SALE":
		r.Order, r.No = 2, c["Số hóa đơn"]
		r.Text = c["Hàng bán"]
		r.In, e = clock(c["Giờ"])
		try(e)
		r.Item, e = b.find(b.d.lGoods, c["Hàng bán"], "hàng")
		try(e)
		r.Shop, e = b.shop(c["Điểm bán"])
		try(e)
		if c["Khách"] != "" {
			r.Cus, e = b.find(b.d.lCus, c["Khách"], "khách")
			try(e)
		}
		r.Qty, e = num(c["Số lượng"], "số lượng", true)
		try(e)
		r.Off, e = num(c["Giảm tiền"], "tiền giảm", false)
		try(e)
		r.Pay, e = pickOf(payOf, c["Thanh toán"], "cách thanh toán")
		try(e)
		if r.Pay == "DEBT" && r.Cus == 0 {
			try(fmt.Errorf("Ghi nợ thì phải chọn khách"))
		}
		if c["Giá khác"] != "" {
			n, e := num(c["Giá khác"], "giá", false)
			try(e)
			r.Price = &n
		} else if n, ok := b.price[strings.TrimSpace(c["Hàng bán"])]; ok {
			r.Price = &n // giá lúc tải sổ, là giá đã thu của khách
		}
		r.Text = strings.TrimSpace(fmt.Sprintf("%s × %s", c["Số lượng"], c["Hàng bán"]))
	case "STOCK":
		r.No, r.Partner, r.Lot = c["Số phiếu"], c["Nhà cung cấp / nơi nhận"], c["Số lô"]
		r.Kind, e = pickOf(sideOf, c["Loại"], "loại")
		try(e)
		r.Order = map[string]int{"IN": 1, "OUT": 3}[r.Kind]
		r.Site, e = b.find(b.d.lSite, c["Kho"], "kho")
		try(e)
		r.Item, e = b.find(b.d.lItems, c["Hàng"], "hàng")
		try(e)
		r.Qty, e = num(c["Số lượng"], "số lượng", true)
		try(e)
		for _, x := range b.d.items {
			if x.ID == r.Item && r.Item > 0 {
				if x.Track == "SERIAL" {
					try(fmt.Errorf("Hàng theo số serial, lập phiếu trên web rồi đánh dấu Đã nhập tay"))
				} else if x.Track == "LOT" && r.Kind == "IN" && r.Lot == "" {
					try(fmt.Errorf("Thiếu số lô"))
				}
			}
		}
		if c["Đơn giá"] != "" {
			n, e := num(c["Đơn giá"], "đơn giá", false)
			try(e)
			r.Price = &n
		}
		if c["Hạn dùng"] != "" {
			r.Expiry, e = b.day(c["Hạn dùng"], "hạn dùng")
			try(e)
		}
		r.Text = strings.TrimSpace(fmt.Sprintf("%s %s × %s", c["Loại"], c["Số lượng"], c["Hàng"]))
	case "ATT":
		r.Order = 4
		r.Item, e = b.find(b.d.lStaff, c["Nhân viên"], "nhân viên")
		try(e)
		r.In, e = clock(c["Giờ vào"])
		try(e)
		r.Out, e = clock(c["Giờ ra"])
		try(e)
		r.Kind, e = pickOf(attOf, c["Trạng thái"], "trạng thái")
		try(e)
		r.Text = strings.TrimSpace(c["Nhân viên"] + " " + c["Trạng thái"])
	case "TRIP":
		r.Order, r.Plate, r.Driver = 5, c["Biển số xe"], c["Lái xe"]
		r.Text = strings.TrimSpace(c["Biển số xe"] + " " + c["Số lượng"] + " " + c["ĐVT"] + " " + c["Loại hàng"])
		r.Kind, e = pickOf(sideOf, c["Chiều"], "chiều")
		try(e)
		if c["Loại hàng"] != "" {
			r.Item, e = b.find(b.d.lCT, c["Loại hàng"], "loại hàng")
			try(e)
		}
		r.Qty, e = num(c["Số lượng"], "số lượng", true)
		try(e)
		r.Unit, e = pickOf(unitOf, c["ĐVT"], "đơn vị")
		try(e)
		if c["Đơn giá"] != "" {
			n, e := num(c["Đơn giá"], "đơn giá", false)
			try(e)
			r.Price = &n
		}
		for _, v := range strings.FieldsFunc(c["Người bốc"], func(x rune) bool { return x == ',' || x == ';' || x == '\n' }) {
			if v = strings.TrimSpace(v); v != "" {
				id, e := b.find(b.d.lStaff, v, "người bốc")
				try(e)
				r.Workers = append(r.Workers, id)
			}
		}
		if len(r.Workers) == 0 {
			try(fmt.Errorf("Thiếu người bốc"))
		}
		r.Pay, e = pickOf(tripPay, c["Cách trả"], "cách trả")
		try(e)
	case "CASH":
		r.Order = 6
		r.Text = strings.TrimSpace(c["Loại"] + " " + c["Nội dung"] + " " + c["Khách / đối tác"])
		r.Kind, e = pickOf(cashOf, c["Loại"], "loại")
		try(e)
		r.Qty, e = num(c["Số tiền"], "số tiền", true)
		try(e)
		r.Pay, e = pickOf(payOf, c["Hình thức"], "hình thức")
		try(e)
		if err == nil && r.Kind == "IN" && c["Khách / đối tác"] != "" {
			if r.Cus, e = b.find(b.d.lCus, c["Khách / đối tác"], "khách"); e != nil {
				r.Cus = 0
			}
		}
		if err == nil && r.Cus == 0 {
			r.State, r.Msg = "SKIP", "Web chưa có sổ quỹ. Giữ lại trong sổ Excel."
		}
		if c["Nội dung"] != "" {
			r.Note = strings.TrimSpace(c["Nội dung"] + ". " + r.Note)
		}
	}
	return
}

func (b *bookReader) shop(v string) (int64, error) {
	if v == "" && len(b.d.lShop.list) == 1 {
		return b.d.lShop.id[b.d.lShop.list[0]], nil
	}
	return b.find(b.d.lShop, v, "điểm bán")
}

// readBook đọc cả sổ thành từng dòng có trạng thái.
func readBook(x *excelize.File, d bookData, today time.Time) (book, desk string, out []bookRow, err error) {
	raw := excelize.Options{RawCellValue: true}
	if book, _ = x.GetCellValue(bookIDSheet, bookIDCell); len(book) < 10 || len(book) > 60 {
		return "", "", nil, platform.BadRequest("Đây không phải sổ tải từ màn 1010, hoặc đã mất trang “%s”", bookIDSheet)
	}
	desk, _ = x.GetCellValue("Hướng dẫn", "B3")
	if desk = strings.TrimSpace(desk); len([]rune(desk)) > 100 {
		return "", "", nil, platform.BadRequest("Tên quầy tối đa 100 ký tự")
	}
	b := &bookReader{d: d, price: map[string]float64{}, today: today}
	ps, err := x.GetRows("DM Hàng bán", raw)
	if err != nil {
		return "", "", nil, platform.BadRequest("Sổ thiếu trang “DM Hàng bán”")
	}
	for i, p := range ps {
		if i >= bookFirst-1 && len(p) >= 6 {
			if n, e := strconv.ParseFloat(p[5], 64); e == nil {
				b.price[p[0]], b.price[p[1]] = n, n
			}
		}
	}
	for _, sh := range bookSheets {
		rows, e := x.GetRows(sh.name, raw)
		if e != nil || len(rows) < bookFirst-1 {
			return "", "", nil, platform.BadRequest("Sổ thiếu trang “%s”", sh.name)
		}
		head := rows[bookFirst-2]
		for i := bookFirst - 1; i < len(rows); i++ {
			c := cells{}
			for j, v := range rows[i] {
				if j < len(head) {
					h, _, _ := strings.Cut(head[j], " (") // "Người bốc (mã hoặc tên…)"
					c[h] = strings.TrimSpace(v)
				}
			}
			mark := c["Đã nhập tay"]
			delete(c, "Đã nhập tay")
			auto := autoCol
			if sh.code == "SALE" || sh.code == "STOCK" {
				auto = append(slices.Clone(autoCol), "ĐVT") // hai trang này ĐVT tự tra
			}
			if c.empty(auto...) {
				continue
			}
			for _, k := range auto {
				delete(c, k)
			}
			r, e := b.parse(sh.code, c)
			r.Sheet, r.Row = sh.code, i+1
			if e != nil {
				r.State, r.Msg = "ERROR", e.Error()
			}
			if mark != "" {
				r.State, r.Msg = "SKIP", "Đã nhập tay"
			}
			if r.State == "" {
				r.State = "READY"
			}
			j, _ := json.Marshal(c) // khóa của map xếp theo thứ tự nên cùng nội dung ra cùng mã
			h := sha1.Sum(j)
			r.Hash = hex.EncodeToString(h[:])
			r.Group = fmt.Sprintf("%s-%d", sh.code, r.Row)
			if r.No != "" {
				r.Group = strings.Join([]string{sh.code, r.Date, r.Kind, strings.ToUpper(r.No), fmt.Sprint(r.Shop, r.Site)}, "|")
			}
			out = append(out, r)
		}
	}
	tie(out)
	return
}

// tie: chứng từ có dòng lỗi thì cả chứng từ chờ; cùng số hóa đơn phải cùng khách, cùng cách trả.
func tie(rows []bookRow) {
	first, bad := map[string]int{}, map[string]bool{}
	for i := range rows {
		r := &rows[i]
		if r.State == "SKIP" || r.State == "OLD" {
			continue
		}
		if j, ok := first[r.Group]; !ok {
			first[r.Group] = i
		} else if r.State == "READY" && rows[j].State == "READY" && (rows[j].Cus != r.Cus || rows[j].Pay != r.Pay || rows[j].Partner != r.Partner) {
			r.State, r.Msg = "ERROR", fmt.Sprintf("Cùng số %s với dòng %d nhưng khác khách, đối tác hoặc cách thanh toán", r.No, rows[j].Row)
		}
		bad[r.Group] = bad[r.Group] || r.State == "ERROR"
	}
	for i := range rows {
		if r := &rows[i]; r.State == "READY" && bad[r.Group] {
			r.State, r.Msg = "ERROR", "Dòng khác của số "+r.No+" đang lỗi"
		}
	}
}

// markOld: dòng đã nạp ở lần trước.
func (s *Service) markOld(ctx context.Context, book, desk string, rows []bookRow) error {
	q, err := s.DB.Query(ctx, `SELECT sheet, row_no, hash, ref, desk FROM sys_book_row WHERE book = $1`, book)
	if err != nil {
		return err
	}
	old, err := pgx.CollectRows(q, pgx.RowToStructByPos[struct {
		Sheet     string
		Row       int
		Hash, Ref string
		Desk      string
	}])
	if err != nil {
		return err
	}
	at := map[string]int{}
	for i, r := range rows {
		at[fmt.Sprint(r.Sheet, r.Row)] = i
	}
	made := map[string]string{} // số chứng từ trong sổ → chứng từ đã lập
	for _, mine := range []bool{true, false} {
		for _, o := range old {
			i, ok := at[fmt.Sprint(o.Sheet, o.Row)]
			if !ok || mine != (o.Desk == desk) {
				continue
			}
			r := &rows[i]
			if r.State == "SKIP" || r.State == "DONE" {
				continue
			}
			if !mine { // cùng sổ, cùng dòng, cùng nội dung nhưng tên quầy khác: thường là đổi tên quầy rồi nạp lại
				if r.State == "READY" && !r.Force && r.Hash == o.Hash {
					r.State, r.Msg = "DUP", fmt.Sprintf("Dòng này đã nạp ở %s thành %s", map[bool]string{true: "bản chưa ghi tên quầy", false: "quầy " + o.Desk}[o.Desk == ""], o.Ref)
				}
				continue
			}
			made[r.Group] = o.Ref
			r.Ref, r.Msg = o.Ref, ""
			if r.State = "OLD"; r.Hash != o.Hash {
				r.State, r.Msg = "ERROR", "Dòng này đã nạp ("+o.Ref+") với nội dung khác. Sửa trên web; nếu đây là bản của quầy khác thì điền tên quầy ở trang Hướng dẫn."
			}
		}
	}
	for i := range rows {
		if r := &rows[i]; r.State == "READY" && !r.Force && made[r.Group] != "" {
			r.State, r.Msg = "DUP", fmt.Sprintf("Số %s đã nạp thành %s. Nạp dòng này sẽ thành chứng từ riêng.", r.No, made[r.Group])
		}
	}
	return nil
}

func (s *Service) checkBook(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("1010", rbac.Add); err != nil {
		return err
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBook)
	if err := r.ParseMultipartForm(maxBook); err != nil {
		return platform.BadRequest("File quá lớn hoặc không đọc được (tối đa 20 MB)")
	}
	f, h, err := r.FormFile("file")
	if err != nil {
		return platform.BadRequest("Chưa chọn file")
	}
	defer f.Close()
	x, err := excelize.OpenReader(f, excelize.Options{UnzipSizeLimit: 200 << 20})
	if err != nil {
		return platform.BadRequest("Không đọc được file. Lưu lại dạng .xlsx rồi thử lại.")
	}
	defer x.Close()
	d, err := loadBook(ctx, s.DB)
	if err != nil {
		return err
	}
	book, desk, rows, err := readBook(x, d, platform.Today())
	if err != nil {
		return err
	}
	if len(rows) == 0 {
		return platform.BadRequest("Sổ chưa có dòng nào")
	}
	if err := s.markOld(ctx, book, desk, rows); err != nil {
		return err
	}
	tie(rows)
	if err := s.markDup(ctx, book, desk, rows); err != nil {
		return err
	}
	name := []rune(h.Filename)
	var id int64
	b, _ := json.Marshal(rows)
	if err := s.DB.QueryRow(ctx, `INSERT INTO sys_book_job (user_id, file_name, book, desk, rows) VALUES ($1,$2,$3,$4,$5) RETURNING id`, p.UserID, string(name[:min(len(name), 300)]), book, desk, b).Scan(&id); err != nil {
		return err
	}
	return s.sendJob(w, ctx, p, id)
}

type bookJob struct {
	ID        int64           `json:"id"`
	File      string          `json:"file"`
	Desk      string          `json:"desk"`
	Status    string          `json:"status"`
	Total     int             `json:"total"`
	Done      int             `json:"done"`
	Rows      json.RawMessage `json:"rows"`
	CreatedAt time.Time       `json:"created_at"`
	User      string          `json:"user"`
	Stuck     bool            `json:"stuck"` // máy chủ khởi động lại giữa chừng: chạy tiếp được
}

const sqlJob = `SELECT j.id, j.file_name, j.desk, j.status, j.total, j.done, %s, j.created_at, u.username, j.status = 'RUNNING' AND j.updated_at < now() - interval '90 seconds' FROM sys_book_job j JOIN sys_user u ON u.id = j.user_id`

func (s *Service) sendJob(w http.ResponseWriter, ctx context.Context, p *rbac.Principal, id int64) error {
	rows, err := s.DB.Query(ctx, fmt.Sprintf(sqlJob, "j.rows")+` WHERE j.id = $1`, id)
	if err != nil {
		return err
	}
	j, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[bookJob])
	if err != nil {
		return err
	}
	platform.OK(w, j)
	return nil
}

func (s *Service) bookJob(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1010", rbac.View); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	return s.sendJob(w, r.Context(), p, id)
}

// bookJobs: các lần nạp gần đây và lần tải sổ gần nhất.
func (s *Service) bookJobs(w http.ResponseWriter, r *http.Request) error {
	if err := rbac.From(r.Context()).Require("1010", rbac.View); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), fmt.Sprintf(sqlJob, "'null'::jsonb")+` WHERE j.status <> 'CHECKED' ORDER BY j.id DESC LIMIT 20`)
	if err != nil {
		return err
	}
	js, err := pgx.CollectRows(rows, pgx.RowToStructByPos[bookJob])
	if err != nil {
		return err
	}
	var last *time.Time
	if err := s.DB.QueryRow(r.Context(), `SELECT max(created_at) FROM sys_audit_log WHERE feature_code = '1010' AND action = 'DOWNLOAD'`).Scan(&last); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"jobs": js, "last_download": last})
	return nil
}

func (s *Service) runBook(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	if err := p.Require("1010", rbac.Add); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Force []string `json:"force"` // các nhóm nghi trùng mà người nạp xác nhận vẫn nạp
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	var book, desk string
	var raw []byte
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		// Mỗi lúc một lượt nạp, để hai người không nạp trùng một sổ
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('sys-book'))`); err != nil {
			return err
		}
		var busy bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sys_book_job WHERE status = 'RUNNING' AND updated_at > now() - interval '90 seconds')`).Scan(&busy); err != nil {
			return err
		}
		if busy {
			return platform.Conflict("Đang có một sổ khác nạp dở, chờ xong rồi bấm lại")
		}
		err := tx.QueryRow(ctx, `UPDATE sys_book_job SET status = 'RUNNING', user_id = $2, done = 0, updated_at = now() WHERE id = $1 AND (status <> 'DONE' OR $3) RETURNING book, desk, rows`, id, p.UserID, len(in.Force) > 0).Scan(&book, &desk, &raw)
		if err == pgx.ErrNoRows {
			return platform.Conflict("Lượt này đã nạp xong. Muốn nạp phần còn lại thì chọn lại file.")
		}
		return err
	})
	if err != nil {
		return err
	}
	var rows []bookRow
	if err := json.Unmarshal(raw, &rows); err != nil {
		return err
	}
	for i := range rows {
		if r := &rows[i]; r.State == "DUP" && !r.Hard && slices.Contains(in.Force, r.Group) {
			r.State, r.Msg, r.Force = "READY", "", true
		}
	}
	platform.Audit(ctx, s.DB, p.UserID, "1010", "IMPORT", "sys_book_job", id, nil, map[string]any{"book": book, "desk": desk, "rows": len(rows), "force": in.Force}, platform.ClientIP(r))
	go s.runJob(context.WithoutCancel(ctx), p, id, book, desk, rows)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) runJob(ctx context.Context, p *rbac.Principal, id int64, book, desk string, rows []bookRow) {
	save := func(status string, done, total int) {
		b, _ := json.Marshal(rows)
		if _, err := s.DB.Exec(ctx, `UPDATE sys_book_job SET status = $2, done = $3, total = $4, rows = $5, updated_at = now() WHERE id = $1`, id, status, done, total, b); err != nil {
			slog.Error("nạp sổ dự phòng", "job", id, "err", err)
		}
	}
	done, total := 0, 0
	defer func() {
		if e := recover(); e != nil {
			slog.Error("nạp sổ dự phòng hỏng giữa chừng", "job", id, "err", e)
			for i := range rows {
				if rows[i].State == "READY" {
					rows[i].State, rows[i].Msg = "ERROR", "Máy chủ gặp lỗi giữa chừng. Nạp lại sổ để chạy tiếp."
				}
			}
			save("DONE", done, total)
		}
	}()
	// Chạy lại sau khi máy chủ khởi động lại: dòng đã nạp thì bỏ qua
	err := s.markOld(ctx, book, desk, rows)
	if err == nil { // giữa lúc xem trước và lúc bấm nạp có thể có người vừa nhập trên web
		err = s.markDup(ctx, book, desk, rows)
	}
	if err != nil { // không dò được trùng thì không nạp
		slog.Error("nạp sổ dự phòng", "job", id, "err", err)
		for i := range rows {
			if rows[i].State == "READY" {
				rows[i].State, rows[i].Msg = "ERROR", "Chưa nạp vì không dò được dữ liệu trùng. Thử nạp lại."
			}
		}
	}
	type group struct {
		order int
		date  string
		rows  []*bookRow
	}
	var gs []*group
	at := map[string]*group{}
	for i := range rows {
		r := &rows[i]
		if r.State != "READY" {
			continue
		}
		g := at[r.Group]
		if g == nil {
			g = &group{order: r.Order, date: r.Date}
			at[r.Group], gs = g, append(gs, g)
		}
		g.rows = append(g.rows, r)
	}
	// Theo ngày; trong ngày thì nhập kho trước khi bán, bán trước khi xuất
	slices.SortStableFunc(gs, func(a, b *group) int {
		if a.date != b.date {
			return strings.Compare(a.date, b.date)
		}
		return a.order - b.order
	})
	total = len(gs)
	save("RUNNING", 0, total)
	last := time.Now()
	for _, g := range gs {
		ref, warn, err := s.replayGroup(ctx, p, rowKey(book, desk, g.rows[0]), g.rows)
		for _, r := range g.rows {
			if err != nil {
				r.State, r.Msg = "ERROR", err.Error()
				continue
			}
			r.State, r.Ref, r.Msg = "DONE", ref, warn
			if _, e := s.DB.Exec(ctx, `INSERT INTO sys_book_row (book, desk, sheet, row_no, hash, ref, job_id) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`, book, desk, r.Sheet, r.Row, r.Hash, ref, id); e != nil {
				slog.Error("nạp sổ dự phòng: không ghi được dấu đã nạp", "job", id, "err", e)
			}
		}
		done++
		if time.Since(last) > 700*time.Millisecond {
			save("RUNNING", done, total)
			last = time.Now()
		}
	}
	save("DONE", done, total)
}

// rowKey: mã gửi của chứng từ, để cùng một dòng không bao giờ lập ra hai chứng từ.
func rowKey(book, desk string, r *bookRow) string {
	h := sha1.Sum([]byte(fmt.Sprintf("%s|%s|%s|%d", book, desk, r.Sheet, r.Row)))
	return "so-" + hex.EncodeToString(h[:])
}

// call gọi một API của app ngay trong máy chủ, bằng quyền của người nạp sổ.
func (s *Service) call(ctx context.Context, p *rbac.Principal, method, path string, body, out any) error {
	b, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req := httptest.NewRequest(method, path, bytes.NewReader(b)).WithContext(rbac.With(context.WithValue(ctx, chi.RouteCtxKey, chi.NewRouteContext()), p))
	req.RemoteAddr = "127.0.0.1:0"
	w := httptest.NewRecorder()
	s.Replay.ServeHTTP(w, req)
	if w.Code >= 400 {
		var e struct {
			Error struct {
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(w.Body.Bytes(), &e) != nil || e.Error.Message == "" {
			return fmt.Errorf("Lỗi %d ở %s", w.Code, path)
		}
		return fmt.Errorf("%s", e.Error.Message)
	}
	if out == nil {
		return nil
	}
	return json.Unmarshal(w.Body.Bytes(), out)
}

// replayGroup lập một chứng từ từ các dòng cùng nhóm. Trả số chứng từ và lưu ý.
func (s *Service) replayGroup(ctx context.Context, p *rbac.Principal, key string, rows []*bookRow) (ref, warn string, err error) {
	r := rows[0]
	d, err := platform.ParseDate(r.Date)
	if err != nil {
		return "", "", err
	}
	ctx = platform.WithBookDay(ctx, d)
	from := "Sổ dự phòng"
	if r.No != "" {
		from += " số " + r.No
	}
	note := strings.Trim(from+". "+r.Note, ". ")
	type m = map[string]any
	switch r.Sheet {
	case "SALE":
		lines, off, total := []m{}, 0.0, saleTotal(rows)
		for _, x := range rows {
			lines = append(lines, m{"sku_id": x.Item, "qty": x.Qty, "price": x.Price, "note": map[bool]string{true: x.Note, false: ""}[len(rows) > 1]})
			off += math.Round(x.Off)
		}
		var cus any
		if r.Cus > 0 {
			cus = r.Cus
		}
		pays := []m{}
		if r.Pay != "DEBT" && total > 0 {
			pays = append(pays, m{"method": r.Pay, "amount": total})
		}
		var o struct {
			ID    int64    `json:"id"`
			Short []string `json:"short"`
		}
		if err = s.call(ctx, p, "POST", "/sales/pos", m{"client_key": key, "shop_id": r.Shop, "customer_id": cus, "lines": lines, "discount": off, "vat_percent": 0, "do": "pay", "pays": pays, "total": total, "note": note}, &o); err != nil {
			return
		}
		if len(o.Short) > 0 {
			warn = "Kho không đủ để trừ: " + strings.Join(o.Short, "; ")
		}
		return s.codeOf(ctx, `SELECT code FROM sl_sale WHERE id = $1`, o.ID), warn, nil
	case "STOCK":
		return s.replayStock(ctx, p, key, note, rows)
	case "ATT":
		var have bool
		if err = s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM att_record WHERE employee_id = $1 AND work_date = $2)`, r.Item, r.Date).Scan(&have); err != nil {
			return
		}
		if have {
			return "", "", fmt.Errorf("Web đã có công ngày này của người này, không ghi đè. Cần đổi thì sửa ở 1101.")
		}
		if platform.Param(ctx, s.DB, "ATT_EDIT_SAME_DAY", "1") == "1" && !d.Equal(platform.Today()) { // ngày cũ phải qua duyệt như khai báo bù
			var o struct {
				No string `json:"req_no"`
			}
			err = s.call(ctx, p, "POST", "/attendance/adjust", m{"employee_id": r.Item, "work_date": r.Date, "status_req": r.Kind, "check_in": r.In, "check_out": r.Out, "reason": note}, &o)
			return o.No, "Đã qua ngày nên thành khai báo bù, chờ duyệt ở 1102", err
		}
		err = s.call(ctx, p, "PUT", "/attendance/daily", m{"date": r.Date, "items": []m{{"employee_id": r.Item, "status": r.Kind, "check_in": r.In, "check_out": r.Out, "note": note}}}, nil)
		return "Công " + d.Format("02/01"), "", err
	case "TRIP":
		ws := []m{}
		for _, id := range r.Workers {
			ws = append(ws, m{"employee_id": id, "ratio": 1})
		}
		var ct any
		if r.Item > 0 {
			ct = r.Item
		}
		var o struct {
			No string `json:"trip_no"`
		}
		err = s.call(ctx, p, "POST", "/loading/trips", m{"trip_date": r.Date, "direction": r.Kind, "vehicle_plate": r.Plate, "driver_name": r.Driver, "cargo_type_id": ct, "quantity": r.Qty, "unit": r.Unit, "unit_price": r.Price, "price_override_reason": from, "pay_method": r.Pay, "workers": ws, "note": note}, &o)
		return o.No, "Chuyến ở trạng thái Nháp, xác nhận ở 1401", err
	case "CASH":
		var o struct {
			No string `json:"receipt_no"`
		}
		err = s.call(ctx, p, "POST", "/sales/receipts", m{"client_key": key, "customer_id": r.Cus, "received_on": r.Date, "amount": r.Qty, "method": r.Pay, "note": note}, &o)
		return o.No, "", err
	}
	return "", "", fmt.Errorf("Không biết trang %s", r.Sheet)
}

// lineMoney: thành tiền một dòng, làm tròn y như lúc bán ở quầy.
func lineMoney(x *bookRow) float64 {
	return math.Round(math.Round(x.Qty*math.Round(*x.Price*100)/100*1e4) / 1e4)
}

func (s *Service) codeOf(ctx context.Context, sql string, id int64) (c string) {
	if s.DB.QueryRow(ctx, sql, id).Scan(&c) != nil || c == "" {
		c = fmt.Sprintf("#%d", id)
	}
	return
}

// replayStock lập phiếu nhập hoặc xuất rồi hoàn tất. Không hoàn tất được thì phiếu vẫn còn, chờ xử lý ở 1712, 1713.
func (s *Service) replayStock(ctx context.Context, p *rbac.Principal, key, note string, rows []*bookRow) (ref, warn string, err error) {
	type m = map[string]any
	r, lines := rows[0], []m{}
	if r.Kind == "IN" {
		all := []int{}
		for i, x := range rows {
			var exp any
			if x.Expiry != "" {
				exp = x.Expiry
			}
			lines, all = append(lines, m{"item_id": x.Item, "qty": x.Qty, "lot_no": x.Lot, "expiry_date": exp, "unit_cost": x.Price, "note": x.Note}), append(all, i)
		}
		var o struct {
			Placed []struct {
				Line int   `json:"line"`
				Unit int64 `json:"unit_id"`
				Slot int   `json:"slot_no"`
			} `json:"placed"`
			Left     []int    `json:"left"`
			Warnings []string `json:"warnings"`
		}
		if err = s.call(ctx, p, "POST", "/wh/putaway", m{"site_id": r.Site, "place": all, "lines": lines}, &o); err != nil {
			return
		}
		if len(o.Left) > 0 {
			return "", "", fmt.Errorf("Kho không còn chỗ xếp: %s. Lập phiếu ở 1712 rồi đánh dấu Đã nhập tay.", strings.Join(o.Warnings, "; "))
		}
		for _, x := range o.Placed {
			lines[x.Line]["unit_id"] = x.Unit
			if x.Slot > 0 {
				lines[x.Line]["slot_no"] = x.Slot
			}
		}
	} else {
		ask := []m{}
		for _, x := range rows {
			ask = append(ask, m{"item_id": x.Item, "qty": x.Qty})
		}
		var o struct {
			Lots []struct {
				ID   int64 `json:"lot_id"`
				Item int64 `json:"item_id"`
			} `json:"lots"`
			Takes map[int64]struct {
				Qty     float64  `json:"qty"`
				Serials []string `json:"serials"`
			} `json:"takes"`
			Missing []string `json:"missing"`
		}
		if err = s.call(ctx, p, "POST", "/wh/allot", m{"site_id": r.Site, "lines": ask}, &o); err != nil {
			return
		}
		if len(o.Missing) > 0 {
			return "", "", fmt.Errorf("Kho không đủ hàng: %s", strings.Join(o.Missing, "; "))
		}
		for _, l := range o.Lots {
			lines = append(lines, m{"item_id": l.Item, "lot_id": l.ID, "qty": o.Takes[l.ID].Qty, "serials": o.Takes[l.ID].Serials})
		}
	}
	var doc struct {
		ID   int64  `json:"id"`
		Code string `json:"code"`
	}
	if err = s.call(ctx, p, "POST", "/wh/docs", m{"kind": r.Kind, "site_id": r.Site, "doc_date": r.Date, "ref_type": map[string]string{"IN": "PURCHASE", "OUT": "DELIVERY"}[r.Kind], "ref_no": r.No, "partner": r.Partner, "note": note, "client_key": key, "confirm": true, "lines": lines}, &doc); err != nil {
		for i, x := range rows { // “Dòng 1” của phiếu → dòng trong Excel
			if rest, ok := strings.CutPrefix(err.Error(), fmt.Sprintf("Dòng %d ", i+1)); ok && r.Kind == "IN" {
				return "", "", fmt.Errorf("Dòng %d %s", x.Row, rest)
			}
		}
		return
	}
	for _, step := range []string{"submit", "approve", "finish"} {
		if e := s.call(ctx, p, "POST", "/wh/docs/step", m{"kind": r.Kind, "ids": []int64{doc.ID}, "step": step, "confirm": true}, nil); e != nil {
			return doc.Code, fmt.Sprintf("Đã lập phiếu nhưng chưa hoàn tất: %s. Xử lý tiếp ở %s.", e, map[string]string{"IN": "1712", "OUT": "1713"}[r.Kind]), nil
		}
	}
	return doc.Code, "", nil
}
