-- +goose Up
CREATE TABLE sys_feature (
  code varchar(4) PRIMARY KEY CHECK (code ~ '^\d{4}$'),
  module_code varchar(2) NOT NULL,
  name varchar(200) NOT NULL,
  route varchar(200),
  screen_type varchar(10) NOT NULL DEFAULT 'CUSTOM' CHECK (screen_type IN ('CUSTOM','META','LINK','PERM')),
  sort int NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true
);
CREATE TABLE sys_module (code varchar(2) PRIMARY KEY, name varchar(200) NOT NULL, sort int NOT NULL DEFAULT 0);
CREATE TABLE sys_role (id bigserial PRIMARY KEY, code varchar(30) UNIQUE NOT NULL, name varchar(200) NOT NULL,
  note text);
CREATE TABLE sys_role_feature (
  role_id bigint REFERENCES sys_role(id) ON DELETE CASCADE,
  feature_code varchar(4) REFERENCES sys_feature(code),
  can_view boolean NOT NULL DEFAULT false, can_add boolean NOT NULL DEFAULT false,
  can_edit boolean NOT NULL DEFAULT false, can_delete boolean NOT NULL DEFAULT false,
  can_approve boolean NOT NULL DEFAULT false, can_export boolean NOT NULL DEFAULT false,
  data_scope varchar(4) NOT NULL DEFAULT 'SELF' CHECK (data_scope IN ('SELF','DEPT','ALL')),
  PRIMARY KEY (role_id, feature_code)
);
CREATE TABLE sys_user (
  id bigserial PRIMARY KEY, username varchar(50) UNIQUE NOT NULL, password_hash text NOT NULL,
  employee_id bigint, is_active boolean NOT NULL DEFAULT true, must_change_pw boolean NOT NULL DEFAULT false,
  token_version int NOT NULL DEFAULT 0, last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz, updated_by bigint
);
CREATE TABLE sys_user_role (user_id bigint REFERENCES sys_user(id) ON DELETE CASCADE,
  role_id bigint REFERENCES sys_role(id) ON DELETE CASCADE, PRIMARY KEY (user_id, role_id));
CREATE TABLE sys_file (id bigserial PRIMARY KEY, path text NOT NULL, name varchar(300), mime varchar(100), size_bytes bigint,
  sha256 char(64), uploaded_by bigint, created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sys_param (code varchar(50) PRIMARY KEY, group_code varchar(20) NOT NULL DEFAULT 'SYSTEM',
  name varchar(200), value text, note text, updated_at timestamptz, updated_by bigint);
CREATE TABLE sys_audit_log (id bigserial PRIMARY KEY, user_id bigint, feature_code varchar(4),
  action varchar(20), entity varchar(63), entity_id text, old_data jsonb, new_data jsonb,
  ip text, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON sys_audit_log (created_at DESC);
CREATE TABLE sys_seq (prefix varchar(20) PRIMARY KEY, last_no int NOT NULL DEFAULT 0);

-- +goose Down
DROP TABLE sys_seq, sys_audit_log, sys_param, sys_file, sys_user_role, sys_user, sys_role_feature, sys_role, sys_module, sys_feature;
