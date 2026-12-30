package sales

import (
	"context"
	"net/http"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/kho/wms"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// ===== 2009 Điểm bán và tính năng =====

// needs: tính năng → tính năng nó phải có. Bật con thì phải bật cha.
var needs = map[string]string{"donvi": "", "bienthe": "", "lo": "kho", "seri": "kho", "tuychon": "", "dinhluong": "kho", "combo": "", "kho": "", "banam": "kho",
	"baogia": "", "giao": "", "quay": "", "ban": "quay", "bep": "quay", "doitra": "", "bangia": "", "congno": "", "ca": "quay", "km": "", "diem": "", "hddt": ""}

// screenOf: màn chỉ hiện khi có điểm bán bật tính năng tương ứng.
var screenOf = map[string][]string{"2004": {"quay"}, "2006": {"quay", "doitra", "hddt"}, "2007": {"bep"}, "2005": {"bangia", "km"}, "2011": {"seri"}}

type shopT struct {
	ID         int64    `json:"id"`
	Name       string   `json:"name"`
	Preset     string   `json:"preset"`
	Features   []string `json:"features"`
	Sites      []int64  `json:"site_ids"`
	Categories []string `json:"categories"`
	Address    string   `json:"address"`
	Phone      string   `json:"phone"`
	Footer     string   `json:"footer"`
	VAT        float64  `json:"vat_percent"`
	EarnPer    float64  `json:"earn_per"`
	PointValue float64  `json:"point_value"`
	Active     bool     `json:"is_active"`
	Tables     []struct {
		ID   int64  `json:"id"`
		Area string `json:"area"`
		Name string `json:"name"`
	} `json:"tables"`
	stock bool // kho đang bật và đã chọn kho lấy hàng
}

func (s *shopT) on(f string) bool { return has(s.Features, f) }

func has(v []string, x string) bool {
	for _, y := range v {
		if x == y {
			return true
		}
	}
	return false
}

func loadShop(ctx context.Context, q platform.Querier, id int64) (*shopT, error) {
	s := &shopT{}
	err := q.QueryRow(ctx, `SELECT id, name, preset, features, site_ids, categories, COALESCE(address,''), COALESCE(phone,''), COALESCE(footer,''), vat_percent::float8, earn_per::float8, point_value::float8, is_active, EXISTS (SELECT 1 FROM v_module_on WHERE code = '17')
		FROM sl_shop WHERE id = $1`, id).Scan(&s.ID, &s.Name, &s.Preset, &s.Features, &s.Sites, &s.Categories, &s.Address, &s.Phone, &s.Footer, &s.VAT, &s.EarnPer, &s.PointValue, &s.Active, &s.stock)
	if err == pgx.ErrNoRows {
		return nil, platform.BadRequest("Chọn điểm bán")
	}
	if err == nil && !s.Active {
		return nil, platform.BadRequest("Điểm bán %s đã ngừng dùng", s.Name)
	}
	s.stock = s.stock && s.on("kho") && len(s.Sites) > 0
	return s, err
}

func canAny(p *rbac.Principal, op byte, codes ...string) error {
	for _, c := range codes {
		if p.Can(c, op) {
			return nil
		}
	}
	return platform.Forbidden("Không có quyền")
}

var retail = []string{"2003", "2004", "2005", "2006", "2007", "2008", "2009", "2010", "2011"}

func (s *Service) shops(w http.ResponseWriter, r *http.Request) error {
	if err := canAny(rbac.From(r.Context()), rbac.View, retail...); err != nil {
		return err
	}
	b, err := wms.List(r.Context(), s.DB, `SELECT s.id, s.name, s.preset, s.features, s.site_ids, s.categories, COALESCE(s.address,'') AS address, COALESCE(s.phone,'') AS phone, COALESCE(s.footer,'') AS footer, s.vat_percent, s.earn_per, s.point_value, s.is_active,
		(SELECT COALESCE(jsonb_agg(jsonb_build_object('id',t.id,'area',t.area,'name',t.name) ORDER BY t.seq, t.id),'[]') FROM sl_table t WHERE t.shop_id = s.id AND t.is_active) AS tables FROM sl_shop s ORDER BY s.is_active DESC, s.id`)
	if err != nil {
		return err
	}
	sites, err := wms.List(r.Context(), s.DB, `SELECT id, code, name FROM wh_site WHERE is_active AND EXISTS (SELECT 1 FROM v_module_on WHERE code = '17') ORDER BY code`)
	if err != nil {
		return err
	}
	groups, err := wms.List(r.Context(), s.DB, `SELECT DISTINCT category AS name FROM sl_product WHERE category IS NOT NULL ORDER BY 1`)
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"shops": b, "sites": sites, "groups": groups})
	return nil
}

