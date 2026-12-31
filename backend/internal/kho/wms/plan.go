package wms

import (
	"fmt"
	"math"
	"sort"
	"strings"
	"time"
)

// Công thức chỗ chứa, tự xếp chỗ và thứ tự xuất, theo đặc tả Goods Receipts (R28–R31, R40, R41, R48, R49),
// Goods Transfers (R5–R8) và Goods Issues (R14, R15, R17). Không đụng tới CSDL.

const eps = 1e-6

type itemT struct {
	ID                                   int64
	Code, Name, Kind, Tracking, Policy   string
	Source                               string // SUPPLIER / INTERNAL, rỗng: theo cấu hình
	Volume, Weight, PerCarton, PerPallet float64
	Length, Width, Height                float64
	Active                               bool
}

// perSlot: số đơn vị làm đầy một chỗ; 0 = chưa khai quy cách.
func (i *itemT) perSlot() float64 { return i.PerPallet * math.Max(i.PerCarton, 1) }
func (i *itemT) serial() bool     { return i.Tracking == "SERIAL" || i.Tracking == "LOT_SERIAL" }
func (i *itemT) lot() bool        { return i.Tracking == "LOT" || i.Tracking == "LOT_SERIAL" }

type unitT struct {
	ID, Parent, Site      int64
	Kind, Code, RackKind  string
	Cap, MaxKg            float64
	L, W, H               float64 // lòng ô kệ
	Slots, Section, Level int
	Active                bool
	kids                  int
}

type stockT struct {
	Item     *itemT
	Qty      float64
	LotNo    string
	Expiry   *time.Time
	Received time.Time
	Slot     int
}

type cellKey struct {
	rack           int64
	section, level int
}

// space là ảnh chụp chỗ chứa của các kho, cộng dần từng dòng đang xếp.
type space struct {
	units map[int64]*unitT
	cell  map[cellKey]*unitT
	at    map[int64][]stockT
	m3    map[int64]float64 // cộng dồn lên vị trí cha
	kg    map[int64]float64
}

func newSpace(units []*unitT) *space {
	s := &space{map[int64]*unitT{}, map[cellKey]*unitT{}, map[int64][]stockT{}, map[int64]float64{}, map[int64]float64{}}
	for _, u := range units {
		s.units[u.ID] = u
		u.kids = 0
		if u.Kind == "CELL" {
			s.cell[cellKey{u.Parent, u.Section, u.Level}] = u
		}
	}
	for _, u := range units {
		if p := s.units[u.Parent]; p != nil {
			p.kids++
		}
	}
	return s
}

func (u *unitT) slotM3() float64 {
	if u.Slots > 0 {
		return u.Cap / float64(u.Slots)
	}
	return 0
}

// m3Of: hàng có quy cách nằm trong ô kệ thì tính theo phần của một chỗ; còn lại theo m³ mỗi đơn vị; không khai gì thì 0.
func m3Of(u *unitT, it *itemT, qty float64) float64 {
	if n := it.perSlot(); n > 0 && u.slotM3() > 0 {
		return qty / n * u.slotM3()
	}
	return qty * it.Volume
}

func (s *space) add(unit int64, x stockT) {
	u := s.units[unit]
	if u == nil {
		return
	}
	s.at[unit] = append(s.at[unit], x)
	v, kg := m3Of(u, x.Item, x.Qty), x.Qty*x.Item.Weight
	for p := u; p != nil; p = s.units[p.Parent] {
		s.m3[p.ID] += v
		s.kg[p.ID] += kg
	}
}

// take bớt phần hàng rời một vị trí (chuyển trong cùng kho); chỗ vẫn tính là có hàng nên vẫn làm chỗ đỡ.
func (s *space) take(unit int64, it *itemT, qty float64, slot int) {
	s.add(unit, stockT{Item: it, Qty: -qty, Slot: slot})
}

func (s *space) slotM3(u *unitT, n int) (m3 float64, lots int) {
	for _, x := range s.at[u.ID] {
		if x.Slot == n {
			m3 += m3Of(u, x.Item, x.Qty)
			lots++
		}
	}
	return
}

