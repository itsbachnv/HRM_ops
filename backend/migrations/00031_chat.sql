-- +goose Up
-- Phân hệ 21 · Tin nhắn: chat trong đội, nhắn cho đội khác (hộp thư chung), nhắn riêng 1-1.
INSERT INTO sys_module_group (code, name, sort) VALUES ('CHAT','Trao đổi',5);
INSERT INTO sys_module (code, name, sort, group_code) VALUES ('21','Tin nhắn',5,'CHAT');
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('2101','21','Tin nhắn','/f/2101','CUSTOM',1),
('2102','21','Đội trong tin nhắn','/f/2102','CUSTOM',2);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, data_scope) SELECT id, '2101', true, true, 'SELF' FROM sys_role;
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, data_scope)
SELECT id, '2102', true, true, true, true, 'ALL' FROM sys_role WHERE code = 'ADMIN';

CREATE TABLE chat_team (
  id bigserial PRIMARY KEY, name varchar(60) NOT NULL, icon varchar(10) NOT NULL DEFAULT 'users', sort int NOT NULL DEFAULT 100,
  everyone boolean NOT NULL DEFAULT false,           -- mọi tài khoản đang hoạt động
  auto_role_id bigint REFERENCES sys_role(id) ON DELETE SET NULL,      -- ai có vai trò này là thành viên
  auto_dept_id bigint REFERENCES hr_department(id) ON DELETE SET NULL, -- ai thuộc phòng này (và phòng con) là thành viên
  accept_ask boolean NOT NULL DEFAULT true,          -- người ngoài đội nhắn vào hộp thư chung được
  lead_only boolean NOT NULL DEFAULT false,          -- kênh thông báo: chỉ trưởng đội / quản trị đội gửi
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  archived_at timestamptz
);
CREATE UNIQUE INDEX chat_team_name_uq ON chat_team (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE chat_team_member ( -- thêm tay, hoặc đánh dấu trưởng đội
  team_id bigint NOT NULL REFERENCES chat_team(id), user_id bigint NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
  is_lead boolean NOT NULL DEFAULT false, added_by bigint, added_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (team_id, user_id)
);

CREATE SEQUENCE chat_rev_seq;
CREATE TABLE chat_room (
  id bigserial PRIMARY KEY,
  kind varchar(4) NOT NULL CHECK (kind IN ('TEAM','ASK','DM')), -- nội bộ đội / một người hỏi một đội / riêng hai người
  team_id bigint REFERENCES chat_team(id), asker_id bigint REFERENCES sys_user(id),
  dm_a bigint REFERENCES sys_user(id), dm_b bigint REFERENCES sys_user(id),
  status varchar(5) CHECK (status IN ('NEW','DOING','DONE')), assignee_id bigint REFERENCES sys_user(id),
  last_msg_id bigint, last_at timestamptz, pinned_id bigint, rev bigint NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (CASE kind WHEN 'TEAM' THEN team_id IS NOT NULL AND asker_id IS NULL
                   WHEN 'ASK' THEN team_id IS NOT NULL AND asker_id IS NOT NULL AND status IS NOT NULL
                   ELSE dm_a < dm_b AND team_id IS NULL END)
);
CREATE UNIQUE INDEX chat_room_team_uq ON chat_room (team_id) WHERE kind = 'TEAM';
CREATE UNIQUE INDEX chat_room_ask_uq ON chat_room (team_id, asker_id) WHERE kind = 'ASK';
CREATE UNIQUE INDEX chat_room_dm_uq ON chat_room (dm_a, dm_b) WHERE kind = 'DM';
CREATE INDEX ON chat_room (asker_id) WHERE kind = 'ASK';
CREATE INDEX ON chat_room (dm_b) WHERE kind = 'DM';

CREATE TABLE chat_message (
  id bigserial PRIMARY KEY, room_id bigint NOT NULL REFERENCES chat_room(id),
  sender_id bigint REFERENCES sys_user(id), -- NULL = dòng hệ thống
  body text NOT NULL DEFAULT '', reply_to bigint REFERENCES chat_message(id),
  client_key varchar(40), created_at timestamptz NOT NULL DEFAULT now(), recalled_at timestamptz,
  rev bigint NOT NULL -- tăng khi thêm / thu hồi / thả phản hồi; máy khách lấy phần còn thiếu theo số này
);
CREATE INDEX ON chat_message (room_id, id);
CREATE INDEX ON chat_message (room_id, rev);
CREATE UNIQUE INDEX chat_message_client_uq ON chat_message (sender_id, client_key) WHERE client_key IS NOT NULL;
CREATE TABLE chat_message_file (message_id bigint NOT NULL REFERENCES chat_message(id) ON DELETE CASCADE,
  file_id bigint NOT NULL REFERENCES sys_file(id), sort int NOT NULL DEFAULT 0, PRIMARY KEY (message_id, file_id));
CREATE INDEX ON chat_message_file (file_id);
CREATE TABLE chat_reaction (message_id bigint NOT NULL REFERENCES chat_message(id) ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
  kind varchar(6) NOT NULL CHECK (kind IN ('OK','DOING','THANKS')), PRIMARY KEY (message_id, user_id));
CREATE TABLE chat_read (room_id bigint NOT NULL REFERENCES chat_room(id) ON DELETE CASCADE,
  user_id bigint NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
  last_read_id bigint NOT NULL DEFAULT 0, muted boolean NOT NULL DEFAULT false, PRIMARY KEY (room_id, user_id));

-- Tìm không dấu; có pg_trgm thì thêm chỉ mục cho nhanh
-- +goose StatementBegin
DO $$ BEGIN
  CREATE EXTENSION IF NOT EXISTS pg_trgm;
  CREATE INDEX chat_message_search_idx ON chat_message USING gin (f_unaccent(body) gin_trgm_ops);
EXCEPTION WHEN OTHERS THEN RAISE NOTICE 'Bỏ qua chỉ mục tìm kiếm chat: %', SQLERRM;
END $$;
-- +goose StatementEnd

CREATE VIEW v_chat_team_member AS
WITH RECURSIVE d(team_id, dept_id) AS (
  SELECT id, auto_dept_id FROM chat_team WHERE auto_dept_id IS NOT NULL
  UNION SELECT d.team_id, c.id FROM d JOIN hr_department c ON c.parent_id = d.dept_id AND c.deleted_at IS NULL
)
SELECT t.id AS team_id, u.id AS user_id, COALESCE(m.is_lead, false) AS is_lead, a.auto
FROM chat_team t JOIN sys_user u ON u.is_active
LEFT JOIN chat_team_member m ON m.team_id = t.id AND m.user_id = u.id
CROSS JOIN LATERAL (SELECT t.everyone
  OR EXISTS (SELECT 1 FROM sys_user_role r WHERE r.user_id = u.id AND r.role_id = t.auto_role_id)
  OR EXISTS (SELECT 1 FROM hr_employee e JOIN d ON d.dept_id = e.dept_id AND d.team_id = t.id
             WHERE e.id = u.employee_id AND e.deleted_at IS NULL) AS auto) a
WHERE t.archived_at IS NULL AND (a.auto OR m.user_id IS NOT NULL);

-- Ai được đọc phòng nào: nguồn duy nhất cho mọi kiểm tra quyền chat
CREATE VIEW v_chat_room_user AS
SELECT r.id AS room_id, m.user_id FROM chat_room r JOIN v_chat_team_member m ON m.team_id = r.team_id
UNION SELECT id, asker_id FROM chat_room WHERE kind = 'ASK'
UNION SELECT id, dm_a FROM chat_room WHERE kind = 'DM'
UNION SELECT id, dm_b FROM chat_room WHERE kind = 'DM';

INSERT INTO chat_team (name, icon, sort, everyone, accept_ask, lead_only) VALUES ('Toàn công ty','users',10,true,false,true);
INSERT INTO chat_team (name, icon, sort) VALUES ('Đội xe','truck',20);
INSERT INTO chat_team (name, icon, sort, auto_role_id)
SELECT v.name, v.icon, v.sort, r.id FROM (VALUES ('Kế toán','money',30,'ACCOUNTANT'),('Nhân sự','people',40,'HR'),
  ('Kho','box',50,'DISPATCH'),('Admin','admin',60,'ADMIN')) v(name, icon, sort, role) LEFT JOIN sys_role r ON r.code = v.role;
INSERT INTO chat_room (kind, team_id) SELECT 'TEAM', id FROM chat_team;

-- Tin nhắn là riêng tư: user chỉ đọc của Meta CRUD (màn 1004 viết SQL tùy ý) không được đọc.
REVOKE ALL ON chat_team, chat_team_member, chat_room, chat_message, chat_message_file, chat_reaction, chat_read,
  v_chat_team_member, v_chat_room_user FROM hrm_ro;

-- +goose Down
DROP VIEW v_chat_room_user, v_chat_team_member;
DROP TABLE chat_read, chat_reaction, chat_message_file, chat_message, chat_room, chat_team_member, chat_team;
DROP SEQUENCE chat_rev_seq;
DELETE FROM sys_role_feature WHERE feature_code IN ('2101','2102');
DELETE FROM sys_feature WHERE code IN ('2101','2102');
DELETE FROM sys_module WHERE code = '21';
DELETE FROM sys_module_group WHERE code = 'CHAT';
