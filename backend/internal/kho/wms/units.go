package wms

import (
	"context"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Cây vị trí theo đặc tả Warehouse Structure: khai vị trí, kệ, sức chứa, ngừng dùng, xóa.

type unitInput struct {
	Parent   int64    `json:"parent_id"`
	Rack     bool     `json:"rack"`
	Code     string   `json:"code"`
	Name     string   `json:"name"`
	Capacity *float64 `json:"capacity"`
	MaxKg    *float64 `json:"max_kg"`
	Length   *float64 `json:"length"`
	Width    *float64 `json:"width"`
	Height   *float64 `json:"height"`
	RackKind string   `json:"rack_kind"`
	Sections int      `json:"sections"`
	SectionW float64  `json:"section_w"`
	Depth    float64  `json:"depth"`
	Levels   int      `json:"levels"`
	RackH    float64  `json:"rack_h"`
	PerLevel int      `json:"per_level"`
	Deep     int      `json:"deep"`
	Note     string   `json:"note"`
	Active   *bool    `json:"is_active"`

	site int64
	kind string
}

func cellCode(rack string, section, level int) string {
	return fmt.Sprintf("%s-%02d-%d", rack, section, level)
}

// cellCap: m³ một ô = bề rộng khoang × chiều sâu × chiều cao một tầng.
func (v *unitInput) cellCap() float64 {
	return round4(v.SectionW * v.Depth * v.RackH / float64(v.Levels))
}

func (v *unitInput) check() error {
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&v.Code, 50, "Mã vị trí"}, {&v.Name, 200, "Tên vị trí"}, {&v.Note, 1000, "Ghi chú"}} {
		if err := clean(x.v, x.n, x.l); err != nil {
			return err
		}
	}
	if v.Code == "" {
		return platform.BadRequest("Nhập mã vị trí")
	}
	v.Name = nz(v.Name, v.Code)
	for _, x := range []**float64{&v.Capacity, &v.MaxKg, &v.Length, &v.Width, &v.Height} {
		if *x != nil && (**x <= 0 || **x > 1e7) {
			if **x != 0 {
				return platform.BadRequest("Kích thước, sức chứa và giới hạn tải phải lớn hơn 0")
			}
			*x = nil
		}
	}
	if !v.Rack {
		if v.Length != nil && v.Width != nil && v.Height != nil {
			c := round4(*v.Length * *v.Width * *v.Height)
			v.Capacity = &c
		}
		return nil
	}
	if !in(v.RackKind, "PALLET", "SHELF", "CASSETTE", "CANTILEVER", "FLOOR") {
		return platform.BadRequest("Chọn loại kệ")
	}
	for _, x := range []struct {
		n      float64
		lo, hi float64
		l      string
	}{{float64(v.Sections), 1, 40, "Số khoang"}, {v.SectionW, .3, 12, "Rộng một khoang (m)"}, {v.Depth, .2, 12, "Sâu (m)"}, {float64(v.Levels), 1, 20, "Số tầng"},
		{v.RackH, .3, 40, "Cao (m)"}, {float64(v.PerLevel), 1, 12, "Số chỗ cạnh nhau"}, {float64(v.Deep), 1, 4, "Số chỗ theo chiều sâu"}} {
		if x.n < x.lo-eps || x.n > x.hi+eps {
			return platform.BadRequest("%s phải từ %s đến %s", x.l, strconv.FormatFloat(x.lo, 'f', -1, 64), strconv.FormatFloat(x.hi, 'f', -1, 64))
		}
	}
	c := round4(v.cellCap() * float64(v.Sections*v.Levels))
	v.Capacity, v.Length, v.Width, v.Height = &c, nil, nil, nil
	return nil
}

func (s *Service) saveUnit(w http.ResponseWriter, r *http.Request) error {
	id, err := pathID(r)
	if err != nil {
		return err
	}
	op := byte(rbac.Add)
	if id > 0 {
		op = rbac.Edit
	}
	p, err := need(r, "1717", op)
	if err != nil {
		return err
	}
	var v unitInput
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	if err := v.check(); err != nil {
		return err
	}
	var warn []string
	ctx := r.Context()
	if err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) (err error) {
		if err = lock(ctx, tx); err == nil {
			id, warn, err = putUnit(ctx, tx, id, &v)
		}
		return
	}); err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1717", map[bool]string{true: "INSERT", false: "UPDATE"}[op == rbac.Add], "wh_unit", id, v)
	platform.OK(w, map[string]any{"id": id, "warnings": warn})
	return nil
}