// used: mỗi chỗ có hàng tính một lần; lô chưa có số chỗ tính là một chỗ.
func (s *space) used(u *unitT) int {
	seen, n := map[int]bool{}, 0
	for _, x := range s.at[u.ID] {
		if x.Slot == 0 || !seen[x.Slot] {
			n++
		}
		seen[x.Slot] = true
	}
	return n
}

// below: ô ngay dưới trong cùng làn của sàn xếp chồng; nil = đứng trên sàn hoặc trên mâm kệ.
func (s *space) below(u *unitT) *unitT {
	if p := s.units[u.Parent]; u.Kind == "CELL" && p != nil && p.RackKind == "FLOOR" && u.Level > 1 {
		return s.cell[cellKey{u.Parent, u.Section, u.Level - 1}]
	}
	return nil
}

const (
	standOK    = iota
	standMixed // nằm trên mặt hàng khác: cho đặt nhưng phải báo
	standNone  // không có gì bên dưới
)

func (s *space) stand(u *unitT, slot int, item int64) int {
	b := s.below(u)
	if b == nil || slot == 0 {
		return standOK
	}
	for _, x := range s.at[u.ID] {
		if x.Slot == slot { // chỗ đang có hàng thì đặt thêm được
			return standOK
		}
	}
	res := standNone
	for _, x := range s.at[b.ID] {
		if x.Slot == slot {
			if x.Item.ID == item {
				return standOK
			}
			res = standMixed
		}
	}
	return res
}

// pickSlot: cùng lô → cùng mặt hàng → chỗ trống (có chỗ đỡ) → chỗ bất kỳ còn đủ m³ → chỗ trống không có chỗ đỡ; 0 = không còn.
func (s *space) pickSlot(u *unitT, x stockT) int {
	v := m3Of(u, x.Item, x.Qty)
	room := func(n int) bool {
		m, _ := s.slotM3(u, n)
		return u.Cap <= 0 || m+v <= u.slotM3()+eps
	}
	for pass := 0; pass < 2; pass++ {
		best := 0
		for _, y := range s.at[u.ID] {
			same := y.Item.ID == x.Item.ID && (pass == 1 || x.LotNo != "" && strings.EqualFold(x.LotNo, y.LotNo))
			if same && y.Slot > 0 && y.Slot <= u.Slots && (best == 0 || y.Slot < best) && room(y.Slot) {
				best = y.Slot
			}
		}
		if best > 0 {
			return best
		}
	}
	free := func(n int) bool { _, lots := s.slotM3(u, n); return lots == 0 }
	for _, want := range []int{standOK, standMixed} {
		for n := 1; n <= u.Slots; n++ {
			if free(n) && s.stand(u, n, x.Item.ID) == want {
				return n
			}
		}
	}
	for n := 1; u.Cap > 0 && n <= u.Slots; n++ {
		if !free(n) && room(n) {
			return n
		}
	}
	for n := 1; n <= u.Slots; n++ {
		if free(n) {
			return n
		}
	}
	return 0
}

// tooBig: một đơn vị hàng không lọt lòng ô dù xoay kiểu nào. Thiếu số đo thì không kiểm.
func tooBig(u *unitT, it *itemT) bool {
	a, b := []float64{it.Length, it.Width, it.Height}, []float64{u.L, u.W, u.H}
	sort.Float64s(a)
	sort.Float64s(b)
	if u.Kind != "CELL" || a[0] <= 0 || b[0] <= 0 {
		return false
	}
	return a[0] > b[0]+eps || a[1] > b[1]+eps || a[2] > b[2]+eps
}

type modes struct{ Volume, Weight, Size, Struct, Order, Source string }

type problem struct {
	Kind string // VOLUME (cả ô, cả khu) SLOT (một chỗ) WEIGHT SIZE STAND MIXED
	Msg  string
}

