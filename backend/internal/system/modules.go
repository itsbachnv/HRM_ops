package system

import (
	"net/http"

	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// badges: số việc chờ theo mã tính năng, gom từ các phân hệ đang bật.
func (s *Service) badges(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	out := map[string]int{}
	for _, m := range s.Modules {
		if m.Badges != nil && m.On(p) {
			m.Badges(r.Context(), p, out)
		}
	}
	var unread int
	_ = s.DB.QueryRow(r.Context(), `SELECT count(*) FROM sys_notification
		WHERE recipient_user_id=$1 AND is_read=false
		  AND (expires_at IS NULL OR expires_at > now())`, p.UserID).Scan(&unread)
	if p.Can("1009", rbac.View) && unread > 0 {
		out["1009"] = unread
	}
	platform.OK(w, out)
	return nil
}

// dashboard: số liệu Tổng quan, gom từ các phân hệ đang bật.
func (s *Service) dashboard(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	out := map[string]any{}
	for _, m := range s.Modules {
		if m.Dashboard != nil && m.On(p) {
			m.Dashboard(r.Context(), p, out)
		}
	}
	platform.OK(w, out)
	return nil
}

type screenRow struct {
	Code string `json:"code"`
	Name string `json:"name"`
	On   bool   `json:"on"` // công tắc riêng của màn
}

type moduleRow struct {
	Code      string      `json:"code"`
	Name      string      `json:"name"`
	Group     string      `json:"group_code"`
	GroupName string      `json:"group_name"`
	Enabled   bool        `json:"enabled"` // công tắc
	Running   bool        `json:"running"` // chạy thật (công tắc bật và đủ phân hệ nó cần)
	Requires  []string    `json:"requires"`
	Features  []screenRow `json:"features"` // màn thuộc phân hệ
	Shared    []string    `json:"shared"`   // màn vẫn mở dù phân hệ này đang tắt (phân hệ khác cần)
}

// modules: danh sách phân hệ và trạng thái (1008).
func (s *Service) modules(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1008", rbac.View); err != nil {
		return err
	}
	rows, err := s.DB.Query(r.Context(), `SELECT m.code, m.name, g.code, g.name, m.is_enabled,
		EXISTS (SELECT 1 FROM v_module_on o WHERE o.code = m.code), m.requires::text[],
		COALESCE((SELECT json_agg(json_build_object('code', f.code, 'name', f.name, 'on', f.is_on) ORDER BY f.sort, f.code) FROM sys_feature f WHERE f.module_code = m.code AND f.is_active), '[]'),
		ARRAY(SELECT f.code || ' ' || f.name FROM sys_feature f JOIN v_feature_on o ON o.code = f.code
		      WHERE f.module_code = m.code AND NOT o.module_on ORDER BY f.sort, f.code)
		FROM sys_module m JOIN sys_module_group g ON g.code = m.group_code ORDER BY g.sort, m.sort`)
	if err != nil {
		return err
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByPos[moduleRow])
	if err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

// saveModules bật / tắt một hoặc nhiều phân hệ, hoặc từng màn: {"14": false, "2004": false}.
func (s *Service) saveModules(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1008", rbac.Edit); err != nil {
		return err
	}
	var in map[string]bool
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if len(in) == 0 {
		return platform.BadRequest("Chưa chọn phân hệ hoặc màn")
	}
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		for code, on := range in {
			var group string
			var old bool
			if len(code) == 4 {
				if err := tx.QueryRow(ctx, `SELECT m.group_code, f.is_on FROM sys_feature f JOIN sys_module m ON m.code = f.module_code WHERE f.code = $1 FOR UPDATE OF f`, code).Scan(&group, &old); err != nil {
					if err == pgx.ErrNoRows {
						return platform.BadRequest("Không có màn %s", code)
					}
					return err
				}
				if group == "SYS" && !on {
					return platform.BadRequest("Màn của phân hệ Hệ thống luôn bật")
				}
				if old == on {
					continue
				}
				if _, err := tx.Exec(ctx, `UPDATE sys_feature SET is_on = $2 WHERE code = $1`, code, on); err != nil {
					return err
				}
				platform.Audit(ctx, tx, p.UserID, "1008", "TOGGLE_FEATURE", "sys_feature", code,
					map[string]bool{"enabled": old}, map[string]bool{"enabled": on}, platform.ClientIP(r))
				continue
			}
			if err := tx.QueryRow(ctx, `SELECT group_code, is_enabled FROM sys_module WHERE code = $1 FOR UPDATE`, code).Scan(&group, &old); err != nil {
				if err == pgx.ErrNoRows {
					return platform.BadRequest("Không có phân hệ %s", code)
				}
				return err
			}
			if group == "SYS" && !on {
				return platform.BadRequest("Phân hệ Hệ thống luôn bật")
			}
			if old == on {
				continue
			}
			if _, err := tx.Exec(ctx, `UPDATE sys_module SET is_enabled = $2 WHERE code = $1`, code, on); err != nil {
				return err
			}
			platform.Audit(ctx, tx, p.UserID, "1008", "TOGGLE_MODULE", "sys_module", code,
				map[string]bool{"enabled": old}, map[string]bool{"enabled": on}, platform.ClientIP(r))
		}
		return nil
	})
	if err != nil {
		return err
	}
	rbac.Invalidate()
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
