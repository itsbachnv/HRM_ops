// Package task: 1302 Giao việc, 1303 Việc của tôi.
package task

import (
	"context"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"hrm-ops/internal/platform"
	"hrm-ops/internal/rbac"
)

type Service struct{ DB *pgxpool.Pool }

func (s *Service) Routes(r chi.Router) {
	r.Get("/tasks", platform.H(s.list))
	r.Post("/tasks", platform.H(s.create))
	r.Get("/tasks/{id}", platform.H(s.get))
	r.Put("/tasks/{id}", platform.H(s.update))
	r.Delete("/tasks/{id}", platform.H(s.delete))
	r.Post("/tasks/{id}/status", platform.H(s.status))
	r.Post("/tasks/{id}/comments", platform.H(s.comment))
	r.Post("/tasks/{id}/checks", platform.H(s.addCheck))
	r.Put("/tasks/{id}/checks/{cid}", platform.H(s.updCheck))
	r.Delete("/tasks/{id}/checks/{cid}", platform.H(s.delCheck))
}

var validStatus = map[string]bool{"NEW": true, "DOING": true, "DONE": true, "CANCEL": true}

// visibleSQL: điều kiện việc người dùng được thấy (alias t).
func (s *Service) visibleSQL(ctx context.Context, p *rbac.Principal, args *[]any) string {
	// Phạm vi ALL: không thêm tham số (tham số thừa làm PostgreSQL không suy được kiểu).
	if p.Can("1302", rbac.View) && p.Scope("1302") == "ALL" {
		return "TRUE"
	}
	*args = append(*args, p.UserID, p.EmpID())
	nu, ne := len(*args)-1, len(*args)
	base := "(t.created_by = $" + strconv.Itoa(nu) + " OR EXISTS (SELECT 1 FROM wk_task_assignee x WHERE x.task_id = t.id AND x.employee_id = $" + strconv.Itoa(ne) + "::bigint))"
	if !p.Can("1302", rbac.View) {
		return base
	}
	switch p.Scope("1302") {
	case "DEPT":
		*args = append(*args, p.DeptIDs(ctx, s.DB))
		return "(" + base + " OR EXISTS (SELECT 1 FROM wk_task_assignee x JOIN hr_employee xe ON xe.id = x.employee_id WHERE x.task_id = t.id AND xe.dept_id = ANY($" + strconv.Itoa(len(*args)) + ")))"
	}
	return base
}

