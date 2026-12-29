package loading

import (
	"context"
	"fmt"
	"strconv"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/module"
	"hrm-ops/internal/rbac"
)

// cards: chuyến hàng gửi được vào tin nhắn, đúng phạm vi người gửi được xem ở 1401.
func (s *Service) cards(ctx context.Context, p *rbac.Principal, q string, id int64) ([]module.Card, error) {
	if err := p.Require("1401", rbac.View); err != nil {
		return nil, err
	}
	args := []any{id, q}
	rows, err := s.DB.Query(ctx, `SELECT t.id, t.trip_no, to_char(t.trip_date,'DD/MM/YYYY'), CASE t.direction WHEN 'IN' THEN 'Nhập' ELSE 'Xuất' END,
		COALESCE(t.vehicle_plate,''), COALESCE(t.driver_name,''), COALESCE(c.name,''), t.quantity::float8, CASE t.unit WHEN 'TON' THEN 'tấn' WHEN 'PACKAGE' THEN 'kiện' ELSE 'chuyến' END
		FROM ld_trip t LEFT JOIN ld_cargo_type c ON c.id = t.cargo_type_id
		WHERE t.deleted_at IS NULL AND t.status <> 'CANCEL' AND `+s.scopeTrip(ctx, p, &args)+`
		  AND CASE WHEN $1::bigint > 0 THEN t.id = $1::bigint ELSE f_unaccent(concat_ws(' ', t.trip_no, t.vehicle_plate, t.driver_name, c.name)) LIKE '%' || f_unaccent($2::text) || '%' END
		ORDER BY t.trip_date DESC, t.id DESC LIMIT 20`, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (module.Card, error) {
		var no, date, dir, plate, driver, cargo, unit string
		var qty float64
		c := module.Card{Kind: "TRIP", Feature: "1401"}
		err := r.Scan(&c.ID, &no, &date, &dir, &plate, &driver, &cargo, &qty, &unit)
		c.Title = module.Join("Chuyến "+no, plate)
		c.Sub = module.Join(date, dir, cargo, strconv.FormatFloat(qty, 'f', -1, 64)+" "+unit, driver)
		c.Name = no
		c.Row("Ngày", module.Join(date, dir))
		c.Row("Biển số", plate)
		c.Row("Lái xe", driver)
		c.Row("Hàng", cargo)
		c.Row("Số lượng", strconv.FormatFloat(qty, 'f', -1, 64)+" "+unit)
		c.Link = fmt.Sprintf("/f/1401?id=%d", c.ID)
		return c, err
	})
}