func (m modes) blocks(p problem) bool {
	switch p.Kind {
	case "VOLUME", "SLOT", "STAND":
		return m.Volume == "BLOCK"
	case "WEIGHT":
		return m.Weight == "BLOCK"
	case "SIZE":
		return m.Size == "BLOCK"
	}
	return false
}

// quiet: cấu hình tắt kiểm m³ thì không báo gì về m³ và chỗ đỡ.
func (m modes) quiet(p problem) bool {
	return m.Volume == "OFF" && in(p.Kind, "VOLUME", "SLOT", "STAND")
}

// try: những gì sẽ sai nếu đặt x vào chỗ slot của u (hàng của x chưa cộng vào s).
func (s *space) try(u *unitT, x stockT, slot int) (out []problem) {
	v, kg := m3Of(u, x.Item, x.Qty), x.Qty*x.Item.Weight
	if u.Slots > 0 {
		if slot == 0 {
			out = append(out, problem{"VOLUME", fmt.Sprintf("%s đã hết chỗ", u.Code)})
		} else if m, _ := s.slotM3(u, slot); u.Cap > 0 && m+v > u.slotM3()+eps {
			out = append(out, problem{"SLOT", fmt.Sprintf("%s chỗ %d vượt sức chứa: %.2f/%.2f m³", u.Code, slot, m+v, u.slotM3())})
		}
	}
	full := slot == 0 && u.Slots > 0
	for p := u; p != nil; p = s.units[p.Parent] {
		if p.Cap > 0 && !full && (v > 0 && s.m3[p.ID]+v > p.Cap+eps || u.Slots == 0 && p == u && s.m3[p.ID] >= p.Cap-eps) {
			out = append(out, problem{"VOLUME", fmt.Sprintf("%s vượt sức chứa: %.2f/%.2f m³", p.Code, s.m3[p.ID]+v, p.Cap)})
			full = true
		}
		if p.MaxKg > 0 && kg > 0 && s.kg[p.ID]+kg > p.MaxKg+eps {
			out = append(out, problem{"WEIGHT", fmt.Sprintf("%s vượt giới hạn tải: %.0f/%.0f kg", p.Code, s.kg[p.ID]+kg, p.MaxKg)})
		}
	}
	if tooBig(u, x.Item) {
		out = append(out, problem{"SIZE", fmt.Sprintf("%s không lọt ô %s", x.Item.Code, u.Code)})
	}
	switch s.stand(u, slot, x.Item.ID) {
	case standNone:
		out = append(out, problem{"STAND", fmt.Sprintf("%s chỗ %d không có hàng bên dưới để đỡ", u.Code, slot)})
	case standMixed:
		out = append(out, problem{"MIXED", fmt.Sprintf("%s chỗ %d nằm trên mặt hàng khác", u.Code, slot)})
	}
	return
}

// open: vị trí và mọi cấp trên đều đang dùng.
func (s *space) open(u *unitT) bool {
	for ; u != nil; u = s.units[u.Parent] {
		if !u.Active {
			return false
		}
	}
	return true
}

func (s *space) under(u *unitT, root int64) bool {
	for ; u != nil; u = s.units[u.Parent] {
		if u.ID == root {
			return true
		}
	}
	return false
}

func (s *space) inRack(u *unitT) bool { // ô kệ, hoặc hộp / pallet đặt trong ô kệ
	for ; u != nil; u = s.units[u.Parent] {
		if u.Kind == "CELL" {
			return true
		}
	}
	return false
}

func (s *space) rackCode(u *unitT) string {
	for ; u != nil; u = s.units[u.Parent] {
		if u.Kind == "RACK" {
			return u.Code
		}
	}
	return ""
}