func (s *Service) canSee(ctx context.Context, p *rbac.Principal, id int64) error {
	args := []any{id}
	cond := s.visibleSQL(ctx, p, &args)
	var ok bool
	if err := s.DB.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM wk_task t WHERE t.id = $1 AND t.deleted_at IS NULL AND `+cond+`)`, args...).Scan(&ok); err != nil {
		return err
	}
	if !ok {
		return platform.NotFound("Không tìm thấy việc hoặc bạn không có quyền xem")
	}
	return nil
}

func (s *Service) list(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if !p.Can("1302", rbac.View) && !p.Can("1303", rbac.View) {
		return platform.Forbidden("Không có quyền xem công việc")
	}
	q := r.URL.Query()
	args := []any{}
	where := []string{"t.deleted_at IS NULL", s.visibleSQL(ctx, p, &args)}
	switch q.Get("view") {
	case "mine":
		args = append(args, p.EmpID())
		where = append(where, "EXISTS (SELECT 1 FROM wk_task_assignee x WHERE x.task_id = t.id AND x.employee_id = $"+strconv.Itoa(len(args))+")")
	case "created":
		args = append(args, p.UserID)
		where = append(where, "t.created_by = $"+strconv.Itoa(len(args)))
	}
	if st := q.Get("status"); st != "" {
		args = append(args, strings.Split(st, ","))
		where = append(where, "t.status = ANY($"+strconv.Itoa(len(args))+")")
	}
	if e := q.Get("employee_id"); e != "" {
		args = append(args, e)
		where = append(where, "EXISTS (SELECT 1 FROM wk_task_assignee x WHERE x.task_id = t.id AND x.employee_id = $"+strconv.Itoa(len(args))+"::bigint)")
	}
	if kw := strings.TrimSpace(q.Get("q")); kw != "" {
		args = append(args, "%"+kw+"%")
		where = append(where, "(t.title ILIKE $"+strconv.Itoa(len(args))+" OR t.task_no ILIKE $"+strconv.Itoa(len(args))+")")
	}
	if f := q.Get("due_from"); f != "" {
		args = append(args, f)
		where = append(where, "t.due_date >= $"+strconv.Itoa(len(args))+"::date")
	}
	if f := q.Get("due_to"); f != "" {
		args = append(args, f)
		where = append(where, "t.due_date <= $"+strconv.Itoa(len(args))+"::date")
	}
	if q.Get("overdue") == "1" {
		where = append(where, "t.due_date < current_date AND t.status NOT IN ('DONE','CANCEL')")
	}
	args = append(args, p.EmpID())
	meIdx := strconv.Itoa(len(args))
	rows, err := s.DB.Query(ctx, `SELECT t.id, t.task_no, t.title, t.priority, t.status, t.start_date::text, t.due_date::text,
		t.due_date < current_date AND t.status NOT IN ('DONE','CANCEL') AS overdue,
		COALESCE(u.username,''), t.created_by,
		COALESCE((SELECT json_agg(json_build_object('employee_id', a.employee_id, 'name', e.full_name, 'emp_code', e.emp_code, 'status', a.status) ORDER BY e.full_name)
		  FROM wk_task_assignee a JOIN hr_employee e ON e.id = a.employee_id WHERE a.task_id = t.id), '[]')::text,
		(SELECT a.status FROM wk_task_assignee a WHERE a.task_id = t.id AND a.employee_id = $`+meIdx+`::bigint),
		(SELECT count(*) FROM wk_task_comment c WHERE c.task_id = t.id),
		(SELECT count(*) FROM wk_task_check k WHERE k.task_id = t.id), (SELECT count(*) FILTER (WHERE k.done) FROM wk_task_check k WHERE k.task_id = t.id)
		FROM wk_task t LEFT JOIN sys_user u ON u.id = t.created_by
		WHERE `+strings.Join(where, " AND ")+`
		ORDER BY CASE t.status WHEN 'DOING' THEN 1 WHEN 'NEW' THEN 2 WHEN 'DONE' THEN 3 ELSE 4 END, t.priority DESC, t.due_date, t.id DESC
		LIMIT 500`, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var no, title, st, sd, dd, by, assignees string
		var pr int
		var overdue bool
		var createdBy *int64
		var my *string
		var nComments, nCheck, nDone int
		if err := rows.Scan(&id, &no, &title, &pr, &st, &sd, &dd, &overdue, &by, &createdBy, &assignees, &my, &nComments, &nCheck, &nDone); err != nil {
			return err
		}
		out = append(out, map[string]any{"id": id, "task_no": no, "title": title, "priority": pr, "status": st, "start_date": sd,
			"due_date": dd, "overdue": overdue, "created_by_name": by, "is_creator": createdBy != nil && *createdBy == p.UserID,
			"assignees": raw(assignees), "my_status": my, "comment_count": nComments, "check_total": nCheck, "check_done": nDone})
	}
	platform.OK(w, out)
	return nil
}

type raw string

func (r raw) MarshalJSON() ([]byte, error) { return []byte(r), nil }

type taskInput struct {
	Title       string  `json:"title"`
	Description string  `json:"description"`
	Priority    int     `json:"priority"`
	StartDate   string  `json:"start_date"`
	DueDate     string  `json:"due_date"`
	AssigneeIDs []int64 `json:"assignee_ids"`
}

func (s *Service) validate(ctx context.Context, p *rbac.Principal, in *taskInput) (time.Time, time.Time, error) {
	in.Title = strings.TrimSpace(in.Title)
	if in.Title == "" {
		return time.Time{}, time.Time{}, platform.BadRequest("Cần nhập tiêu đề")
	}
	if in.Priority < 1 || in.Priority > 4 {
		in.Priority = 2
	}
	sd, err := platform.ParseDate(in.StartDate)
	if err != nil {
		return sd, sd, err
	}
	dd, err := platform.ParseDate(in.DueDate)
	if err != nil {
		return sd, dd, err
	}
	if dd.Before(sd) {
		return sd, dd, platform.BadRequest("Hạn phải sau hoặc bằng ngày bắt đầu")
	}
	if len(in.AssigneeIDs) == 0 {
		return sd, dd, platform.BadRequest("Cần chọn ít nhất 1 người nhận")
	}
	for _, e := range in.AssigneeIDs {
		if !p.CanAccessEmployee(ctx, s.DB, "1302", e) {
			return sd, dd, platform.Forbidden("Người nhận %d ngoài phạm vi giao việc của bạn", e)
		}
	}
	return sd, dd, nil
}

func (s *Service) create(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1302", rbac.Add); err != nil {
		return err
	}
	var in taskInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	sd, dd, err := s.validate(ctx, p, &in)
	if err != nil {
		return err
	}
	var id int64
	var no string
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		var err error
		if no, err = platform.NextNo(ctx, tx, "CV", time.Now()); err != nil {
			return err
		}
		if err = tx.QueryRow(ctx, `INSERT INTO wk_task (task_no, title, description, priority, start_date, due_date, created_by)
			VALUES ($1,$2,NULLIF($3,''),$4,$5,$6,$7) RETURNING id`, no, in.Title, in.Description, in.Priority, sd, dd, p.UserID).Scan(&id); err != nil {
			return err
		}
		if _, err = tx.Exec(ctx, `INSERT INTO wk_task_assignee (task_id, employee_id) SELECT $1, unnest($2::bigint[]) ON CONFLICT DO NOTHING`, id, in.AssigneeIDs); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `INSERT INTO sys_notification (recipient_user_id,type,severity,title,body,link,source_feature,source_type,source_id)
			SELECT u.id,'TASK_ASSIGNED','INFO',$2::text,'Bạn được giao việc: ' || $2::text,'/f/1303?task=' || $1::bigint,'1302','TASK',$1::bigint
			FROM sys_user u JOIN wk_task_assignee a ON a.employee_id=u.employee_id
			WHERE a.task_id=$1 AND u.id<>$3
			  AND NOT EXISTS (SELECT 1 FROM sys_notification n
			      WHERE n.recipient_user_id=u.id AND n.source_feature='1302' AND n.source_type='TASK'
			        AND n.source_id=$1 AND n.is_read=false)`,
			id, in.Title, p.UserID)
		return err
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1302", "INSERT", "wk_task", id, nil, in, platform.ClientIP(r))
	platform.JSON(w, 201, map[string]any{"id": id, "task_no": no})
	return nil
}

func (s *Service) get(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	if err := s.canSee(ctx, p, id); err != nil {
		return err
	}
	var no, title, desc, st, sd, dd, by string
	var pr int
	var createdBy *int64
	var completed *time.Time
	if err := s.DB.QueryRow(ctx, `SELECT t.task_no, t.title, COALESCE(t.description,''), t.status, t.start_date::text, t.due_date::text, t.priority,
		COALESCE(u.username,''), t.created_by, t.completed_at FROM wk_task t LEFT JOIN sys_user u ON u.id = t.created_by WHERE t.id = $1`, id).
		Scan(&no, &title, &desc, &st, &sd, &dd, &pr, &by, &createdBy, &completed); err != nil {
		return err
	}
	assignees := []map[string]any{}
	rows, err := s.DB.Query(ctx, `SELECT a.employee_id, e.emp_code, e.full_name, a.status, a.done_at FROM wk_task_assignee a
		JOIN hr_employee e ON e.id = a.employee_id WHERE a.task_id = $1 ORDER BY e.full_name`, id)
	if err != nil {
		return err
	}
	for rows.Next() {
		var eid int64
		var code, name, ast string
		var done *time.Time
		if err := rows.Scan(&eid, &code, &name, &ast, &done); err != nil {
			rows.Close()
			return err
		}
		assignees = append(assignees, map[string]any{"employee_id": eid, "emp_code": code, "name": name, "status": ast, "done_at": done})
	}
	rows.Close()
	comments := []map[string]any{}
	rows, err = s.DB.Query(ctx, `SELECT c.id, COALESCE(e.full_name, u.username, ''), c.content, c.file_id, c.created_at FROM wk_task_comment c
		LEFT JOIN sys_user u ON u.id = c.user_id LEFT JOIN hr_employee e ON e.id = u.employee_id WHERE c.task_id = $1 ORDER BY c.id`, id)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var cid int64
		var who, content string
		var fid *int64
		var at time.Time
		if err := rows.Scan(&cid, &who, &content, &fid, &at); err != nil {
			return err
		}
		comments = append(comments, map[string]any{"id": cid, "user": who, "content": content, "file_id": fid, "created_at": at})
	}
	checks, err := s.checks(ctx, id)
	if err != nil {
		return err
	}
	isCreator := createdBy != nil && *createdBy == p.UserID
	platform.OK(w, map[string]any{"checks": checks, "id": id, "task_no": no, "title": title, "description": desc, "status": st, "start_date": sd, "due_date": dd,
		"priority": pr, "created_by_name": by, "is_creator": isCreator, "completed_at": completed, "assignees": assignees, "comments": comments,
		"can_edit":   p.Can("1302", rbac.Edit) && (isCreator || p.Scope("1302") != "SELF"),
		"can_delete": p.Can("1302", rbac.Delete) && (isCreator || p.Scope("1302") == "ALL")})
	return nil
}

func (s *Service) update(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1302", rbac.Edit); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	if err := s.canSee(ctx, p, id); err != nil {
		return err
	}
	var in taskInput
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	sd, dd, err := s.validate(ctx, p, &in)
	if err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `UPDATE wk_task SET title=$2, description=NULLIF($3,''), priority=$4, start_date=$5, due_date=$6,
			updated_at=now(), updated_by=$7 WHERE id=$1`, id, in.Title, in.Description, in.Priority, sd, dd, p.UserID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM wk_task_assignee WHERE task_id = $1 AND NOT (employee_id = ANY($2::bigint[]))`, id, in.AssigneeIDs); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO wk_task_assignee (task_id, employee_id) SELECT $1, unnest($2::bigint[]) ON CONFLICT DO NOTHING`, id, in.AssigneeIDs); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO sys_notification (recipient_user_id,type,severity,title,body,link,source_feature,source_type,source_id)
			SELECT u.id,'TASK_ASSIGNED','INFO',$2::text,'Bạn được giao/cập nhật việc: ' || $2::text,'/f/1303?task=' || $1::bigint,'1302','TASK',$1::bigint
			FROM sys_user u JOIN wk_task_assignee a ON a.employee_id=u.employee_id
			WHERE a.task_id=$1 AND u.id<>$3
			  AND NOT EXISTS (SELECT 1 FROM sys_notification n
			      WHERE n.recipient_user_id=u.id AND n.source_feature='1302' AND n.source_type='TASK'
			        AND n.source_id=$1 AND n.is_read=false)`,
			id, in.Title, p.UserID); err != nil {
			return err
		}
		return recompute(ctx, tx, id)
	})
	if err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1302", "UPDATE", "wk_task", id, nil, in, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) delete(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	if err := p.Require("1302", rbac.Delete); err != nil {
		return err
	}
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	if err := s.canSee(ctx, p, id); err != nil {
		return err
	}
	if _, err := s.DB.Exec(ctx, `UPDATE wk_task SET deleted_at = now(), deleted_by = $2 WHERE id = $1`, id, p.UserID); err != nil {
		return err
	}
	platform.Audit(ctx, s.DB, p.UserID, "1302", "DELETE", "wk_task", id, nil, nil, platform.ClientIP(r))
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

