-- +goose Up
CREATE TABLE py_allowance (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  type varchar(30) NOT NULL, amount numeric(15,0) NOT NULL, from_period char(7) NOT NULL, to_period char(7), note text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);
CREATE TABLE py_deduction (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  period char(7) NOT NULL, type varchar(10) NOT NULL CHECK (type IN ('ADVANCE','OTHER')),
  amount numeric(15,0) NOT NULL, note text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);
CREATE TABLE py_payroll (id bigserial PRIMARY KEY, period char(7) UNIQUE NOT NULL,
  status varchar(6) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','LOCKED')),
  calculated_at timestamptz, calculated_by bigint, locked_at timestamptz, locked_by bigint);
CREATE TABLE py_payroll_line (
  id bigserial PRIMARY KEY, payroll_id bigint NOT NULL REFERENCES py_payroll(id) ON DELETE CASCADE,
  employee_id bigint NOT NULL REFERENCES hr_employee(id),
  salary_type varchar(5), base_salary numeric(15,0), std_days numeric(4,1),
  work_days numeric(5,2), ot_hours numeric(6,2),
  salary_by_work numeric(15,0), ot_amount numeric(15,0), allowance numeric(15,0),
  loading_amount numeric(15,0), insurance numeric(15,0), deduction numeric(15,0), net_amount numeric(15,0),
  detail jsonb,
  UNIQUE (payroll_id, employee_id)
);

-- +goose Down
DROP TABLE py_payroll_line, py_payroll, py_deduction, py_allowance;
