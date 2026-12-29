package people

import (
	"context"
	"crypto/rand"
	"fmt"
	"math/big"
	"net/http"
	"regexp"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"hrm-ops/internal/auth"
	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

// Account: tài khoản vừa tạo. Mật khẩu tạm chỉ trả về một lần, DB chỉ giữ bản băm.
type Account struct {
	EmployeeID int64  `json:"employee_id"`
	EmpCode    string `json:"emp_code"`
	FullName   string `json:"full_name"`
	Username   string `json:"username"`
	Password   string `json:"password"`
}

const (
	pwLower = "abcdefghjkmnpqrstuvwxyz" // bỏ i l o 0 1 để đọc cho nhau không nhầm
	pwDigit = "23456789"
)

func pickChars(set string, n int) (string, error) {
	var b strings.Builder
	for i := 0; i < n; i++ {
		k, err := rand.Int(rand.Reader, big.NewInt(int64(len(set))))
		if err != nil {
			return "", err
		}
		b.WriteByte(set[k.Int64()])
	}
	return b.String(), nil
}

// tempPassword: 6 chữ + 4 số, dễ gõ trên điện thoại; người dùng phải đổi ở lần đăng nhập đầu.
func tempPassword() (string, error) {
	a, err := pickChars(pwLower, 6)
	if err != nil {
		return "", err
	}
	d, err := pickChars(pwDigit, 4)
	return a + d, err
}

var (
	notWord  = regexp.MustCompile(`[^a-z0-9 ]+`)
	loneMark = regexp.MustCompile(`[\x{0300}-\x{036f}]+`) // dấu gõ tách rời (máy Mac, Excel)
)

// usernameOf: tên + chữ đầu của họ và đệm, không dấu: "Nguyễn Văn Bách" → bachnv.
// Tên chỉ có hai chữ thì lấy hai chữ cái đầu của họ: "Trần Anh" → anhtr. Không đọc được tên thì trả "".
func usernameOf(fullName string) string {
	plain := loneMark.ReplaceAllString(platform.Unaccent(fullName), "")
	w := strings.Fields(notWord.ReplaceAllString(plain, " "))
	if len(w) == 0 {
		return ""
	}
	name, rest := w[len(w)-1], w[:len(w)-1]
	if len(rest) == 1 {
		return name + rest[0][:min(2, len(rest[0]))]
	}
	for _, x := range rest {
		name += x[:1]
	}
	return name
}

// createAccount tạo tài khoản cho nhân viên: tên đăng nhập viết tắt từ họ tên (trùng thì thêm số), chỉ vai trò EMPLOYEE, bắt đổi mật khẩu.
// Trả nil nếu nhân viên đã có tài khoản, đã nghỉ hoặc đã xóa.
func createAccount(ctx context.Context, tx pgx.Tx, byUser, empID int64) (*Account, error) {
	a := Account{EmployeeID: empID}
	var skip bool
	// Khóa dòng nhân viên để hai người bấm cùng lúc không tạo hai tài khoản
	err := tx.QueryRow(ctx, `SELECT emp_code, full_name, deleted_at IS NOT NULL OR status <> 'ACTIVE'
		FROM hr_employee WHERE id = $1 FOR UPDATE`, empID).Scan(&a.EmpCode, &a.FullName, &skip)
	if err != nil || skip {
		return nil, err
	}
	var has bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sys_user WHERE employee_id = $1)`, empID).Scan(&has); err != nil || has {
		return nil, err
	}
	if a.Password, err = tempPassword(); err != nil {
		return nil, err
	}
	hash, err := auth.HashPassword(a.Password)
	if err != nil {
		return nil, err
	}
	base := usernameOf(a.FullName)
	if base == "" {
		base = strings.ToLower(a.EmpCode)
	}
	// Hai người trùng tên được thêm cùng lúc: xếp hàng để không lấy cùng một tên đăng nhập
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext('sys_user.username'))`); err != nil {
		return nil, err
	}
	var uid int64
	for i := 1; ; i++ {
		a.Username = base
		if i > 1 {
			a.Username = fmt.Sprintf("%s%d", base, i)
		}
		var taken bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM sys_user WHERE lower(username) = $1)`, a.Username).Scan(&taken); err != nil {
			return nil, err
		}
		if !taken {
			break
		}
	}
	if err := tx.QueryRow(ctx, `INSERT INTO sys_user (username, password_hash, employee_id, must_change_pw, updated_by)
		VALUES ($1, $2, $3, true, $4) RETURNING id`, a.Username, hash, empID, byUser).Scan(&uid); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `INSERT INTO sys_user_role (user_id, role_id) SELECT $1, id FROM sys_role WHERE code = 'EMPLOYEE'`, uid); err != nil {
		return nil, err
	}
	return &a, nil
}

// lockAccounts khóa tài khoản khi nhân viên nghỉ việc hoặc bị xóa. Tài khoản quản trị để người có quyền 1001 xử lý.
func lockAccounts(ctx context.Context, tx pgx.Tx, empID string) error {
	_, err := tx.Exec(ctx, `UPDATE sys_user u SET is_active = false, token_version = token_version + 1
		WHERE u.employee_id = $1::bigint AND u.is_active AND NOT EXISTS (
			SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id WHERE ur.user_id = u.id AND r.code = 'ADMIN')`, empID)
	if err == nil {
		rbac.Invalidate()
	}
	return err
}

func (s *Service) routes(r chi.Router) {
	r.Get("/hr/accounts/missing", platform.H(s.missingAccounts))
	r.Post("/hr/accounts", platform.H(s.createAccounts))
}

// missingAccounts: nhân viên đang làm chưa có tài khoản, trong phạm vi dữ liệu của người xem.
func (s *Service) missingAccounts(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	if err := p.Require("1201", rbac.Add); err != nil {
		return err
	}
	args := []any{}
	cond := p.ScopeSQL(r.Context(), s.DB, "1201", "e.id", "e.dept_id", &args)
	rows, err := s.DB.Query(r.Context(), `SELECT e.id, e.emp_code, e.full_name, COALESCE(e.emp_type,''), COALESCE(d.name,'')
		FROM hr_employee e LEFT JOIN hr_department d ON d.id = e.dept_id
		WHERE e.deleted_at IS NULL AND e.status = 'ACTIVE' AND NOT EXISTS (SELECT 1 FROM sys_user u WHERE u.employee_id = e.id)
		  AND `+cond+` ORDER BY e.emp_code`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var code, name, typ, dept string
		if err := rows.Scan(&id, &code, &name, &typ, &dept); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "emp_code": code, "full_name": name, "emp_type": typ, "dept_name": dept})
	}
	if err := rows.Err(); err != nil {
		return err
	}
	platform.OK(w, out)
	return nil
}

func (s *Service) createAccounts(w http.ResponseWriter, r *http.Request) error {
	ctx := r.Context()
	p := rbac.From(ctx)
	if err := p.Require("1201", rbac.Add); err != nil {
		return err
	}
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if len(in.IDs) == 0 || len(in.IDs) > 500 {
		return platform.BadRequest("Chọn từ 1 đến 500 nhân viên")
	}
	for _, id := range in.IDs {
		if !p.CanAccessEmployee(ctx, s.DB, "1201", id) {
			return platform.Forbidden("Có nhân viên ngoài phạm vi dữ liệu của bạn")
		}
	}
	accounts := []Account{}
	names := []string{}
	err := platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		for _, id := range in.IDs {
			a, err := createAccount(ctx, tx, p.UserID, id)
			if err != nil {
				return err
			}
			if a != nil {
				accounts = append(accounts, *a)
				names = append(names, a.Username)
			}
		}
		return nil
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1201", "CREATE_ACCOUNT", "sys_user", "", nil, map[string]any{"usernames": names}, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"accounts": accounts})
	return nil
}
