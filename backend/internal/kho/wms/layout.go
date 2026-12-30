package wms

import (
	"encoding/json"
	"math"
	"net/http"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// 1719 Sơ đồ kho theo đặc tả Design Layout: mỗi kho, mỗi khu có vị trí con có đúng một bản vẽ; lưu là ghi đè cả bản vẽ.

const mapMax = 200 // m mỗi chiều (R2)

type placeT struct {
	ID int64   `json:"id"`
	X  float64 `json:"x"`
	Y  float64 `json:"y"`
	R  bool    `json:"r,omitempty"`
	W  float64 `json:"w,omitempty"`
	H  float64 `json:"h,omitempty"`
}

type zoneT struct {
	ID    string  `json:"id"`
	Kind  string  `json:"kind"`
	Name  string  `json:"name"`
	Color string  `json:"color"`
	X     float64 `json:"x"`
	Y     float64 `json:"y"`
	W     float64 `json:"w"`
	H     float64 `json:"h"`
}

// childT: vị trí con trực tiếp của nơi đang vẽ. Len, Dep > 0 khi là kệ.
type childT struct {
	Code     string
	Len, Dep float64
}

func ceil1(v float64) float64  { return math.Max(.1, math.Ceil(v*10-1e-6)/10) }
func round1(v float64) float64 { return math.Round(v*10) / 10 }

func outside(x, y, w, h float64) bool {
	return !(x >= 0 && y >= 0 && x+w <= mapMax+eps && y+h <= mapMax+eps)
}

// checkLayout: R2, R3, R4 — đúng vị trí con, mỗi vị trí một lần, trong khung vẽ, không chồng nhau.
func checkLayout(kids map[int64]childT, places []placeT, zones []zoneT) error {
	seen := map[int64]bool{}
	for i := range places {
		p := &places[i]
		k, ok := kids[p.ID]
		if !ok {
			return platform.Conflict("Có vị trí trên sơ đồ không còn trong kho. Tải lại trang rồi làm lại.")
		}
		if seen[p.ID] {
			return platform.BadRequest("%s được đặt hai lần", k.Code)
		}
		seen[p.ID] = true
		p.X, p.Y = round1(p.X), round1(p.Y)
		if k.Len > 0 {
			if p.W, p.H = ceil1(k.Len), ceil1(k.Dep); p.R {
				p.W, p.H = p.H, p.W
			}
		} else if p.W, p.H, p.R = round1(p.W), round1(p.H), false; !(p.W >= 1 && p.H >= 1) {
			return platform.BadRequest("%s phải rộng ít nhất 1 × 1 m", k.Code)
		}
		if outside(p.X, p.Y, p.W, p.H) {
			return platform.BadRequest("%s nằm ngoài sơ đồ (tối đa %d × %d m)", k.Code, mapMax, mapMax)
		}
		for _, o := range places[:i] {
			if p.X < o.X+o.W-eps && o.X < p.X+p.W-eps && p.Y < o.Y+o.H-eps && o.Y < p.Y+p.H-eps {
				return platform.BadRequest("%s đè lên %s", k.Code, kids[o.ID].Code)
			}
		}
	}
	for i := range zones {
		z := &zones[i]
		if err := clean(&z.Name, 60, "Tên vùng"); err != nil {
			return err
		}
		if !in(z.Kind, "ROOM", "ZONE", "GROUND", "DOCK") || !in(z.Color, "", "blue", "green", "amber", "red", "violet", "gray") || len(z.ID) == 0 || len(z.ID) > 40 {
			return platform.BadRequest("Vùng vẽ không hợp lệ")
		}
		z.X, z.Y, z.W, z.H = round1(z.X), round1(z.Y), round1(z.W), round1(z.H)
		if !(z.W >= .5 && z.H >= .5) || outside(z.X, z.Y, z.W, z.H) {
			return platform.BadRequest("Vùng %s nằm ngoài sơ đồ hoặc quá nhỏ", nz(z.Name, "chưa đặt tên"))
		}
	}
	return nil
}

func (s *Service) layout(w http.ResponseWriter, r *http.Request) error {
	if _, err := needAny(r); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	b, err := one(r.Context(), s.DB, `SELECT u.id AS unit_id, COALESCE(l.rev,0) AS rev, COALESCE(l.places,'[]') AS places, COALESCE(l.zones,'[]') AS zones, l.updated_at,
		(SELECT COALESCE(e.full_name, y.username) FROM sys_user y LEFT JOIN hr_employee e ON e.id = y.employee_id WHERE y.id = l.updated_by) AS updated_by
		FROM wh_unit u LEFT JOIN wh_layout l ON l.unit_id = u.id WHERE u.id = $1`, id)
	if err == pgx.ErrNoRows {
		return platform.NotFound("Sơ đồ này không còn")
	}
	if err == nil {
		platform.OK(w, b)
	}
	return err
}

func (s *Service) saveLayout(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1719", rbac.Edit)
	if err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var v struct {
		Rev    int      `json:"rev"`
		Places []placeT `json:"places"`
		Zones  []zoneT  `json:"zones"`
	}
	if err := platform.Decode(r, &v); err != nil {
		return err
	}
	if len(v.Places) > 2000 || len(v.Zones) > 300 {
		return platform.BadRequest("Một sơ đồ tối đa 2.000 vị trí và 300 vùng")
	}
	ctx, rev := r.Context(), 0
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if err := lock(ctx, tx); err != nil { // cùng khóa với việc khai vị trí: không ai xóa, đổi cỡ kệ giữa chừng
			return err
		}
		var kind string
		if err := tx.QueryRow(ctx, `SELECT u.kind, COALESCE(l.rev,0) FROM wh_unit u LEFT JOIN wh_layout l ON l.unit_id = u.id WHERE u.id = $1`, id).Scan(&kind, &rev); err == pgx.ErrNoRows {
			return platform.NotFound("Sơ đồ này không còn")
		} else if err != nil {
			return err
		}
		if kind != "ROOT" && kind != "AREA" {
			return platform.BadRequest("Chỉ kho và khu mới có sơ đồ mặt bằng")
		}
		if rev != v.Rev {
			return platform.Conflict("Người khác vừa lưu sơ đồ này. Tải lại trang để xem bản mới rồi sửa tiếp.")
		}
		rows, err := tx.Query(ctx, `SELECT id, code, COALESCE(sections*section_w,0)::float8, COALESCE(depth,0)::float8 FROM wh_unit WHERE parent_id = $1 AND kind <> 'CELL'`, id)
		if err != nil {
			return err
		}
		kids := map[int64]childT{}
		var k int64
		var c childT
		if _, err := pgx.ForEachRow(rows, []any{&k, &c.Code, &c.Len, &c.Dep}, func() error { kids[k] = c; return nil }); err != nil {
			return err
		}
		if err := checkLayout(kids, v.Places, v.Zones); err != nil {
			return err
		}
		pj, _ := json.Marshal(append([]placeT{}, v.Places...))
		zj, _ := json.Marshal(append([]zoneT{}, v.Zones...))
		rev++
		_, err = tx.Exec(ctx, `INSERT INTO wh_layout (unit_id,rev,places,zones,updated_by) VALUES ($1,$2,$3,$4,$5)
			ON CONFLICT (unit_id) DO UPDATE SET rev=$2, places=$3, zones=$4, updated_by=$5, updated_at=now()`, id, rev, string(pj), string(zj), p.UserID)
		return err
	})
	if err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1719", "UPDATE", "wh_layout", id, map[string]any{"rev": rev, "places": len(v.Places), "zones": len(v.Zones)})
	platform.OK(w, map[string]any{"rev": rev})
	return nil
}

// resetLayout: bỏ bản vẽ, về tự xếp (R35). Không đụng tới vị trí hay hàng.
func (s *Service) resetLayout(w http.ResponseWriter, r *http.Request) error {
	p, err := need(r, "1719", rbac.Delete)
	if err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	// giữ bản vẽ vừa bỏ trong nhật ký để còn dựng lại được
	var old json.RawMessage
	if err := s.DB.QueryRow(r.Context(), `DELETE FROM wh_layout WHERE unit_id = $1 RETURNING jsonb_build_object('places',places,'zones',zones)`, id).Scan((*[]byte)(&old)); err == pgx.ErrNoRows {
		return platform.NotFound("Sơ đồ này chưa lưu lần nào")
	} else if err != nil {
		return err
	}
	s.audit(r, s.DB, p, "1719", "DELETE", "wh_layout", id, old)
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
