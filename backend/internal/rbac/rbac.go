// Package rbac nạp quyền người dùng theo mã tính năng và kiểm tra quyền ở backend.
package rbac

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
)

// Thao tác
const (
	View    = 'V'
	Add     = 'A'
	Edit    = 'E'
	Delete  = 'D'
	Approve = 'P'
	Export  = 'X'
)

var opName = map[byte]string{View: "xem", Add: "thêm", Edit: "sửa", Delete: "xóa", Approve: "duyệt", Export: "xuất"}

type Perm struct {
	V, A, E, D, P, X bool
	Scope            string // SELF|DEPT|ALL
}

func (p Perm) Has(op byte) bool {
	switch op {
	case View:
		return p.V
	case Add:
		return p.A
	case Edit:
		return p.E
	case Delete:
		return p.D
	case Approve:
		return p.P
	case Export:
		return p.X
	}
	return false
}

func (p Perm) Ops() string {
	s := ""
	for _, op := range []byte{View, Add, Edit, Delete, Approve, Export} {
		if p.Has(op) {
			s += string(op)
		}
	}
	return s
}

var scopeRank = map[string]int{"SELF": 1, "DEPT": 2, "ALL": 3}

type Principal struct {
	UserID       int64
	Username     string
	TokenVersion int
	MustChangePW bool
	EmployeeID   *int64
	EmpName      string
	DeptID       *int64
	Roles        []string
	Perms        map[string]Perm
	Modules      map[string]bool // phân hệ đang bật (v_module_on)
	off          map[string]bool // tính năng bị ẩn vì phân hệ tắt
	deptIDs      []int64
	deptLoaded   bool
	mu           sync.Mutex
}

func (p *Principal) Can(code string, op byte) bool {
	pm, ok := p.Perms[code]
	return ok && pm.Has(op)
}

// ModuleOn cho biết phân hệ (2 số đầu của mã) đang bật.
func (p *Principal) ModuleOn(code string) bool { return p.Modules[code] }

func ErrModuleOff(code string) error {
	return platform.Err(403, "MODULE_DISABLED", "Phân hệ %s đang tắt. Quản trị bật lại ở màn 1008", code)
}

func (p *Principal) Require(code string, op byte) error {
	if p.off[code] {
		return ErrModuleOff(code[:2])
	}
	if !p.Can(code, op) {
		return platform.Forbidden("Bạn không có quyền %s trên tính năng %s", opName[op], code)
	}
	return nil
}

func (p *Principal) Scope(code string) string {
	if pm, ok := p.Perms[code]; ok {
		return pm.Scope
	}
	return "SELF"
}

func (p *Principal) EmpID() int64 {
	if p.EmployeeID == nil {
		return 0
	}
	return *p.EmployeeID
}

// DeptIDs trả danh sách phòng ban người dùng quản lý được: phòng ban của mình + con cháu,
// cộng các phòng ban mình làm trưởng (và con cháu).
func (p *Principal) DeptIDs(ctx context.Context, db *pgxpool.Pool) []int64 {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.deptLoaded {
		return p.deptIDs
	}
	p.deptLoaded = true
	if p.EmployeeID == nil {
		return nil
	}
	rows, err := db.Query(ctx, `
		WITH RECURSIVE t AS (
		  SELECT d.id FROM hr_department d
		   WHERE d.deleted_at IS NULL AND (d.id = (SELECT dept_id FROM hr_employee WHERE id = $1) OR d.manager_id = $1)
		  UNION
		  SELECT c.id FROM hr_department c JOIN t ON c.parent_id = t.id WHERE c.deleted_at IS NULL
		) SELECT id FROM t`, *p.EmployeeID)
	if err != nil {
		return nil
	}
	defer rows.Close()
	for rows.Next() {
		var id int64
		if rows.Scan(&id) == nil {
			p.deptIDs = append(p.deptIDs, id)
		}
	}
	return p.deptIDs
}

// ScopeSQL sinh điều kiện lọc phạm vi dữ liệu cho tính năng code.
// empCol/deptCol là biểu thức cột nhân viên / phòng ban (có thể rỗng). args được nối thêm tham số.
func (p *Principal) ScopeSQL(ctx context.Context, db *pgxpool.Pool, code, empCol, deptCol string, args *[]any) string {
	switch p.Scope(code) {
	case "ALL":
		return "TRUE"
	case "DEPT":
		if deptCol == "" {
			if empCol == "" {
				return "TRUE"
			}
			*args = append(*args, p.EmpID())
			return fmt.Sprintf("%s = $%d", empCol, len(*args))
		}
		*args = append(*args, p.DeptIDs(ctx, db))
		c := fmt.Sprintf("%s = ANY($%d)", deptCol, len(*args))
		if empCol != "" {
			*args = append(*args, p.EmpID())
			c = fmt.Sprintf("(%s OR %s = $%d)", c, empCol, len(*args))
		}
		return c
	default:
		if empCol == "" {
			return "TRUE"
		}
		*args = append(*args, p.EmpID())
		return fmt.Sprintf("%s = $%d", empCol, len(*args))
	}
}