// recompute: trạng thái việc theo người nhận. Tất cả xong → DONE; có người đang làm → DOING.
func recompute(ctx context.Context, tx pgx.Tx, id int64) error {
	_, err := tx.Exec(ctx, `UPDATE wk_task t SET
		status = CASE
		  WHEN t.status = 'CANCEL' THEN 'CANCEL'
		  WHEN NOT EXISTS (SELECT 1 FROM wk_task_assignee a WHERE a.task_id = t.id AND a.status NOT IN ('DONE','CANCEL'))
		       AND EXISTS (SELECT 1 FROM wk_task_assignee a WHERE a.task_id = t.id AND a.status = 'DONE') THEN 'DONE'
		  WHEN EXISTS (SELECT 1 FROM wk_task_assignee a WHERE a.task_id = t.id AND a.status IN ('DOING','DONE')) THEN 'DOING'
		  ELSE 'NEW' END,
		completed_at = CASE WHEN NOT EXISTS (SELECT 1 FROM wk_task_assignee a WHERE a.task_id = t.id AND a.status NOT IN ('DONE','CANCEL'))
		       AND EXISTS (SELECT 1 FROM wk_task_assignee a WHERE a.task_id = t.id AND a.status = 'DONE') THEN COALESCE(t.completed_at, now()) ELSE NULL END
		WHERE t.id = $1`, id)
	return err
}

