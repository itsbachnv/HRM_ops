-- +goose Up
-- 1010: sổ Excel dự phòng. Tải về để ghi khi web ngừng, nạp lại khi web chạy.
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES ('1010','10','Sổ Excel dự phòng','/f/1010','CUSTOM',10);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, data_scope) SELECT id, '1010', true, true, 'ALL' FROM sys_role WHERE code = 'ADMIN';

CREATE TABLE sys_book_job (
  id bigserial PRIMARY KEY,
  user_id bigint NOT NULL REFERENCES sys_user(id),
  file_name varchar(300) NOT NULL,
  book varchar(60) NOT NULL,
  desk varchar(100) NOT NULL DEFAULT '',
  status varchar(10) NOT NULL DEFAULT 'CHECKED' CHECK (status IN ('CHECKED','RUNNING','DONE')),
  total int NOT NULL DEFAULT 0,
  done int NOT NULL DEFAULT 0,
  rows jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Dòng nào của sổ nào đã nạp: nạp lại không ghi hai lần
CREATE TABLE sys_book_row (
  book varchar(60) NOT NULL,
  desk varchar(100) NOT NULL,
  sheet varchar(10) NOT NULL,
  row_no int NOT NULL,
  hash varchar(40) NOT NULL,
  ref varchar(100) NOT NULL,
  job_id bigint REFERENCES sys_book_job(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (book, desk, sheet, row_no)
);

-- +goose Down
DROP TABLE sys_book_row, sys_book_job;
DELETE FROM sys_role_feature WHERE feature_code = '1010';
DELETE FROM sys_user_feature WHERE feature_code = '1010';
DELETE FROM sys_feature WHERE code = '1010';
