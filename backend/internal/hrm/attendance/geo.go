package attendance

import (
	"context"
	"math"
	"net/http"

	"hrm-ops/internal/platform"
)

// GeoIn: vị trí điện thoại gửi lên khi tự chấm công (tùy chọn).
type GeoIn struct {
	Lat *float64 `json:"lat"`
	Lng *float64 `json:"lng"`
	Acc *float64 `json:"acc"` // độ chính xác (m) do trình duyệt báo
}

type Site struct {
	ID      int64
	Name    string
	Lat     float64
	Lng     float64
	RadiusM float64
}

// GeoResult: kết quả kiểm tra vị trí.
type GeoResult struct {
	Status string   `json:"status"` // OK | OUTSIDE | NO_GPS ; "" = chưa khai báo điểm chấm công (không kiểm tra)
	SiteID *int64   `json:"-"`
	Site   string   `json:"site,omitempty"`
	DistM  *int     `json:"dist_m,omitempty"`
	Lat    *float64 `json:"-"`
	Lng    *float64 `json:"-"`
	AccM   *int     `json:"-"`
}

// Haversine: khoảng cách (m) giữa 2 tọa độ.
func Haversine(lat1, lng1, lat2, lng2 float64) float64 {
	const R = 6371000.0
	rad := math.Pi / 180
	dLat, dLng := (lat2-lat1)*rad, (lng2-lng1)*rad
	a := math.Sin(dLat/2)*math.Sin(dLat/2) + math.Cos(lat1*rad)*math.Cos(lat2*rad)*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * R * math.Asin(math.Min(1, math.Sqrt(a)))
}

// EvalGeo chọn điểm gần nhất và quyết định trong/ngoài vùng.
// Sai số GPS được trừ bớt (tối đa 100 m) để không phạt oan khi tín hiệu yếu.
func EvalGeo(g GeoIn, sites []Site) GeoResult {
	if len(sites) == 0 {
		return GeoResult{Lat: g.Lat, Lng: g.Lng}
	}
	if g.Lat == nil || g.Lng == nil || math.IsNaN(*g.Lat) || math.Abs(*g.Lat) > 90 || math.Abs(*g.Lng) > 180 {
		return GeoResult{Status: "NO_GPS"}
	}
	res := GeoResult{Lat: g.Lat, Lng: g.Lng}
	acc := 0.0
	if g.Acc != nil && *g.Acc > 0 {
		acc = *g.Acc
		a := int(math.Round(acc))
		res.AccM = &a
	}
	tol := math.Min(acc, 100)
	// Chọn điểm có "khoảng vượt bán kính" nhỏ nhất (âm = đang ở trong vùng).
	best, bestOver, bestD := 0, math.MaxFloat64, 0.0
	for i, x := range sites {
		d := Haversine(*g.Lat, *g.Lng, x.Lat, x.Lng)
		if over := d - tol - x.RadiusM; over < bestOver {
			best, bestOver, bestD = i, over, d
		}
	}
	x := sites[best]
	dist := int(math.Round(bestD))
	res.SiteID, res.Site, res.DistM = &x.ID, x.Name, &dist
	res.Status = "OUTSIDE"
	if bestOver <= 0 {
		res.Status = "OK"
	}
	return res
}

func (s *Service) activeSites(ctx context.Context) ([]Site, error) {
	rows, err := s.DB.Query(ctx, `SELECT id, name, lat::float8, lng::float8, radius_m::float8 FROM att_site WHERE is_active AND deleted_at IS NULL`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Site{}
	for rows.Next() {
		var x Site
		if err := rows.Scan(&x.ID, &x.Name, &x.Lat, &x.Lng, &x.RadiusM); err != nil {
			return nil, err
		}
		out = append(out, x)
	}
	return out, rows.Err()
}

// checkGeo đọc vị trí trong body, kiểm tra theo tham số ATT_GEO_MODE (OFF / WARN / BLOCK).
func (s *Service) checkGeo(r *http.Request) (GeoResult, error) {
	var g GeoIn
	if r.ContentLength != 0 {
		_ = platform.Decode(r, &g) // body không bắt buộc
	}
	mode := platform.Param(r.Context(), s.DB, "ATT_GEO_MODE", "WARN")
	if mode == "OFF" {
		return GeoResult{Lat: g.Lat, Lng: g.Lng}, nil
	}
	sites, err := s.activeSites(r.Context())
	if err != nil {
		return GeoResult{}, err
	}
	res := EvalGeo(g, sites)
	if mode == "BLOCK" {
		switch res.Status {
		case "NO_GPS":
			return res, platform.BadRequest("Cần bật định vị (GPS) và cho phép trình duyệt truy cập vị trí để chấm công")
		case "OUTSIDE":
			return res, platform.BadRequest("Bạn đang ở ngoài vùng chấm công: cách %s %d m. Nếu đi công tác, hãy khai báo chấm công bù (1102)", res.Site, *res.DistM)
		}
	}
	return res, nil
}
