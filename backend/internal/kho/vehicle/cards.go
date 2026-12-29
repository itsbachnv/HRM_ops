package vehicle

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// cards: phiếu cân gửi được vào tin nhắn.
func (s *Service) cards(ctx context.Context, p *rbac.Principal, q string, id int64) ([]module.Card, error) {
	if err := p.Require("1502", rbac.View); err != nil {
		return nil, err
	}
	rows, err := s.DB.Query(ctx, `SELECT t.id, COALESCE(NULLIF(t.ticket_no,''), '#' || t.id), COALESCE(to_char(t.weigh_time AT TIME ZONE 'Asia/Ho_Chi_Minh','DD/MM/YYYY HH24:MI'),''),
		COALESCE(t.vehicle_plate,''), COALESCE(p.name, t.customer, ''), COALESCE(t.goods_name,''), COALESCE(trim(to_char(t.net_kg,'FM999999990')),'')
		FROM vt_ticket t LEFT JOIN vt_partner p ON p.id = t.partner_id
		WHERE t.deleted_at IS NULL AND t.status <> 'REJECTED'
		  AND CASE WHEN $1::bigint > 0 THEN t.id = $1::bigint ELSE f_unaccent(concat_ws(' ', t.ticket_no, t.vehicle_plate, t.driver_name, t.customer, p.name)) LIKE '%' || f_unaccent($2::text) || '%' END
		ORDER BY t.id DESC LIMIT 20`, id, q)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(r pgx.CollectableRow) (module.Card, error) {
		var no, at, plate, partner, goods, net string
		c := module.Card{Kind: "TICKET", Feature: "1502"}
		err := r.Scan(&c.ID, &no, &at, &plate, &partner, &goods, &net)
		if net != "" {
			net += " kg"
		}
		c.Title = module.Join("Phiếu cân "+no, plate)
		c.Sub = module.Join(at, partner, goods, net)
		c.Name = "Phiếu " + no
		c.Row("Giờ cân", at)
		c.Row("Biển số", plate)
		c.Row("Công ty", partner)
		c.Row("Hàng", goods)
		c.Row("Khối lượng", net)
		c.Link = fmt.Sprintf("/f/1502?id=%d", c.ID)
		return c, err
	})
}

// FromChat đưa ảnh trong tin nhắn vào hàng đợi bóc tách như ảnh tải lên ở 1501. Người gọi đã kiểm tra quyền đọc tin.
// Phiếu ghi tên người chụp ảnh (người tải tệp lên) để lái xe vẫn thấy phiếu của mình.
func (s *Service) FromChat(ctx context.Context, p *rbac.Principal, fileIDs []int64) (created int, dup string, err error) {
	if err := p.Require("1501", rbac.Add); err != nil {
		return 0, "", err
	}
	for _, id := range fileIDs {
		var hash string
		if err := s.DB.QueryRow(ctx, `SELECT COALESCE(sha256,'') FROM sys_file WHERE id = $1`, id).Scan(&hash); err != nil {
			return created, dup, platform.NotFound("Ảnh không còn")
		}
		if d := s.findDupUpload(ctx, hash); d != nil {
			dup = fmt.Sprint(d["message"])
			continue
		}
		if _, err := s.DB.Exec(ctx, `INSERT INTO vt_upload (file_id, source, uploaded_by) SELECT id, 'CHAT', uploaded_by FROM sys_file WHERE id = $1`, id); err != nil {
			return created, dup, err
		}
		created++
	}
	if created > 0 {
		s.Wake()
	}
	return created, dup, nil
}
