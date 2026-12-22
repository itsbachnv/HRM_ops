-- +goose Up
CREATE TABLE hr_department (id bigserial PRIMARY KEY, code varchar(20) UNIQUE NOT NULL, name varchar(200) NOT NULL,
  parent_id bigint REFERENCES hr_department(id), manager_id bigint,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);
CREATE TABLE hr_position (id bigserial PRIMARY KEY, code varchar(20) UNIQUE NOT NULL, name varchar(200) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);
CREATE TABLE hr_employee (
  id bigserial PRIMARY KEY,
  emp_code varchar(20) UNIQUE NOT NULL, full_name varchar(200) NOT NULL,
  gender varchar(1) CHECK (gender IN ('M','F')), dob date, phone varchar(20), email varchar(200), address text,
  id_number varchar(20), id_issue_date date, id_issue_place varchar(200),
  dept_id bigint REFERENCES hr_department(id), position_id bigint REFERENCES hr_position(id),
  manager_id bigint REFERENCES hr_employee(id),
  emp_type varchar(10) NOT NULL DEFAULT 'OFFICIAL' CHECK (emp_type IN ('OFFICIAL','SEASONAL','DAILY','LOADER')),
  salary_type varchar(5) NOT NULL DEFAULT 'MONTH' CHECK (salary_type IN ('MONTH','DAY')),
  base_salary numeric(15,0) NOT NULL DEFAULT 0,
  insurance_salary numeric(15,0) NOT NULL DEFAULT 0,
  bank_account varchar(30), bank_name varchar(200),
  join_date date, leave_date date,
  status varchar(10) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','LEFT')),
  note text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint,
  updated_at timestamptz, updated_by bigint, deleted_at timestamptz, deleted_by bigint
);
CREATE INDEX ON hr_employee (dept_id);
ALTER TABLE hr_department ADD CONSTRAINT hr_department_manager_fk FOREIGN KEY (manager_id) REFERENCES hr_employee(id);
ALTER TABLE sys_user ADD CONSTRAINT sys_user_employee_fk FOREIGN KEY (employee_id) REFERENCES hr_employee(id);
CREATE TABLE hr_contract (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  contract_no varchar(50) NOT NULL, contract_type varchar(20), start_date date NOT NULL, end_date date,
  salary numeric(15,0), file_id bigint REFERENCES sys_file(id), note text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);
CREATE TABLE hr_document (id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES hr_employee(id),
  doc_type varchar(30) NOT NULL, doc_no varchar(50), file_id bigint REFERENCES sys_file(id), expiry_date date, note text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);

-- +goose Down
ALTER TABLE sys_user DROP CONSTRAINT sys_user_employee_fk;
DROP TABLE hr_document, hr_contract;
ALTER TABLE hr_department DROP CONSTRAINT hr_department_manager_fk;
DROP TABLE hr_employee, hr_position, hr_department;
