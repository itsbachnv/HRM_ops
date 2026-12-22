-- +goose Up
CREATE TABLE att_period (period char(7) PRIMARY KEY CHECK (period ~ '^\d{4}-\d{2}$'),
  status varchar(6) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','LOCKED')),
  locked_by bigint, locked_at timestamptz);
CREATE TABLE att_record (
  id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id), work_date date NOT NULL,
  status varchar(8) NOT NULL CHECK (status IN ('PRESENT','HALF','ABSENT','LEAVE')),
  check_in timestamptz, check_out timestamptz,
  work_value numeric(4,2) NOT NULL DEFAULT 0, ot_hours numeric(5,2) NOT NULL DEFAULT 0,
  source varchar(8) NOT NULL CHECK (source IN ('SELF','MANAGER','ADJUST','IMPORT')),
  adjust_id bigint, note varchar(300),
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  UNIQUE (employee_id, work_date)
);
CREATE INDEX ON att_record (work_date);
CREATE TABLE att_adjust_request (
  id bigserial PRIMARY KEY, req_no varchar(20) UNIQUE NOT NULL,
  employee_id bigint NOT NULL REFERENCES hr_employee(id), work_date date NOT NULL,
  status_req varchar(8) NOT NULL CHECK (status_req IN ('PRESENT','HALF','ABSENT','LEAVE')),
  check_in time, check_out time, work_value numeric(4,2) NOT NULL, ot_hours numeric(5,2) NOT NULL DEFAULT 0,
  reason text NOT NULL CHECK (length(trim(reason)) > 0), file_id bigint REFERENCES sys_file(id),
  status varchar(8) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','REJECTED')),
  approver_id bigint, decided_at timestamptz, reject_reason text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint NOT NULL,
  CHECK (approver_id IS NULL OR approver_id <> created_by)
);
CREATE UNIQUE INDEX att_adjust_pending_uq ON att_adjust_request (employee_id, work_date) WHERE status = 'PENDING';

-- +goose Down
DROP TABLE att_adjust_request, att_record, att_period;
