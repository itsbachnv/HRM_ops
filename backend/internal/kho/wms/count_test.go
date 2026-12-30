package wms

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
)

// Kiểm kê trên PostgreSQL thật, mỗi ca chạy trong một giao dịch rồi hủy.
// Cần PostgreSQL đã chạy migration: WMS_TEST_DB=postgres://… go test ./internal/kho/wms
type bench struct {
	t                *testing.T
	tx               pgx.Tx
	ctx              context.Context
	uid, site        int64
	a, b             int64 // hai khu không chia nhỏ
	plain, lot, sern int64 // hàng không theo dõi, theo lô, theo serial
}

func openBench(t *testing.T) *bench {
	dsn := os.Getenv("WMS_TEST_DB")
	if dsn == "" {
		t.Skip("chưa đặt WMS_TEST_DB")
	}
	ctx := context.Background()
	db, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { tx.Rollback(ctx); db.Close() })
	x := &bench{t: t, tx: tx, ctx: ctx}
	x.scan(&x.uid, `INSERT INTO sys_user (username, password_hash) VALUES ('kk-test', 'x') RETURNING id`)
	x.scan(&x.site, `INSERT INTO wh_site (code, name) VALUES ('KKT', 'Kho thử') RETURNING id`)
	var root int64
	x.scan(&root, `INSERT INTO wh_unit (site_id, kind, code, name) VALUES ($1,'ROOT','KKT','Kho thử') RETURNING id`, x.site)
	x.scan(&x.a, `INSERT INTO wh_unit (site_id, parent_id, kind, code, name) VALUES ($1,$2,'AREA','A','A') RETURNING id`, x.site, root)
	x.scan(&x.b, `INSERT INTO wh_unit (site_id, parent_id, kind, code, name) VALUES ($1,$2,'AREA','B','B') RETURNING id`, x.site, root)
	x.scan(&x.plain, `INSERT INTO wh_item (code, name) VALUES ('KK-P','Thường') RETURNING id`)
	x.scan(&x.lot, `INSERT INTO wh_item (code, name, tracking) VALUES ('KK-L','Lô','LOT') RETURNING id`)
	x.scan(&x.sern, `INSERT INTO wh_item (code, name, tracking) VALUES ('KK-S','Serial','SERIAL') RETURNING id`)
	return x
}
func (x *bench) scan(to any, sql string, args ...any) {
	x.t.Helper()
	if err := x.tx.QueryRow(x.ctx, sql, args...).Scan(to); err != nil {
		x.t.Fatalf("%v\n%s", err, sql)
	}
}
func (x *bench) ok(err error) {
	x.t.Helper()
	if err != nil {
		x.t.Fatal(err)
	}
}
func (x *bench) fails(err error, part string) {
	x.t.Helper()
	if err == nil || !strings.Contains(err.Error(), part) {
		x.t.Fatalf("muốn lỗi có %q, nhận %v", part, err)
	}
}

// post lập phiếu nhập / xuất rồi chạy tới `to`, trả id các dòng.
func (x *bench) post(kind string, l *lineInput, steps ...string) *docT {
	x.t.Helper()
	v := &docInput{Kind: kind, Site: x.site, Date: platform.Today().Format("2006-01-02"), Lines: []*lineInput{l}}
	out, err := putDoc(x.ctx, x.tx, x.uid, 0, v)
	x.ok(err)
	d := &docT{ID: out.ID, Site: x.site, Kind: kind, Status: "DRAFT", user: x.uid}
	for _, s := range steps {
		d.lines, d.lineIDs, err = readLines(x.ctx, x.tx, d.ID)
		x.ok(err)
		x.ok(step(x.ctx, x.tx, d, s, true, readModes(x.ctx, x.tx)))
	}
	return d
}
func (x *bench) in(item, unit int64, qty float64, lotNo string, serials ...string) (lot int64) {
	x.t.Helper()
	d := x.post("IN", &lineInput{Item: item, Qty: qty, Unit: &unit, LotNo: lotNo, Serials: serials}, "submit", "approve", "finish")
	x.scan(&lot, `SELECT new_lot_id FROM wh_doc_line WHERE doc_id = $1`, d.ID)
	return
}
func (x *bench) out(item, lot int64, qty float64, serials ...string) {
	x.t.Helper()
	x.post("OUT", &lineInput{Item: item, Lot: &lot, Qty: qty, Serials: serials}, "submit", "approve", "finish")
}

