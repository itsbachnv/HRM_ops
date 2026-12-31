-- +goose Up
-- 1002: nhóm quyền (vai trò) gán được cho cả phòng ban; từng người có quyền riêng đè lên quyền của nhóm.
CREATE TABLE sys_dept_role (
  dept_id bigint NOT NULL REFERENCES hr_department(id) ON DELETE CASCADE,
  role_id bigint NOT NULL REFERENCES sys_role(id) ON DELETE CASCADE,
  PRIMARY KEY (dept_id, role_id)
);
-- NULL = theo nhóm, true = cấp thêm, false = chặn
CREATE TABLE sys_user_feature (
  user_id bigint NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
  feature_code varchar(4) NOT NULL REFERENCES sys_feature(code) ON DELETE CASCADE,
  can_view boolean, can_add boolean, can_edit boolean, can_delete boolean, can_approve boolean, can_export boolean,
  data_scope varchar(4) CHECK (data_scope IN ('SELF','DEPT','ALL')),
  PRIMARY KEY (user_id, feature_code)
);

-- Người dùng thuộc nhóm nào: gán thẳng, hoặc do phòng ban (gồm phòng ban con)
-- +goose StatementBegin
CREATE VIEW v_user_role AS
WITH RECURSIVE d(role_id, dept_id) AS (
  SELECT dr.role_id, dr.dept_id FROM sys_dept_role dr JOIN hr_department h ON h.id = dr.dept_id AND h.deleted_at IS NULL
  UNION
  SELECT d.role_id, c.id FROM d JOIN hr_department c ON c.parent_id = d.dept_id AND c.deleted_at IS NULL
)
SELECT user_id, role_id FROM sys_user_role
UNION
SELECT u.id, d.role_id FROM sys_user u JOIN hr_employee e ON e.id = u.employee_id AND e.deleted_at IS NULL JOIN d ON d.dept_id = e.dept_id;
-- +goose StatementEnd

-- Quyền theo nhóm: thao tác lấy hợp, phạm vi lấy rộng nhất
CREATE VIEW v_user_role_perm AS
SELECT ur.user_id, rf.feature_code, bool_or(rf.can_view) AS can_view, bool_or(rf.can_add) AS can_add, bool_or(rf.can_edit) AS can_edit,
  bool_or(rf.can_delete) AS can_delete, bool_or(rf.can_approve) AS can_approve, bool_or(rf.can_export) AS can_export,
  (ARRAY['SELF','DEPT','ALL'])[max(array_position(ARRAY['SELF','DEPT','ALL'], rf.data_scope::text))] AS data_scope
FROM v_user_role ur JOIN sys_role_feature rf ON rf.role_id = ur.role_id GROUP BY 1, 2;

-- Quyền có hiệu lực. Không xem được thì không có thao tác nào. Người thuộc ADMIN không bị quyền riêng ảnh hưởng.
-- +goose StatementBegin
CREATE VIEW v_user_perm AS
SELECT user_id, feature_code, can_view, can_view AND a AS can_add, can_view AND e AS can_edit, can_view AND d AS can_delete, can_view AND p AS can_approve, can_view AND x AS can_export, data_scope
FROM (
  SELECT COALESCE(b.user_id, o.user_id) AS user_id, COALESCE(b.feature_code, o.feature_code) AS feature_code,
    COALESCE(o.can_view, b.can_view, false) AS can_view, COALESCE(o.can_add, b.can_add, false) AS a, COALESCE(o.can_edit, b.can_edit, false) AS e,
    COALESCE(o.can_delete, b.can_delete, false) AS d, COALESCE(o.can_approve, b.can_approve, false) AS p, COALESCE(o.can_export, b.can_export, false) AS x,
    COALESCE(o.data_scope, b.data_scope, 'SELF') AS data_scope
  FROM v_user_role_perm b FULL JOIN (
    SELECT * FROM sys_user_feature f WHERE NOT EXISTS (SELECT 1 FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id WHERE ur.user_id = f.user_id AND r.code = 'ADMIN')
  ) o ON o.user_id = b.user_id AND o.feature_code = b.feature_code
) t;
-- +goose StatementEnd

-- Đội chat tự lấy người theo vai trò: tính cả người có vai trò nhờ phòng ban
-- +goose StatementBegin
CREATE OR REPLACE VIEW v_chat_team_member AS
WITH RECURSIVE d(team_id, dept_id) AS (
  SELECT id, auto_dept_id FROM chat_team WHERE auto_dept_id IS NOT NULL
  UNION
  SELECT d.team_id, c.id FROM d JOIN hr_department c ON c.parent_id = d.dept_id AND c.deleted_at IS NULL
)
SELECT t.id AS team_id, u.id AS user_id, COALESCE(m.is_lead, false) AS is_lead, a.auto
FROM chat_team t JOIN sys_user u ON u.is_active
LEFT JOIN chat_team_member m ON m.team_id = t.id AND m.user_id = u.id
CROSS JOIN LATERAL (SELECT t.everyone
  OR EXISTS (SELECT 1 FROM v_user_role r WHERE r.user_id = u.id AND r.role_id = t.auto_role_id)
  OR EXISTS (SELECT 1 FROM hr_employee e JOIN d ON d.dept_id = e.dept_id AND d.team_id = t.id WHERE e.id = u.employee_id AND e.deleted_at IS NULL) AS auto) a
WHERE t.archived_at IS NULL AND (a.auto OR m.user_id IS NOT NULL);
-- +goose StatementEnd

-- +goose Down
-- +goose StatementBegin
CREATE OR REPLACE VIEW v_chat_team_member AS
WITH RECURSIVE d(team_id, dept_id) AS (
  SELECT id, auto_dept_id FROM chat_team WHERE auto_dept_id IS NOT NULL
  UNION
  SELECT d.team_id, c.id FROM d JOIN hr_department c ON c.parent_id = d.dept_id AND c.deleted_at IS NULL
)
SELECT t.id AS team_id, u.id AS user_id, COALESCE(m.is_lead, false) AS is_lead, a.auto
FROM chat_team t JOIN sys_user u ON u.is_active
LEFT JOIN chat_team_member m ON m.team_id = t.id AND m.user_id = u.id
CROSS JOIN LATERAL (SELECT t.everyone
  OR EXISTS (SELECT 1 FROM sys_user_role r WHERE r.user_id = u.id AND r.role_id = t.auto_role_id)
  OR EXISTS (SELECT 1 FROM hr_employee e JOIN d ON d.dept_id = e.dept_id AND d.team_id = t.id WHERE e.id = u.employee_id AND e.deleted_at IS NULL) AS auto) a
WHERE t.archived_at IS NULL AND (a.auto OR m.user_id IS NOT NULL);
-- +goose StatementEnd
DROP VIEW v_user_perm, v_user_role_perm, v_user_role;
DROP TABLE sys_user_feature, sys_dept_role;
