-- +goose Up
-- User DB chỉ đọc cho Meta CRUD. Mật khẩu mặc định 'hrm_ro' — đổi ở môi trường thật:
--   ALTER ROLE hrm_ro PASSWORD '...';
-- +goose StatementBegin
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'hrm_ro') THEN
    CREATE ROLE hrm_ro LOGIN PASSWORD 'hrm_ro';
  END IF;
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO hrm_ro', current_database());
END $$;
-- +goose StatementEnd
GRANT USAGE ON SCHEMA public TO hrm_ro;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO hrm_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT ON TABLES TO hrm_ro;
-- Không cho đọc mật khẩu
REVOKE SELECT ON sys_user FROM hrm_ro;
GRANT SELECT (id, username, employee_id, is_active, must_change_pw, last_login_at, created_at, updated_at, updated_by) ON sys_user TO hrm_ro;

-- +goose Down
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM hrm_ro;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE SELECT ON TABLES FROM hrm_ro;
REVOKE USAGE ON SCHEMA public FROM hrm_ro;