// CanAccessEmployee kiểm tra người dùng có được thao tác dữ liệu của nhân viên empID theo phạm vi của code.
func (p *Principal) CanAccessEmployee(ctx context.Context, db *pgxpool.Pool, code string, empID int64) bool {
	switch p.Scope(code) {
	case "ALL":
		return true
	case "DEPT":
		if empID == p.EmpID() {
			return true
		}
		var dept *int64
		if db.QueryRow(ctx, `SELECT dept_id FROM hr_employee WHERE id = $1`, empID).Scan(&dept) != nil || dept == nil {
			return false
		}
		for _, d := range p.DeptIDs(ctx, db) {
			if d == *dept {
				return true
			}
		}
		return false
	default:
		return empID == p.EmpID() && empID != 0
	}
}

// ===== Nạp quyền & cache =====

type cacheEntry struct {
	p  *Principal
	at time.Time
}

var (
	cacheMu sync.Mutex
	cache   = map[int64]cacheEntry{}
)

// Invalidate xóa cache quyền (gọi khi sửa vai trò / người dùng).
func Invalidate() {
	cacheMu.Lock()
	cache = map[int64]cacheEntry{}
	cacheMu.Unlock()
}

func Load(ctx context.Context, db *pgxpool.Pool, userID int64) (*Principal, error) {
	cacheMu.Lock()
	if e, ok := cache[userID]; ok && time.Since(e.at) < 30*time.Second {
		cacheMu.Unlock()
		// trả bản sao để deptIDs lười nạp không dùng chung giữa request
		return clone(e.p), nil
	}
	cacheMu.Unlock()

	p := &Principal{UserID: userID, Perms: map[string]Perm{}, Modules: map[string]bool{}, off: map[string]bool{}}
	var active bool
	var empName *string
	err := db.QueryRow(ctx, `SELECT u.username, u.is_active, u.must_change_pw, u.token_version, u.employee_id, e.full_name, e.dept_id
		FROM sys_user u LEFT JOIN hr_employee e ON e.id = u.employee_id WHERE u.id = $1`, userID).
		Scan(&p.Username, &active, &p.MustChangePW, &p.TokenVersion, &p.EmployeeID, &empName, &p.DeptID)
	if err != nil {
		return nil, platform.Err(401, "UNAUTHORIZED", "Tài khoản không tồn tại")
	}
	if !active {
		return nil, platform.Err(401, "UNAUTHORIZED", "Tài khoản đã bị khóa")
	}
	if empName != nil {
		p.EmpName = *empName
	}
	rows, err := db.Query(ctx, `SELECT r.code FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id WHERE ur.user_id = $1 ORDER BY r.code`, userID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var c string
		_ = rows.Scan(&c)
		p.Roles = append(p.Roles, c)
	}
	rows.Close()
	rows, err = db.Query(ctx, `SELECT rf.feature_code, rf.can_view, rf.can_add, rf.can_edit, rf.can_delete, rf.can_approve, rf.can_export, rf.data_scope
		FROM sys_user_role ur JOIN sys_role_feature rf ON rf.role_id = ur.role_id
		JOIN v_feature_on f ON f.code = rf.feature_code
		WHERE ur.user_id = $1`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var code, scope string
		var pm Perm
		if err := rows.Scan(&code, &pm.V, &pm.A, &pm.E, &pm.D, &pm.P, &pm.X, &scope); err != nil {
			return nil, err
		}
		cur, ok := p.Perms[code]
		// Hợp quyền: thao tác OR, phạm vi lấy rộng nhất
		if !ok {
			pm.Scope = scope
			p.Perms[code] = pm
			continue
		}
		cur.V, cur.A, cur.E, cur.D, cur.P, cur.X = cur.V || pm.V, cur.A || pm.A, cur.E || pm.E, cur.D || pm.D, cur.P || pm.P, cur.X || pm.X
		if scopeRank[scope] > scopeRank[cur.Scope] {
			cur.Scope = scope
		}
		p.Perms[code] = cur
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if err := loadSet(ctx, db, p.Modules, `SELECT code FROM v_module_on`); err != nil {
		return nil, err
	}
	if err := loadSet(ctx, db, p.off, `SELECT code FROM sys_feature WHERE is_active EXCEPT SELECT code FROM v_feature_on`); err != nil {
		return nil, err
	}
	cacheMu.Lock()
	cache[userID] = cacheEntry{p: p, at: time.Now()}
	cacheMu.Unlock()
	return clone(p), nil
}

func loadSet(ctx context.Context, db *pgxpool.Pool, set map[string]bool, sql string) error {
	rows, err := db.Query(ctx, sql)
	if err != nil {
		return err
	}
	codes, err := pgx.CollectRows(rows, pgx.RowTo[string])
	for _, c := range codes {
		set[c] = true
	}
	return err
}

func clone(p *Principal) *Principal {
	return &Principal{UserID: p.UserID, Username: p.Username, TokenVersion: p.TokenVersion, MustChangePW: p.MustChangePW,
		EmployeeID: p.EmployeeID, EmpName: p.EmpName, DeptID: p.DeptID, Roles: p.Roles, Perms: p.Perms,
		Modules: p.Modules, off: p.off}
}

// ===== Context =====

type ctxKey struct{}

func With(ctx context.Context, p *Principal) context.Context {
	return context.WithValue(ctx, ctxKey{}, p)
}

func From(ctx context.Context) *Principal {
	p, _ := ctx.Value(ctxKey{}).(*Principal)
	return p
}