// leaves: các vị trí nhận hàng dưới root. Có kệ thì chỉ lấy ô kệ; khu nhận hàng, chờ kiểm… chỉ tự xếp khi không có kệ nào.
// leaves: ô kệ trước; không có kệ thì mọi vị trí không chia nhỏ. Kho chưa chia gì thì chính kho là chỗ cất (nfactory: bareWarehouse).
func (s *space) leaves(root int64, racksOnly bool) []*unitT {
	var racks, other []*unitT
	for _, u := range s.units {
		if u.kids > 0 || u.Kind == "RACK" || !s.open(u) || !s.under(u, root) {
			continue
		}
		if s.inRack(u) {
			racks = append(racks, u)
		} else {
			other = append(other, u)
		}
	}
	out := racks
	if len(out) == 0 && !racksOnly {
		out = other
	}
	sort.Slice(out, func(i, j int) bool { return s.before(out[i], out[j]) })
	return out
}

func (s *space) before(a, b *unitT) bool {
	if x, y := s.rackCode(a), s.rackCode(b); x != y {
		return x < y
	}
	if a.Parent != b.Parent {
		return a.Parent < b.Parent
	}
	if a.Level != b.Level {
		return a.Level < b.Level
	}
	if a.Section != b.Section {
		return a.Section < b.Section
	}
	if a.Code != b.Code {
		return a.Code < b.Code
	}
	return a.ID < b.ID
}

// putaway tìm ô cho cả dòng (R29): cùng lô → cùng mặt hàng → ô trống → ô chứa hàng khác. Không bao giờ xếp vượt sức chứa
// của ô hay vào chỗ không có chỗ đỡ; dòng lớn hơn một chỗ vẫn được đặt vào ô, lúc lưu mới xét từng chỗ. Sàn xếp chồng được xét như một khối: lấp hết sàn rồi mới lên tầng trên. nil = không ô nào nhận được.
func (s *space) putaway(cells []*unitT, x stockT, m modes, skip int64) (*unitT, int) {
	type ranked struct {
		u     *unitT
		group int
		key   float64
	}
	rs := make([]ranked, 0, len(cells))
	field := map[int64]*ranked{}
	for _, u := range cells {
		r := ranked{u, 3, 0}
		if len(s.at[u.ID]) > 0 {
			r.group = 4
		}
		for _, y := range s.at[u.ID] {
			if y.Item.ID != x.Item.ID {
				continue
			}
			if x.LotNo != "" && strings.EqualFold(x.LotNo, y.LotNo) {
				r.group, r.key = 1, 0
				break
			}
			k := -float64(y.Received.Unix())
			if x.Item.Policy == "FEFO" {
				k = math.MaxFloat64
				if x.Expiry != nil && y.Expiry != nil {
					k = math.Abs(x.Expiry.Sub(*y.Expiry).Hours())
				}
			}
			if r.group > 2 || k < r.key {
				r.group, r.key = 2, k
			}
		}
		if p := s.units[u.Parent]; p != nil && p.RackKind == "FLOOR" {
			if f := field[p.ID]; f == nil || r.group < f.group || r.group == f.group && r.key < f.key {
				c := r
				field[p.ID] = &c
			}
		}
		rs = append(rs, r)
	}
	for i := range rs {
		if f := field[rs[i].u.Parent]; f != nil {
			rs[i].group, rs[i].key = f.group, f.key
		}
	}
	sort.SliceStable(rs, func(i, j int) bool {
		if rs[i].group != rs[j].group {
			return rs[i].group < rs[j].group
		}
		return rs[i].key < rs[j].key
	})
	for _, mixed := range []bool{false, true} {
	next:
		for _, r := range rs {
			if r.u.ID == skip {
				continue
			}
			slot := 0
			if r.u.Slots > 0 {
				slot = s.pickSlot(r.u, x)
			}
			for _, p := range s.try(r.u, x, slot) {
				if p.Kind == "VOLUME" || p.Kind == "STAND" || p.Kind == "MIXED" && !mixed || p.Kind != "SLOT" && m.blocks(p) {
					continue next
				}
			}
			return r.u, slot
		}
	}
	return nil, 0
}

type placed struct {
	Unit int64
	Slot int
	X    stockT
}