// ago lùi mọi bút toán đã ghi về trước, vì trong một giao dịch now() đứng yên.
func (x *bench) ago(d string) {
	x.t.Helper()
	_, err := x.tx.Exec(x.ctx, `UPDATE wh_move SET at = at - $1::interval WHERE site_id = $2`, d, x.site)
	x.ok(err)
	_, err = x.tx.Exec(x.ctx, `UPDATE wh_lot SET received_at = received_at - $1::interval WHERE unit_id IN ($2,$3)`, d, x.a, x.b)
	x.ok(err)
}
func (x *bench) sheet(day time.Time, units ...int64) *countT {
	x.t.Helper()
	c := &countT{Site: x.site, Date: day, user: x.uid}
	x.scan(&c.Code, `SELECT 'KK-' || nextval('wh_count_id_seq')`)
	x.scan(&c.ID, `INSERT INTO wh_count (code, site_id, count_date, created_by, created_at) VALUES ($1,$2,$3,$4, now() - interval '9 days') RETURNING id`, c.Code, x.site, day, x.uid)
	x.ok(addPlaces(x.ctx, x.tx, c, units))
	return c
}
func (x *bench) line(c *countT, lot int64) (id int64) {
	x.t.Helper()
	x.scan(&id, `SELECT id FROM wh_count_line WHERE count_id = $1 AND lot_id = $2`, c.ID, lot)
	return
}
func (x *bench) mark(c *countT, lot int64, qty, age float64) {
	x.t.Helper()
	x.ok(putMark(x.ctx, x.tx, c, mark{Line: x.line(c, lot), Qty: &qty, Age: age}))
}
func (x *bench) see(c *countT, lot int64, sn string, found bool) {
	x.t.Helper()
	var id int64
	x.scan(&id, `SELECT id FROM wh_count_serial WHERE line_id = $1 AND serial_no = $2`, x.line(c, lot), sn)
	x.ok(putMark(x.ctx, x.tx, c, mark{Serial: id, Found: &found}))
}
func (x *bench) finish(c *countT) error {
	_, err := finishCount(x.ctx, x.tx, c)
	return err
}

// total trả tồn của lô, đồng thời kiểm sổ biến động luôn khớp.
func (x *bench) total(lot int64) (v float64) {
	x.t.Helper()
	var sum float64
	x.scan(&v, `SELECT total::float8 FROM wh_lot WHERE id = $1`, lot)
	x.scan(&sum, `SELECT COALESCE(sum(qty),0)::float8 FROM wh_move WHERE lot_id = $1`, lot)
	if !near(v, sum) {
		x.t.Fatalf("lô %d: tồn %v, tổng sổ %v", lot, v, sum)
	}
	return
}
func (x *bench) want(lot int64, v float64) {
	x.t.Helper()
	if got := x.total(lot); !near(got, v) {
		x.t.Fatalf("lô %d: muốn tồn %v, nhận %v", lot, v, got)
	}
}

func TestCountBasic(t *testing.T) {
	x := openBench(t)
	l1, l2 := x.in(x.lot, x.a, 100, "L1"), x.in(x.lot, x.a, 50, "L2")
	x.ago("1 day")
	c := x.sheet(platform.Today(), x.a, x.b)
	x.fails(x.finish(c), "Chưa đếm xong: A, B")
	x.mark(c, l1, 97, 0)
	x.mark(c, l2, 0, 0)
	x.fails(x.finish(c), "Chưa đếm xong: B")
	x.ok(putMark(x.ctx, x.tx, c, mark{Unit: x.b, Empty: true}))
	x.fails(putMark(x.ctx, x.tx, c, mark{Unit: x.a, Empty: true}), "có hàng trong sổ")
	x.ok(x.finish(c))
	x.want(l1, 97)
	x.want(l2, 0)
	var sys float64
	x.scan(&sys, `SELECT system::float8 FROM wh_count_line WHERE count_id = $1 AND lot_id = $2`, c.ID, l1)
	if sys != 100 {
		t.Fatal(sys)
	}
	_, err := openCount(x.ctx, x.tx, c.ID)
	x.fails(err, "đã hoàn tất")
}

// Đếm lúc còn 100, sau đó xuất 30 rồi mới hoàn tất: không được cộng 30 đã xuất trở lại.
func TestCountThenIssue(t *testing.T) {
	x := openBench(t)
	l1 := x.in(x.lot, x.a, 100, "L1")
	x.ago("1 day")
	c := x.sheet(platform.Today(), x.a)
	x.mark(c, l1, 98, 3600)
	x.out(x.lot, l1, 30)
	x.ok(x.finish(c))
	x.want(l1, 68)
}

// Phiếu lập cho hôm qua so với tồn cuối hôm qua; hàng nhập hôm nay không nằm trên phiếu.
func TestCountYesterday(t *testing.T) {
	x := openBench(t)
	l1 := x.in(x.lot, x.a, 100, "L1")
	x.ago("3 days")
	x.out(x.lot, l1, 40)
	l2 := x.in(x.lot, x.a, 7, "MOI")
	c := x.sheet(platform.Today().AddDate(0, 0, -1), x.a)
	var n int
	x.scan(&n, `SELECT count(*) FROM wh_count_line WHERE count_id = $1`, c.ID)
	if n != 1 {
		t.Fatalf("phiếu hôm qua phải có 1 dòng, có %d", n)
	}
	x.mark(c, l1, 95, 0)
	x.ok(x.finish(c))
	x.want(l1, 55) // 95 cuối hôm qua − 40 hôm nay
	x.want(l2, 7)

	c = x.sheet(platform.Today().AddDate(0, 0, -1), x.a)
	x.mark(c, l1, 30, 0)
	x.fails(x.finish(c), "đã xuất nhiều hơn số đếm được")
}

