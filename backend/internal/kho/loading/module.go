package loading

import (
	"context"
	"net/http"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/module"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

func (s *Service) Module() module.Module {
	registerHooks()
	return module.Module{Codes: []string{"14"}, Routes: func(r chi.Router) {
		s.Routes(r)
		r.Get("/cargo-types", platform.H(s.cargoTypes))
	}, Badges: s.badges, Cards: map[string]module.CardFinder{"TRIP": s.cards}}
}

func (s *Service) badges(ctx context.Context, p *rbac.Principal, out map[string]int) {
	if !p.Can("1401", rbac.Approve) && !p.Can("1401", rbac.Edit) {
		return
	}
	var n int
	_ = s.DB.QueryRow(ctx, `SELECT count(*) FROM ld_trip WHERE status = 'DRAFT' AND deleted_at IS NULL`).Scan(&n)
	out["1401"] = n
}

// PayrollSource cung cấp tiền bốc xếp "vào lương" cho bảng lương (payroll.PieceWork).
// Chuyến đã xác nhận trước khi tắt phân hệ bốc xếp vẫn là tiền còn nợ người lao động nên vẫn được tính.
type PayrollSource struct{}

// Pending: các dòng chưa trả của chuyến trả qua lương trong khoảng ngày, theo nhân viên.
func (PayrollSource) Pending(ctx context.Context, tx pgx.Tx, from, to time.Time) (map[int64][]int64, map[int64]float64, error) {
	rows, err := tx.Query(ctx, `SELECT w.id, w.employee_id, w.amount::float8 FROM ld_trip_worker w JOIN ld_trip t ON t.id = w.trip_id
		WHERE t.deleted_at IS NULL AND t.status = 'CONFIRMED' AND t.pay_method = 'PAYROLL'
		  AND w.paid_status = 'UNPAID' AND w.payment_id IS NULL AND t.trip_date BETWEEN $1 AND $2 ORDER BY w.id`, from, to)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	ids, amounts := map[int64][]int64{}, map[int64]float64{}
	for rows.Next() {
		var id, emp int64
		var amount float64
		if err := rows.Scan(&id, &emp, &amount); err != nil {
			return nil, nil, err
		}
		ids[emp] = append(ids[emp], id)
		amounts[emp] += amount
	}
	return ids, amounts, rows.Err()
}

// MarkPaid đánh dấu đã trả qua lương: khóa = dòng bảng lương, giá trị = các dòng bốc xếp.
func (PayrollSource) MarkPaid(ctx context.Context, tx pgx.Tx, lines map[int64][]int64) error {
	for payLine, ids := range lines {
		if len(ids) == 0 {
			continue
		}
		ct, err := tx.Exec(ctx, `UPDATE ld_trip_worker SET paid_status = 'PAID', payroll_line_id = $1
			WHERE id = ANY($2) AND paid_status = 'UNPAID' AND payment_id IS NULL`, payLine, ids)
		if err != nil {
			return err
		}
		if int(ct.RowsAffected()) != len(ids) {
			return platform.Conflict("Có dòng bốc xếp đã được trả tiền mặt sau khi tính lương. Hãy bấm Tính lại.")
		}
	}
	return MarkPaidTrips(ctx, tx)
}

func (s *Service) cargoTypes(w http.ResponseWriter, r *http.Request) error {
	rows, err := s.DB.Query(r.Context(), `SELECT id, code, name FROM ld_cargo_type WHERE deleted_at IS NULL ORDER BY name`)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name string
		if err := rows.Scan(&id, &code, &name); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "code": code, "name": name})
	}
	platform.OK(w, out)
	return nil
}