// check kiểm cả phiếu trước khi lưu / duyệt (R31, R40, R41, R49): s là tồn hiện tại, held là tồn cộng các phiếu đang mở khác (để xét chỗ đỡ).
func (s *space) check(lines []placed, held *space) (out []problem) {
	seen := map[string]bool{}
	put := func(p problem) {
		if !seen[p.Msg] {
			seen[p.Msg] = true
			out = append(out, p)
		}
	}
	base := make([]int, len(lines)) // xét chỗ đỡ trước khi cộng hàng của phiếu
	for i, l := range lines {
		if u := held.units[l.Unit]; u != nil {
			base[i] = held.stand(u, l.Slot, l.X.Item.ID)
		}
	}
	for _, l := range lines {
		s.add(l.Unit, l.X)
	}
	for i, l := range lines {
		u := s.units[l.Unit]
		if u == nil {
			continue
		}
		v := m3Of(u, l.X.Item, l.X.Qty)
		over := false
		if one := u.slotM3(); one > 0 && v > 0 {
			sum := v
			if l.Slot > 0 {
				sum, _ = s.slotM3(u, l.Slot)
			}
			if over = sum > one+eps; over {
				put(problem{"SLOT", fmt.Sprintf("%s chỗ %s vượt sức chứa: %.2f/%.2f m³", u.Code, map[bool]string{true: fmt.Sprint(l.Slot), false: "chưa chọn"}[l.Slot > 0], sum, one)})
			}
		}
		for p := u; p != nil; p = s.units[p.Parent] {
			if !over && v > 0 && p.Cap > 0 && s.m3[p.ID] > p.Cap+eps {
				put(problem{"VOLUME", fmt.Sprintf("%s vượt sức chứa: %.2f/%.2f m³", p.Code, s.m3[p.ID], p.Cap)})
			}
			if l.X.Item.Weight > 0 && p.MaxKg > 0 && s.kg[p.ID] > p.MaxKg+eps {
				put(problem{"WEIGHT", fmt.Sprintf("%s vượt giới hạn tải: %.0f/%.0f kg", p.Code, s.kg[p.ID], p.MaxKg)})
			}
		}
		if tooBig(u, l.X.Item) {
			put(problem{"SIZE", fmt.Sprintf("%s không lọt ô %s", l.X.Item.Code, u.Code)})
		}
		if b := held.below(u); b != nil && l.Slot > 0 {
			st := base[i]
			for j, o := range lines { // các dòng khác của chính phiếu cũng là chỗ đỡ
				if j != i && o.Unit == b.ID && o.Slot == l.Slot && st != standOK {
					if st = standMixed; o.X.Item.ID == l.X.Item.ID {
						st = standOK
					}
				}
			}
			if st == standNone {
				put(problem{"STAND", fmt.Sprintf("%s chỗ %d không có hàng bên dưới để đỡ", u.Code, l.Slot)})
			} else if st == standMixed {
				put(problem{"MIXED", fmt.Sprintf("%s chỗ %d nằm trên mặt hàng khác", u.Code, l.Slot)})
			}
		}
	}
	return
}

// branchCap: sức chứa một nhánh khi tính tổng của kho (Warehouse Structure R3) — kệ, ô không bị tính hai lần.
func (s *space) branchCap(id int64) float64 {
	kids := map[int64][]*unitT{}
	for _, u := range s.units {
		if u.Active {
			kids[u.Parent] = append(kids[u.Parent], u)
		}
	}
	var rackBelow func(int64) bool
	rackBelow = func(id int64) bool {
		for _, c := range kids[id] {
			if c.Kind == "RACK" || rackBelow(c.ID) {
				return true
			}
		}
		return false
	}
	var sum func(*unitT) float64
	sum = func(u *unitT) float64 {
		if u.Kind == "CELL" || u.Kind == "RACK" || u.Kind == "AREA" && u.Cap > 0 && !rackBelow(u.ID) {
			return u.Cap
		}
		t := 0.0
		for _, c := range kids[u.ID] {
			t += sum(c)
		}
		return t
	}
	if u := s.units[id]; u != nil {
		return sum(u)
	}
	return 0
}