// Hai phiếu cùng thấy một chỗ lệch: chỉ điều chỉnh một lần. Phiếu ngày cũ hoàn tất sau không đè số của phiếu mới.
func TestCountTwice(t *testing.T) {
	x := openBench(t)
	l1 := x.in(x.lot, x.a, 100, "L1")
	x.ago("5 days")
	a, b, old := x.sheet(platform.Today(), x.a), x.sheet(platform.Today(), x.a), x.sheet(platform.Today().AddDate(0, 0, -2), x.a)
	x.mark(a, l1, 90, 7200)
	x.mark(b, l1, 90, 3600)
	x.mark(old, l1, 95, 0)
	x.ok(x.finish(a))
	x.want(l1, 90)
	x.ok(x.finish(b))
	x.want(l1, 90)
	x.ok(x.finish(old))
	x.want(l1, 90)
	var posted bool
	x.scan(&posted, `SELECT posted FROM wh_count_line WHERE count_id = $1`, old.ID)
	if posted {
		t.Fatal("phiếu cũ không được ghi vào tồn")
	}
}

func TestCountBooked(t *testing.T) {
	x := openBench(t)
	l1 := x.in(x.plain, x.a, 10, "")
	x.ago("1 day")
	x.post("OUT", &lineInput{Item: x.plain, Lot: &l1, Qty: 8}, "submit", "approve")
	c := x.sheet(platform.Today(), x.a)
	x.mark(c, l1, 5, 0)
	x.fails(x.finish(c), "phiếu khác đang giữ 8")
}

func TestCountSerial(t *testing.T) {
	x := openBench(t)
	l1 := x.in(x.sern, x.a, 3, "", "S1", "S2", "S3")
	l2 := x.in(x.sern, x.b, 1, "", "S9")
	x.ago("1 day")
	c := x.sheet(platform.Today(), x.a)
	x.see(c, l1, "S1", true)
	x.fails(x.finish(c), "Chưa đếm xong")
	x.see(c, l1, "S2", false)
	x.see(c, l1, "S3", true)
	extra := func(sn string) {
		_, err := x.tx.Exec(x.ctx, `INSERT INTO wh_count_serial (line_id, serial_no, known, found) VALUES ($1,$2,false,true)`, x.line(c, l1), sn)
		x.ok(err)
		x.ok(tally(x.ctx, x.tx, c, x.line(c, l1), 0))
	}
	extra("S4")
	x.out(x.sern, l1, 1, "S3") // xuất sau khi đếm: không coi là thừa
	sp, err := x.tx.Begin(x.ctx)
	x.ok(err)
	extra("S9")
	x.fails(x.finish(c), "đang ở B")
	x.ok(sp.Rollback(x.ctx))
	x.ok(x.finish(c))
	x.want(l1, 2) // S1, S4
	x.want(l2, 1)
	var got string
	x.scan(&got, `SELECT string_agg(serial_no || ':' || status, ' ' ORDER BY serial_no) FROM wh_serial WHERE lot_id = $1`, l1)
	if got != "S1:IN S2:SCRAP S3:OUT S4:IN" {
		t.Fatal(got)
	}

	c = x.sheet(platform.Today(), x.a) // S2 thấy lại
	x.see(c, l1, "S1", true)
	x.see(c, l1, "S4", true)
	extra("S2")
	x.ok(x.finish(c))
	x.want(l1, 3)
}

func TestCountExtraAndSync(t *testing.T) {
	x := openBench(t)
	l1 := x.in(x.lot, x.a, 10, "L1")
	_, err := x.tx.Exec(x.ctx, `UPDATE wh_lot SET unit_cost = 1500 WHERE id = $1`, l1)
	x.ok(err)
	x.ago("1 day")
	c := x.sheet(platform.Today(), x.a)
	l2 := x.in(x.lot, x.a, 5, "L2") // nhập thêm khi chưa đếm dòng nào: phiếu tự có
	x.ok(syncCount(x.ctx, x.tx, c))
	x.mark(c, l1, 10, 0)
	x.in(x.lot, x.a, 5, "L3") // đã đếm dở chỗ này: không thêm nữa
	x.ok(syncCount(x.ctx, x.tx, c))
	x.mark(c, l2, 5, 0)
	_, err = x.tx.Exec(x.ctx, `INSERT INTO wh_count_line (count_id,unit_id,item_id,lot_no,counted,counted_at,counted_by) VALUES ($1,$2,$3,'LA',4,now(),$4)`, c.ID, x.a, x.lot, x.uid)
	x.ok(err)
	x.ok(x.finish(c))
	var got string
	x.scan(&got, `SELECT string_agg(lot_no || '=' || total::float8 || '@' || COALESCE(unit_cost::float8::text,'-'), ' ' ORDER BY lot_no) FROM wh_lot WHERE unit_id = $1`, x.a)
	if got != "L1=10@1500 L2=5@- L3=5@- LA=4@1500" {
		t.Fatal(got)
	}
	var id int64
	x.scan(&id, `SELECT new_lot_id FROM wh_count_line WHERE count_id = $1 AND lot_no = 'LA'`, c.ID)
	x.want(id, 4)
}