// status: {status, target: "me"|"task"}. "me" = trạng thái của chính người nhận; "task" = người giao đóng / hủy / mở lại cả việc.
func (s *Service) status(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	var in struct {
		Status string `json:"status"`
		Target string `json:"target"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if !validStatus[in.Status] {
		return platform.BadRequest("Trạng thái không hợp lệ")
	}
	if err := s.canSee(ctx, p, id); err != nil {
		return err
	}
	err = platform.InTx(ctx, s.DB, func(tx pgx.Tx) error {
		if in.Target == "task" {
			if err := p.Require("1302", rbac.Edit); err != nil {
				return err
			}
			if in.Status == "DONE" {
				_, err := tx.Exec(ctx, `UPDATE wk_task SET status='DONE', completed_at=now(), updated_at=now(), updated_by=$2 WHERE id=$1`, id, p.UserID)
				if err == nil {
					_, err = tx.Exec(ctx, `UPDATE wk_task_assignee SET status='DONE', done_at=COALESCE(done_at, now()) WHERE task_id=$1 AND status <> 'CANCEL'`, id)
				}
				return err
			}
			if in.Status == "CANCEL" {
				_, err := tx.Exec(ctx, `UPDATE wk_task SET status='CANCEL', updated_at=now(), updated_by=$2 WHERE id=$1`, id, p.UserID)
				return err
			}
			// mở lại
			if _, err := tx.Exec(ctx, `UPDATE wk_task SET status=$2, completed_at=NULL, updated_at=now(), updated_by=$3 WHERE id=$1`, id, in.Status, p.UserID); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, `UPDATE wk_task_assignee SET status=$2, done_at=NULL WHERE task_id=$1`, id, in.Status)
			return err
		}
		if p.EmployeeID == nil {
			return platform.BadRequest("Tài khoản chưa gắn nhân viên")
		}
		var tst string
		if err := tx.QueryRow(ctx, `SELECT status FROM wk_task WHERE id = $1`, id).Scan(&tst); err != nil {
			return err
		}
		if tst == "CANCEL" {
			return platform.BadRequest("Việc đã hủy")
		}
		ct, err := tx.Exec(ctx, `UPDATE wk_task_assignee SET status = $3::text, done_at = CASE WHEN $3::text = 'DONE' THEN now() ELSE NULL END
			WHERE task_id = $1 AND employee_id = $2`, id, *p.EmployeeID, in.Status)
		if err != nil {
			return err
		}
		if ct.RowsAffected() == 0 {
			return platform.Forbidden("Bạn không phải người nhận việc này")
		}
		return recompute(ctx, tx, id)
	})
	if err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) comment(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	ctx := r.Context()
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	if err := s.canSee(ctx, p, id); err != nil {
		return err
	}
	var in struct {
		Content string `json:"content"`
		FileID  *int64 `json:"file_id"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if strings.TrimSpace(in.Content) == "" {
		return platform.BadRequest("Nội dung trống")
	}
	if err := platform.OwnFile(ctx, s.DB, in.FileID, p.UserID); err != nil {
		return err
	}
	var cid int64
	if err := s.DB.QueryRow(ctx, `INSERT INTO wk_task_comment (task_id, user_id, content, file_id) VALUES ($1,$2,$3,$4) RETURNING id`,
		id, p.UserID, strings.TrimSpace(in.Content), in.FileID).Scan(&cid); err != nil {
		return err
	}
	platform.JSON(w, 201, map[string]any{"id": cid})
	return nil
}

// ===== Checklist (việc con) =====

func (s *Service) checks(ctx context.Context, taskID int64) ([]map[string]any, error) {
	rows, err := s.DB.Query(ctx, `SELECT k.id, k.content, k.done, k.done_at, COALESCE(e.full_name, u.username)
		FROM wk_task_check k LEFT JOIN sys_user u ON u.id = k.done_by LEFT JOIN hr_employee e ON e.id = u.employee_id
		WHERE k.task_id = $1 ORDER BY k.seq, k.id`, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []map[string]any{}
	for rows.Next() {
		var id int64
		var content string
		var done bool
		var at *time.Time
		var by *string
		if err := rows.Scan(&id, &content, &done, &at, &by); err != nil {
			return nil, err
		}
		out = append(out, map[string]any{"id": id, "content": content, "done": done, "done_at": at, "done_by": by})
	}
	return out, rows.Err()
}

// Người được sửa checklist: người giao, người thực hiện, hoặc có quyền sửa 1302 trong phạm vi.
func (s *Service) canWorkOn(ctx context.Context, p *rbac.Principal, id int64) error {
	if err := s.canSee(ctx, p, id); err != nil {
		return err
	}
	var ok bool
	if err := s.DB.QueryRow(ctx, `SELECT t.created_by = $2 OR EXISTS (SELECT 1 FROM wk_task_assignee a WHERE a.task_id = t.id AND a.employee_id = $3::bigint)
		FROM wk_task t WHERE t.id = $1`, id, p.UserID, p.EmpID()).Scan(&ok); err != nil {
		return err
	}
	if !ok && !(p.Can("1302", rbac.Edit) && p.Scope("1302") != "SELF") {
		return platform.Forbidden("Chỉ người giao hoặc người thực hiện được sửa checklist")
	}
	return nil
}

func (s *Service) addCheck(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	if err := s.canWorkOn(r.Context(), p, id); err != nil {
		return err
	}
	var in struct {
		Content string `json:"content"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	in.Content = strings.TrimSpace(in.Content)
	if in.Content == "" || len([]rune(in.Content)) > 300 {
		return platform.BadRequest("Nội dung mục trống hoặc quá 300 ký tự")
	}
	var cid int64
	if err := s.DB.QueryRow(r.Context(), `INSERT INTO wk_task_check (task_id, content, seq, created_by)
		VALUES ($1, $2, COALESCE((SELECT max(seq) FROM wk_task_check WHERE task_id = $1), 0) + 1, $3) RETURNING id`, id, in.Content, p.UserID).Scan(&cid); err != nil {
		return err
	}
	platform.JSON(w, 201, map[string]any{"id": cid})
	return nil
}

func (s *Service) updCheck(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	cid, err := platform.PathInt(r, "cid")
	if err != nil {
		return err
	}
	if err := s.canWorkOn(r.Context(), p, id); err != nil {
		return err
	}
	var in struct {
		Done    *bool   `json:"done"`
		Content *string `json:"content"`
	}
	if err := platform.Decode(r, &in); err != nil {
		return err
	}
	if in.Content != nil {
		if c := strings.TrimSpace(*in.Content); c == "" || len([]rune(c)) > 300 {
			return platform.BadRequest("Nội dung mục trống hoặc quá 300 ký tự")
		}
	}
	tag, err := s.DB.Exec(r.Context(), `UPDATE wk_task_check SET
		content = COALESCE(btrim($3::text), content),
		done = COALESCE($4::boolean, done),
		done_by = CASE WHEN $4::boolean IS TRUE THEN $5 WHEN $4::boolean IS FALSE THEN NULL ELSE done_by END,
		done_at = CASE WHEN $4::boolean IS TRUE THEN now() WHEN $4::boolean IS FALSE THEN NULL ELSE done_at END
		WHERE id = $2 AND task_id = $1`, id, cid, in.Content, in.Done, p.UserID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return platform.NotFound("Không tìm thấy mục")
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}

func (s *Service) delCheck(w http.ResponseWriter, r *http.Request) error {
	p := rbac.From(r.Context())
	id, err := platform.PathInt(r, "id")
	if err != nil {
		return err
	}
	cid, err := platform.PathInt(r, "cid")
	if err != nil {
		return err
	}
	if err := s.canWorkOn(r.Context(), p, id); err != nil {
		return err
	}
	if _, err := s.DB.Exec(r.Context(), `DELETE FROM wk_task_check WHERE id = $2 AND task_id = $1`, id, cid); err != nil {
		return err
	}
	platform.OK(w, map[string]any{"ok": true})
	return nil
}