// childSum: phần các vị trí con đang dùng chiếm (R8); con không khai m³ thì tính phần các con của chính nó.
func (s *space) childSum(id int64) (t float64) {
	for _, c := range s.units {
		if c.Parent == id && c.Active {
			if c.Cap > 0 {
				t += c.Cap
			} else {
				t += s.childSum(c.ID)
			}
		}
	}
	return
}

// ===== Thứ tự xuất =====

type lotT struct {
	ID        int64      `json:"lot_id"`
	Available float64    `json:"available"`
	Received  time.Time  `json:"-"`
	Expiry    *time.Time `json:"-"`
	Level     int        `json:"-"`
	Place     string     `json:"-"`
	LotNo     string     `json:"-"`
	Serials   []string   `json:"-"`
}

// expired: đúng ngày hết hạn vẫn dùng được.
func (l *lotT) expired(today time.Time) bool { return l.Expiry != nil && l.Expiry.Before(today) }

// rank: hạng của lô, nhỏ thì lấy trước; cùng thời điểm nhận (hoặc cùng hạn dùng) là cùng hạng.
func rank(policy string, l *lotT) int64 {
	switch policy {
	case "LIFO":
		return -l.Received.UnixMicro()
	case "FEFO":
		if l.Expiry == nil {
			return math.MaxInt64
		}
		return l.Expiry.Unix()
	}
	return l.Received.UnixMicro()
}

type pick struct {
	Lot *lotT
	Qty float64
}

// allot chia số cần xuất (R15): từng hạng một; trong hạng chọn lô đủ cả phần còn lại, không có thì lô lớn nhất; rồi tầng thấp, rồi mã vị trí.
func allot(lots []*lotT, policy string, qty float64, today time.Time) (out []pick, missing float64) {
	pool := []*lotT{}
	for _, l := range lots {
		if l.Available > eps && !l.expired(today) {
			pool = append(pool, l)
		}
	}
	left := qty
	for left > eps && len(pool) > 0 {
		best := 0
		for i := 1; i < len(pool); i++ {
			if better(pool[i], pool[best], policy, left) {
				best = i
			}
		}
		l := pool[best]
		n := math.Min(left, l.Available)
		out = append(out, pick{l, n})
		left = round4(left - n)
		pool = append(pool[:best], pool[best+1:]...)
	}
	return out, math.Max(left, 0)
}

func better(a, b *lotT, policy string, left float64) bool {
	if x, y := rank(policy, a), rank(policy, b); x != y {
		return x < y
	}
	x, y := a.Available >= left-eps, b.Available >= left-eps
	if x != y {
		return x
	}
	if !x && a.Available != b.Available {
		return a.Available > b.Available
	}
	if a.Level != b.Level {
		return a.Level < b.Level
	}
	return a.Place < b.Place
}

// orderProblems (R17): lấy hàng hết hạn, hoặc lấy lô hạng sau trong lúc lô hạng trước còn mà phiếu chưa lấy hết.
func orderProblems(item string, lots []*lotT, policy string, taken map[int64]float64, today time.Time) (out []string) {
	name := func(l *lotT) string { return fmt.Sprintf("lô %s ở %s", nz(l.LotNo, "không số"), l.Place) }
	var first *lotT
	for _, l := range lots {
		if l.expired(today) {
			if taken[l.ID] > eps {
				out = append(out, fmt.Sprintf("%s: %s đã hết hạn", item, name(l)))
			}
		} else if l.Available-taken[l.ID] > eps && (first == nil || rank(policy, l) < rank(policy, first)) {
			first = l
		}
	}
	for _, l := range lots {
		if first != nil && taken[l.ID] > eps && !l.expired(today) && rank(policy, l) > rank(policy, first) {
			return append(out, fmt.Sprintf("%s: theo %s phải lấy %s trước %s", item, policy, name(first), name(l)))
		}
	}
	return
}

func round4(v float64) float64 { return math.Round(v*1e4) / 1e4 }

func nz(s, d string) string {
	if s == "" {
		return d
	}
	return s
}