func (s *Service) saveShop(w http.ResponseWriter, r *http.Request) error {
	p, ctx := rbac.From(r.Context()), r.Context()
	id := platform.QInt(r, "id", 0)
	op := byte(rbac.Edit)
	if id == 0 {
		op = rbac.Add
	}
	if err := p.Require("2009", op); err != nil {
		return err
	}
	var v shopT
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	for _, x := range []struct {
		v *string
		n int
		l string
	}{{&v.Name, 200, "Tên điểm bán"}, {&v.Preset, 10, "Mẫu ngành"}, {&v.Address, 300, "Địa chỉ"}, {&v.Phone, 40, "Điện thoại"}, {&v.Footer, 300, "Lời cuối hóa đơn"}} {
		if err := trimMax(x.v, x.n, x.l); err != nil {
			return err
		}
	}
	if v.Name == "" {
		return platform.BadRequest("Nhập tên điểm bán")
	}
	set := map[string]bool{}
	for _, f := range v.Features {
		if _, ok := needs[f]; !ok {
			return platform.BadRequest("Tính năng %s không có", f)
		}
		set[f] = true
		if needs[f] != "" {
			set[needs[f]] = true
		}
	}
	v.Features = []string{}
	for f := range set {
		v.Features = append(v.Features, f)
	}
	if v.VAT < 0 || v.VAT > 100 || v.EarnPer < 1 || v.PointValue < 0 {
		return platform.BadRequest("Thuế hoặc cách tính điểm không hợp lệ")
	}
	if v.Sites == nil {
		v.Sites = []int64{}
	}
	if v.Categories == nil {
		v.Categories = []string{}
	}
	if len(v.Tables) > 500 {
		return platform.BadRequest("Tối đa 500 bàn")
	}
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var n int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM wh_site WHERE id = ANY($1) AND is_active`, v.Sites).Scan(&n); err != nil {
			return err
		}
		if n != len(v.Sites) {
			return platform.BadRequest("Có kho đã ngừng dùng hoặc bị chọn hai lần")
		}
		if id == 0 {
			if err := tx.QueryRow(ctx, `INSERT INTO sl_shop (name) VALUES ($1) RETURNING id`, v.Name).Scan(&id); err != nil {
				return err
			}
			v.Active = true
		}
		if !v.Active {
			if err := tx.QueryRow(ctx, `SELECT count(*) FROM sl_sale WHERE shop_id = $1 AND status IN ('TICKET','OPEN','WAIT')`, id).Scan(&n); err != nil {
				return err
			}
			if n > 0 {
				return platform.Conflict("Điểm bán còn %d đơn hoặc bàn đang mở", n)
			}
		}
		t, err := tx.Exec(ctx, `UPDATE sl_shop SET name=$2, preset=$3, features=$4, site_ids=$5, address=NULLIF($6,''), phone=NULLIF($7,''), footer=NULLIF($8,''), vat_percent=$9, earn_per=$10, point_value=$11, is_active=$12, updated_by=$13, updated_at=now(), categories=$14 WHERE id=$1`,
			id, v.Name, v.Preset, v.Features, v.Sites, v.Address, v.Phone, v.Footer, v.VAT, v.EarnPer, v.PointValue, v.Active, p.UserID, v.Categories)
		if err != nil {
			return err
		}
		if t.RowsAffected() == 0 {
			return pgx.ErrNoRows
		}
		keep := []int64{}
		for i, x := range v.Tables {
			if err := trimMax(&x.Name, 60, "Tên bàn"); err != nil {
				return err
			}
			if err := trimMax(&x.Area, 60, "Khu vực"); err != nil {
				return err
			}
			if x.Name == "" {
				return platform.BadRequest("Có bàn chưa đặt tên")
			}
			tid := x.ID
			if err := tx.QueryRow(ctx, `UPDATE sl_table SET area=$3, name=$4, seq=$5, is_active=true WHERE id=$1 AND shop_id=$2 RETURNING id`, x.ID, id, x.Area, x.Name, i).Scan(&tid); err == pgx.ErrNoRows {
				err = tx.QueryRow(ctx, `INSERT INTO sl_table (shop_id, area, name, seq) VALUES ($1,$2,$3,$4) RETURNING id`, id, x.Area, x.Name, i).Scan(&tid)
				if err != nil {
					return err
				}
			} else if err != nil {
				return err
			}
			keep = append(keep, tid)
		}
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM sl_table t JOIN sl_sale s ON s.table_id = t.id AND s.status = 'TICKET' WHERE t.shop_id = $1 AND t.id <> ALL($2)`, id, keep).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return platform.Conflict("Có bàn đang phục vụ, chưa bỏ được")
		}
		if _, err := tx.Exec(ctx, `UPDATE sl_table SET is_active = false WHERE shop_id = $1 AND id <> ALL($2)`, id, keep); err != nil {
			return err
		}
		for code, fs := range screenOf {
			if _, err := tx.Exec(ctx, `UPDATE sys_feature SET is_active = EXISTS (SELECT 1 FROM sl_shop WHERE is_active AND features && $2) WHERE code = $1`, code, fs); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	rbac.Invalidate()
	platform.Audit(ctx, s.DB, p.UserID, "2009", map[bool]string{true: "INSERT", false: "UPDATE"}[op == rbac.Add], "sl_shop", id, nil, v, platform.ClientIP(r))
	platform.OK(w, map[string]any{"id": id})
	return nil
}
