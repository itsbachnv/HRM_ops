-- +goose Up
CREATE TABLE wk_shift (id bigserial PRIMARY KEY, code varchar(10) UNIQUE NOT NULL, name varchar(100) NOT NULL,
  start_time time NOT NULL, end_time time NOT NULL, break_minutes int NOT NULL DEFAULT 60,
  work_value numeric(4,2) NOT NULL DEFAULT 1, is_night boolean NOT NULL DEFAULT false, color varchar(20),
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);
CREATE TABLE wk_schedule (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  work_date date NOT NULL, shift_id bigint REFERENCES wk_shift(id),
  note varchar(200), updated_at timestamptz, updated_by bigint, UNIQUE (employee_id, work_date));
CREATE TABLE wk_task (
  id bigserial PRIMARY KEY, task_no varchar(20) UNIQUE NOT NULL,
  title varchar(300) NOT NULL, description text,
  priority smallint NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 4),
  status varchar(10) NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','DOING','DONE','CANCEL')),
  start_date date NOT NULL, due_date date NOT NULL, completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint,
  CHECK (due_date >= start_date)
);
CREATE TABLE wk_task_assignee (task_id bigint REFERENCES wk_task(id) ON DELETE CASCADE,
  employee_id bigint REFERENCES hr_employee(id),
  status varchar(10) NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','DOING','DONE','CANCEL')),
  done_at timestamptz, PRIMARY KEY (task_id, employee_id));
CREATE TABLE wk_task_comment (id bigserial PRIMARY KEY, task_id bigint REFERENCES wk_task(id) ON DELETE CASCADE,
  user_id bigint, content text NOT NULL, file_id bigint REFERENCES sys_file(id), created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON wk_task_assignee (employee_id);
CREATE INDEX ON wk_task (start_date, due_date);

-- +goose Down
DROP TABLE wk_task_comment, wk_task_assignee, wk_task, wk_schedule, wk_shift;
