-- +goose Up
CREATE TABLE sys_notification (
  id bigserial PRIMARY KEY,
  recipient_user_id bigint NOT NULL REFERENCES sys_user(id) ON DELETE CASCADE,
  type varchar(30) NOT NULL,
  severity varchar(10) NOT NULL DEFAULT 'INFO' CHECK (severity IN ('INFO','SUCCESS','WARNING','DANGER')),
  title varchar(200) NOT NULL,
  body varchar(1000),
  link varchar(300),
  source_feature varchar(4),
  source_type varchar(40),
  source_id bigint,
  is_read boolean NOT NULL DEFAULT false,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz
);

CREATE INDEX sys_notification_unread_idx ON sys_notification (recipient_user_id, is_read, created_at DESC);

GRANT SELECT, UPDATE ON sys_notification TO hrm_ro;

INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1009','10','Trung tâm thông báo','/f/1009','CUSTOM',9);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, data_scope)
SELECT id, '1009', true, 'SELF' FROM sys_role;

-- +goose Down
DELETE FROM sys_role_feature WHERE feature_code = '1009';
DELETE FROM sys_feature WHERE code = '1009';
DROP TABLE sys_notification;