const holdsGoods = `(EXISTS (SELECT 1 FROM wh_lot WHERE unit_id = $1 AND total > 0) OR EXISTS (SELECT 1 FROM wh_doc_line l JOIN wh_doc d ON d.id = l.doc_id WHERE l.unit_id = $1 AND d.status <> 'DONE'))`

func putUnit(ctx context.Context, tx pgx.Tx, id int64, v *unitInput) (int64, []string, error) {
	active := v.Active == nil || *v.Active
	oldCode, oldTotal := "", 0.0
	grows := id == 0 // lần lưu bị kiểm sức chứa (R9)
	if id == 0 {
		var pk string
		var busy bool
		if err := tx.QueryRow(ctx, `SELECT site_id, kind, `+holdsGoods+` FROM wh_unit WHERE id = $1`, v.Parent).Scan(&v.site, &pk, &busy); err != nil {
			return 0, nil, platform.BadRequest("Chọn vị trí cha")
		}
		if pk == "RACK" {
			return 0, nil, platform.BadRequest("Kệ chỉ chứa ô do hệ thống sinh; muốn thêm ô thì tăng số khoang hoặc số tầng")
		}
		if pk == "CELL" && v.Rack {
			return 0, nil, platform.BadRequest("Không đặt kệ trong ô của kệ khác")
		}
		if pk == "ROOT" { // hàng cất thẳng vào kho lúc chưa có kệ thì ở lại đó, chờ phiếu chuyển đưa lên kệ; chỉ chặn khi còn phiếu đang mở
			var open bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wh_doc_line l JOIN wh_doc d ON d.id = l.doc_id WHERE l.unit_id = $1 AND d.status <> 'DONE')`, v.Parent).Scan(&open); err != nil {
				return 0, nil, err
			}
			if open {
				return 0, nil, platform.Conflict("Còn phiếu đang mở cất hàng thẳng vào kho. Hoàn tất hoặc xóa phiếu đó rồi mới chia kho thành kệ, khu")
			}
		} else if busy {
			return 0, nil, platform.Conflict("Vị trí cha đang chứa hàng hoặc có phiếu đang mở, chuyển hàng đi trước khi chia nhỏ")
		}
		v.kind = "AREA"
		if v.Rack {
			v.kind = "RACK"
		}
	} else {
		var oldCap *float64
		var oldActive, busy bool
		if err := tx.QueryRow(ctx, `SELECT site_id, COALESCE(parent_id,0), kind, code, capacity::float8, is_active, `+holdsGoods+` FROM wh_unit WHERE id = $1`, id).
			Scan(&v.site, &v.Parent, &v.kind, &oldCode, &oldCap, &oldActive, &busy); err != nil {
			return 0, nil, err
		}
		switch {
		case v.kind == "ROOT":
			return 0, nil, platform.BadRequest("Gốc kho sửa ở thông tin kho")
		case v.kind == "RACK" && !v.Rack:
			return 0, nil, platform.BadRequest("Kệ không chuyển lại thành vị trí thường được")
		case v.kind == "CELL": // ô kệ: thông số lấy từ kệ, chỉ đổi mã, tên, ghi chú, đang dùng
			if v.Rack {
				return 0, nil, platform.BadRequest("Ô của kệ không chia thành kệ được")
			}
			_, err := tx.Exec(ctx, `UPDATE wh_unit SET code=$2,name=$3,note=NULLIF($4,''),is_active=$5 WHERE id=$1`, id, v.Code, v.Name, v.Note, active)
			return id, nil, err
		case v.kind == "AREA" && v.Rack:
			if busy {
				return 0, nil, platform.Conflict("Vị trí đang chứa hàng hoặc có phiếu đang mở, chưa chuyển thành kệ được")
			}
			if err := adoptCells(ctx, tx, id, v); err != nil {
				return 0, nil, err
			}
			v.kind = "RACK"
		}
		grows = !oldActive && active || !same(oldCap, v.Capacity)
	}
	sp, err := loadUnits(ctx, tx, []int64{v.site})
	if err != nil {
		return 0, nil, err
	}
	var root int64
	for _, u := range sp.units {
		if u.Kind == "ROOT" {
			root = u.ID
		}
	}
	oldTotal = sp.branchCap(root)
	args := []any{v.Code, v.Name, v.Capacity, v.MaxKg, v.Length, v.Width, v.Height, v.Note, active, v.RackKind, v.Sections, v.SectionW, v.Depth, v.Levels, v.RackH, v.PerLevel, v.Deep, v.kind}
	if v.kind != "RACK" {
		copy(args[9:17], []any{"", 0, 0.0, 0.0, 0, 0.0, 0, 0})
	}
	if id == 0 {
		err = tx.QueryRow(ctx, `INSERT INTO wh_unit (code,name,capacity,max_kg,length,width,height,note,is_active,rack_kind,sections,section_w,depth,levels,rack_h,per_level,deep,kind,site_id,parent_id)
			VALUES ($1,$2,$3,$4,$5,$6,$7,NULLIF($8,''),$9,NULLIF($10,''),NULLIF($11,0),NULLIF($12::numeric,0),NULLIF($13::numeric,0),NULLIF($14,0),NULLIF($15::numeric,0),NULLIF($16,0),NULLIF($17,0),$18,$19,$20) RETURNING id`,
			append(args, v.site, v.Parent)...).Scan(&id)
	} else {
		_, err = tx.Exec(ctx, `UPDATE wh_unit SET code=$1,name=$2,capacity=$3,max_kg=$4,length=$5,width=$6,height=$7,note=NULLIF($8,''),is_active=$9,rack_kind=NULLIF($10,''),sections=NULLIF($11,0),
			section_w=NULLIF($12::numeric,0),depth=NULLIF($13::numeric,0),levels=NULLIF($14,0),rack_h=NULLIF($15::numeric,0),per_level=NULLIF($16,0),deep=NULLIF($17,0),kind=$18 WHERE id=$19`, append(args, id)...)
	}
	if err != nil {
		return 0, nil, err
	}
	if v.kind == "RACK" {
		if err := syncCells(ctx, tx, id, nz(oldCode, v.Code), v); err != nil {
			return 0, nil, err
		}
	}
	warn, err := checkStructure(ctx, tx, v.site, id, root, grows, oldTotal)
	return id, warn, err
}

func same(a, b *float64) bool {
	return a == nil && b == nil || a != nil && b != nil && math.Abs(*a-*b) < eps
}

// adoptCells: các vị trí con có sẵn thành ô của kệ, theo thứ tự mã, hết các khoang của tầng 1 rồi tới tầng 2 (R14).
func adoptCells(ctx context.Context, tx pgx.Tx, id int64, v *unitInput) error {
	var kids []int64
	var deep bool
	if err := tx.QueryRow(ctx, `SELECT COALESCE(array_agg(id ORDER BY code, id),'{}'), COALESCE(bool_or(kind = 'RACK' OR EXISTS (SELECT 1 FROM wh_unit g WHERE g.parent_id = c.id)), false) FROM wh_unit c WHERE parent_id = $1`, id).Scan(&kids, &deep); err != nil {
		return err
	}
	if deep {
		return platform.Conflict("Có vị trí con còn chứa vị trí khác, không chuyển thành kệ được")
	}
	if len(kids) > v.Sections*v.Levels {
		return platform.Conflict("Có %d vị trí con nhưng kệ chỉ có %d ô", len(kids), v.Sections*v.Levels)
	}
	for i, k := range kids {
		if _, err := tx.Exec(ctx, `UPDATE wh_unit SET kind='CELL', section_no=$2, level_no=$3 WHERE id=$1`, k, i%v.Sections+1, i/v.Sections+1); err != nil {
			return err
		}
	}
	return nil
}

// syncCells: mỗi khoang × tầng là một ô. Ô thừa chỉ xóa được khi chưa từng có hàng; mã, tên người dùng tự đặt thì giữ.
func syncCells(ctx context.Context, tx pgx.Tx, rack int64, oldCode string, v *unitInput) error {
	_, err := tx.Exec(ctx, `DELETE FROM wh_unit WHERE parent_id = $1 AND (section_no > $2 OR level_no > $3)`, rack, v.Sections, v.Levels)
	if fk(err) {
		return platform.Conflict("Có ô bị bỏ đang chứa hàng, chứa vị trí khác hoặc đã có lịch sử tồn; không giảm khoang / tầng được")
	} else if err != nil {
		return err
	}
	slots := v.PerLevel * v.Deep
	var over string
	if err := tx.QueryRow(ctx, `SELECT u.code FROM wh_unit u WHERE u.parent_id = $1 AND (EXISTS (SELECT 1 FROM wh_lot WHERE unit_id = u.id AND total > 0 AND slot_no > $2)
		OR EXISTS (SELECT 1 FROM wh_doc_line l JOIN wh_doc d ON d.id = l.doc_id WHERE l.unit_id = u.id AND l.slot_no > $2 AND d.status <> 'DONE')) LIMIT 1`, rack, slots).Scan(&over); err == nil {
		return platform.Conflict("Ô %s có hàng ở chỗ sẽ bị bỏ, không giảm số chỗ được", over)
	} else if err != pgx.ErrNoRows {
		return err
	}
	for c := 1; c <= v.Sections; c++ {
		for l := 1; l <= v.Levels; l++ {
			was, code := cellCode(oldCode, c, l), cellCode(v.Code, c, l)
			t, err := tx.Exec(ctx, `UPDATE wh_unit SET code = CASE WHEN code = $4 THEN $5 ELSE code END, name = CASE WHEN name = $4 THEN $5 ELSE name END, capacity=$6, slots=$7, length=NULL, width=NULL, height=NULL, max_kg=NULL
				WHERE parent_id=$1 AND section_no=$2 AND level_no=$3`, rack, c, l, was, code, v.cellCap(), slots)
			if err == nil && t.RowsAffected() == 0 {
				_, err = tx.Exec(ctx, `INSERT INTO wh_unit (site_id,parent_id,kind,code,name,capacity,slots,section_no,level_no) VALUES ($1,$2,'CELL',$3,$3,$4,$5,$6,$7)`, v.site, rack, code, v.cellCap(), slots, c, l)
			}
			if err != nil {
				return err
			}
		}
	}
	return nil
}

// checkStructure: R8, R9 (vị trí cha không nhỏ hơn phần các con chiếm) rồi R4 (tổng của kho so với sức chứa của kho).
func checkStructure(ctx context.Context, tx pgx.Tx, site, id, root int64, grows bool, oldTotal float64) (warn []string, err error) {
	mode := readModes(ctx, tx).Struct
	s, err := loadUnits(ctx, tx, []int64{site})
	if err != nil {
		return nil, err
	}
	for u := s.units[id]; u != nil && u.Kind != "ROOT"; u = s.units[u.Parent] {
		if u.Kind != "AREA" || u.Cap <= 0 {
			continue
		}
		sum := round4(s.childSum(u.ID))
		if sum <= u.Cap+eps {
			continue
		}
		if mode == "BLOCK" {
			if grows {
				return nil, platform.BadRequest("%s có %.2f m³ nhưng các vị trí bên dưới cộng lại %.2f m³", u.Code, u.Cap, sum)
			}
			continue
		}
		if _, err := tx.Exec(ctx, `UPDATE wh_unit SET capacity=$2, length=NULL, width=NULL, height=NULL WHERE id=$1`, u.ID, sum); err != nil {
			return nil, err
		}
		u.Cap = sum
		warn = append(warn, fmt.Sprintf("Đã nâng %s lên %.2f m³ cho vừa các vị trí bên dưới", u.Code, sum))
	}
	r := s.units[root]
	total := s.branchCap(root)
	if r != nil && r.Cap > 0 && total > r.Cap+eps && mode != "OFF" {
		if mode == "BLOCK" && grows && total > oldTotal+eps {
			return nil, platform.BadRequest("Các vị trí cộng lại %.2f m³, vượt sức chứa %.2f m³ của kho %s", total, r.Cap, r.Code)
		}
		warn = append(warn, fmt.Sprintf("Các vị trí cộng lại %.2f m³, vượt sức chứa %.2f m³ của kho", total, r.Cap))
	}
	return warn, nil
}

var tailNum = regexp.MustCompile(`^(.*?)(\d+)$`)

// nextCode: mã trống kế tiếp, tăng phần số ở cuối: A01 → A02, R-9 → R-10, KE → KE-2 (R16).
func nextCode(code string, taken map[string]bool) string {
	head, n, width := code+"-", 1, 1
	if m := tailNum.FindStringSubmatch(code); m != nil && len(m[2]) < 10 {
		head, width = m[1], len(m[2])
		n, _ = strconv.Atoi(m[2])
	}
	for {
		n++
		if c := fmt.Sprintf("%s%0*d", head, width, n); !taken[strings.ToLower(c)] {
			return c
		}
	}
}

func (s *Service) copyRack(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1717", rbac.Add)
	if err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var v unitInput
	var newID int64
	var warn []string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lock(ctx, tx); err != nil {
			return err
		}
		var kind string
		var codes []string
		if err := tx.QueryRow(ctx, `SELECT kind, parent_id, code, name, max_kg::float8, COALESCE(rack_kind,''), COALESCE(sections,0), COALESCE(section_w,0)::float8, COALESCE(depth,0)::float8, COALESCE(levels,0), COALESCE(rack_h,0)::float8, COALESCE(per_level,0), COALESCE(deep,0),
			COALESCE(note,''), ARRAY(SELECT lower(code) FROM wh_unit x WHERE x.site_id = u.site_id) FROM wh_unit u WHERE id = $1 AND parent_id IS NOT NULL`, id).
			Scan(&kind, &v.Parent, &v.Code, &v.Name, &v.MaxKg, &v.RackKind, &v.Sections, &v.SectionW, &v.Depth, &v.Levels, &v.RackH, &v.PerLevel, &v.Deep, &v.Note, &codes); err != nil {
			return err
		}
		if kind != "RACK" {
			return platform.BadRequest("Chỉ nhân đôi được kệ")
		}
		taken := map[string]bool{}
		for _, c := range codes {
			taken[c] = true
		}
		code := nextCode(v.Code, taken)
		if v.Name == v.Code {
			v.Name = code
		} else {
			v.Name = fmt.Sprintf("%s (%s)", v.Name, code)
		}
		v.Code, v.Rack = code, true
		if err := v.check(); err != nil {
			return err
		}
		newID, warn, err = putUnit(ctx, tx, 0, &v)
		return err
	})
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1717", "INSERT", "wh_unit", newID, v)
	platform.OK(w, map[string]any{"id": newID, "code": v.Code, "warnings": warn})
	return nil
}

const subtree = `WITH RECURSIVE t AS (SELECT id FROM wh_unit WHERE id = $1 UNION ALL SELECT u.id FROM wh_unit u JOIN t ON u.parent_id = t.id) `

func (s *Service) deleteUnit(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1717", rbac.Delete)
	if err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	var kind, code string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lock(ctx, tx); err != nil {
			return err
		}
		var kids bool
		if err := tx.QueryRow(ctx, `SELECT kind, code, EXISTS (SELECT 1 FROM wh_unit c WHERE c.parent_id = u.id AND (c.kind <> 'CELL' OR EXISTS (SELECT 1 FROM wh_unit g WHERE g.parent_id = c.id))) FROM wh_unit u WHERE id = $1`, id).Scan(&kind, &code, &kids); err != nil {
			return err
		}
		switch {
		case kind == "ROOT":
			return platform.BadRequest("Gốc kho xóa ở thông tin kho")
		case kind == "CELL":
			return platform.BadRequest("Ô của kệ: giảm số khoang hoặc số tầng của kệ")
		case kids:
			return platform.Conflict("%s còn vị trí bên trong, xóa các vị trí đó trước", code)
		}
		_, err := tx.Exec(ctx, `DELETE FROM wh_unit WHERE id = $1 OR parent_id = $1`, id)
		return err
	})
	if fk(err) {
		return platform.Conflict("%s đang có hàng hoặc đã có lịch sử tồn, chỉ có thể ngừng dùng", code)
	}
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1717", "DELETE", "wh_unit", id, code)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// ===== Đọc chỗ chứa =====

func loadUnits(ctx context.Context, q platform.Querier, sites []int64) (*space, error) {
	rows, err := q.Query(ctx, `SELECT u.id, COALESCE(u.parent_id,0), u.site_id, u.kind, u.code, COALESCE(u.rack_kind,''), COALESCE(u.capacity,0)::float8, COALESCE(u.max_kg,0)::float8,
		COALESCE(p.section_w,0)::float8, COALESCE(p.depth,0)::float8, COALESCE(p.rack_h/p.levels,0)::float8, u.slots, COALESCE(u.section_no,0), COALESCE(u.level_no,0), u.is_active
		FROM wh_unit u LEFT JOIN wh_unit p ON p.id = u.parent_id AND u.kind = 'CELL' WHERE u.site_id = ANY($1)`, sites)
	if err != nil {
		return nil, err
	}
	us, err := pgx.CollectRows(rows, func(r pgx.CollectableRow) (*unitT, error) {
		u := &unitT{}
		return u, r.Scan(&u.ID, &u.Parent, &u.Site, &u.Kind, &u.Code, &u.RackKind, &u.Cap, &u.MaxKg, &u.L, &u.W, &u.H, &u.Slots, &u.Section, &u.Level, &u.Active)
	})
	if err != nil {
		return nil, err
	}
	return newSpace(us), nil
}

const itemCols = `i.id, i.code, i.name, i.kind, i.tracking, i.policy, COALESCE(i.code_source,''), COALESCE(i.volume,0)::float8, COALESCE(i.weight,0)::float8, COALESCE(i.per_carton,0)::float8, COALESCE(i.per_pallet,0)::float8,
	COALESCE(i.length,0)::float8, COALESCE(i.width,0)::float8, COALESCE(i.height,0)::float8, i.is_active`

func (i *itemT) dest() []any {
	return []any{&i.ID, &i.Code, &i.Name, &i.Kind, &i.Tracking, &i.Policy, &i.Source, &i.Volume, &i.Weight, &i.PerCarton, &i.PerPallet, &i.Length, &i.Width, &i.Height, &i.Active}
}

func loadItems(ctx context.Context, q platform.Querier, ids []int64) (map[int64]*itemT, error) {
	rows, err := q.Query(ctx, `SELECT `+itemCols+` FROM wh_item i WHERE id = ANY($1)`, ids)
	if err != nil {
		return nil, err
	}
	out := map[int64]*itemT{}
	_, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (int, error) {
		i := &itemT{}
		err := r.Scan(i.dest()...)
		out[i.ID] = i
		return 0, err
	})
	return out, err
}

// loadSpace: tồn hiện tại của các kho; open = true thì cộng thêm hàng mà các phiếu nhập, chuyển khác đang chờ duyệt hoặc sẵn sàng sẽ đưa tới (R30).
func loadSpace(ctx context.Context, q platform.Querier, sites []int64, open bool, except int64) (*space, error) {
	s, err := loadUnits(ctx, q, sites)
	if err != nil {
		return nil, err
	}
	rows, err := q.Query(ctx, `SELECT l.unit_id, COALESCE(l.slot_no,0), l.total::float8, COALESCE(l.lot_no,''), l.expiry_date::timestamp, l.received_at, `+itemCols+`
			FROM wh_lot l JOIN wh_unit u ON u.id = l.unit_id JOIN wh_item i ON i.id = l.item_id WHERE u.site_id = ANY($1) AND l.total > 0
		UNION ALL SELECT l.unit_id, COALESCE(l.slot_no,0), l.qty::float8, COALESCE(l.lot_no,''), l.expiry_date::timestamp, now(), `+itemCols+`
			FROM wh_doc_line l JOIN wh_doc d ON d.id = l.doc_id JOIN wh_unit u ON u.id = l.unit_id JOIN wh_item i ON i.id = l.item_id
			WHERE $2 AND u.site_id = ANY($1) AND d.kind <> 'OUT' AND d.status IN ('PENDING','READY') AND d.id <> $3`, sites, open, except)
	if err != nil {
		return nil, err
	}
	_, err = pgx.CollectRows(rows, func(r pgx.CollectableRow) (int, error) {
		i, x, unit := &itemT{}, stockT{}, int64(0)
		if err := r.Scan(append([]any{&unit, &x.Slot, &x.Qty, &x.LotNo, &x.Expiry, &x.Received}, i.dest()...)...); err != nil {
			return 0, err
		}
		x.Item = i
		s.add(unit, x)
		return 0, nil
	})
	return s, err
}

// unitTree: cây vị trí kèm mức lấp đầy. ?open=1: tính cả phần các phiếu khác đang giữ (dùng khi chọn chỗ cho phiếu).
func (s *Service) unitTree(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	ctx := r.Context()
	sp, err := loadSpace(ctx, s.DB, []int64{id}, r.URL.Query().Get("open") == "1", platform.QInt(r, "doc", 0))
	if err != nil {
		return err
	}
	type unitOut struct {
		ID       int64    `json:"id"`
		Parent   *int64   `json:"parent_id"`
		Kind     string   `json:"kind"`
		Code     string   `json:"code"`
		Name     string   `json:"name"`
		Capacity *float64 `json:"capacity"`
		MaxKg    *float64 `json:"max_kg"`
		Length   *float64 `json:"length"`
		Width    *float64 `json:"width"`
		Height   *float64 `json:"height"`
		RackKind *string  `json:"rack_kind"`
		Sections *int     `json:"sections"`
		SectionW *float64 `json:"section_w"`
		Depth    *float64 `json:"depth"`
		Levels   *int     `json:"levels"`
		RackH    *float64 `json:"rack_h"`
		PerLevel *int     `json:"per_level"`
		Deep     *int     `json:"deep"`
		Section  *int     `json:"section_no"`
		Level    *int     `json:"level_no"`
		Slots    int      `json:"slots"`
		Note     *string  `json:"note"`
		Active   bool     `json:"is_active"`
		Leaf     bool     `json:"leaf"`
		Open     bool     `json:"open"`
		Room     float64  `json:"room"` // m³ dùng để tính % của nhánh
		M3       float64  `json:"m3"`
		Kg       float64  `json:"kg"`
		Used     int      `json:"used"`
		Lots     int      `json:"lots"`
		Own      int      `json:"own"` // số lô nằm ngay ở vị trí này, không tính bên trong
		Unknown  int      `json:"unknown"` // số lô chưa khai quy cách hay m³ nên chưa tính vào %
		Items    []int64  `json:"items"`
		Taken    []int    `json:"taken"` // các chỗ đang có hàng
	}
	rows, err := s.DB.Query(ctx, `SELECT id,parent_id,kind,code,name,capacity::float8,max_kg::float8,length::float8,width::float8,height::float8,rack_kind,sections,section_w::float8,depth::float8,levels,rack_h::float8,per_level,deep,
		section_no,level_no,slots,note,is_active FROM wh_unit WHERE site_id=$1 ORDER BY kind <> 'ROOT', level_no, section_no, code, id`, id)
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (*unitOut, error) {
		u := &unitOut{Items: []int64{}, Taken: []int{}}
		return u, row.Scan(&u.ID, &u.Parent, &u.Kind, &u.Code, &u.Name, &u.Capacity, &u.MaxKg, &u.Length, &u.Width, &u.Height, &u.RackKind, &u.Sections, &u.SectionW, &u.Depth, &u.Levels, &u.RackH, &u.PerLevel, &u.Deep,
			&u.Section, &u.Level, &u.Slots, &u.Note, &u.Active)
	})
	if err != nil {
		return err
	}
	byID := map[int64]*unitOut{}
	for _, u := range out {
		byID[u.ID] = u
	}
	for _, u := range out {
		m := sp.units[u.ID]
		if m == nil {
			continue
		}
		u.M3, u.Kg, u.Leaf, u.Open = round4(sp.m3[u.ID]), round4(sp.kg[u.ID]), m.kids == 0 && u.Kind != "RACK", sp.open(m)
		u.Own = len(sp.at[u.ID])
		if u.Room = m.Cap; u.Kind == "ROOT" || u.Kind == "AREA" && m.kids > 0 {
			u.Room = round4(sp.branchCap(u.ID))
			if u.Room == 0 {
				u.Room = m.Cap
			}
		}
		if len(sp.at[u.ID]) == 0 && u.Slots == 0 {
			continue
		}
		unknown, seen, taken := 0, map[int64]bool{}, map[int]bool{}
		for _, x := range sp.at[u.ID] {
			if m3Of(m, x.Item, x.Qty) == 0 {
				unknown++
			}
			if !seen[x.Item.ID] {
				seen[x.Item.ID] = true
				u.Items = append(u.Items, x.Item.ID)
			}
			if x.Slot > 0 && !taken[x.Slot] {
				taken[x.Slot] = true
				u.Taken = append(u.Taken, x.Slot)
			}
		}
		sort.Ints(u.Taken)
		used, slots := sp.used(m), m.Slots
		for p := u; ; p = byID[*p.Parent] {
			p.Lots += len(sp.at[u.ID])
			p.Unknown += unknown
			p.Used += used
			if p != u {
				p.Slots += slots
			}
			if p.Parent == nil {
				break
			}
		}
	}
	platform.OK(w, out)
	return nil
}
