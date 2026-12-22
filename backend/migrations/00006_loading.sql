-- +goose Up
CREATE TABLE ld_cargo_type (id bigserial PRIMARY KEY, code varchar(20) UNIQUE NOT NULL, name varchar(200) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint);
CREATE TABLE ld_rate (
  id bigserial PRIMARY KEY, cargo_type_id bigint NOT NULL REFERENCES ld_cargo_type(id),
  direction varchar(3) NOT NULL CHECK (direction IN ('IN','OUT')),
  unit varchar(8) NOT NULL CHECK (unit IN ('TON','PACKAGE','TRIP')),
  unit_price numeric(15,0) NOT NULL, effective_from date NOT NULL, effective_to date,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint,
  CHECK (effective_to IS NULL OR effective_to >= effective_from)
);
CREATE TABLE ld_payment (id bigserial PRIMARY KEY, pay_no varchar(20) UNIQUE NOT NULL,
  employee_id bigint NOT NULL REFERENCES hr_employee(id), total numeric(15,0) NOT NULL,
  paid_at timestamptz NOT NULL DEFAULT now(), paid_by bigint, note text);
CREATE TABLE ld_trip (
  id bigserial PRIMARY KEY, trip_no varchar(20) UNIQUE NOT NULL, trip_date date NOT NULL,
  direction varchar(3) NOT NULL CHECK (direction IN ('IN','OUT')),
  vehicle_plate varchar(20), driver_name varchar(200), cargo_type_id bigint REFERENCES ld_cargo_type(id),
  quantity numeric(12,3) NOT NULL, unit varchar(8) NOT NULL CHECK (unit IN ('TON','PACKAGE','TRIP')),
  rate_id bigint REFERENCES ld_rate(id),
  unit_price numeric(15,0) NOT NULL, price_override_reason varchar(300),
  amount numeric(15,0) NOT NULL,
  split_method varchar(5) NOT NULL DEFAULT 'EQUAL' CHECK (split_method IN ('EQUAL','RATIO')),
  pay_method varchar(7) NOT NULL DEFAULT 'PAYROLL' CHECK (pay_method IN ('CASH','PAYROLL')),
  vt_ticket_id bigint, wms_doc_no varchar(50),
  status varchar(9) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','CONFIRMED','PAID','CANCEL')),
  note text, created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  confirmed_by bigint, confirmed_at timestamptz, deleted_at timestamptz, deleted_by bigint
);
CREATE INDEX ON ld_trip (trip_date);
CREATE TABLE ld_trip_worker (
  id bigserial PRIMARY KEY, trip_id bigint NOT NULL REFERENCES ld_trip(id) ON DELETE CASCADE,
  employee_id bigint NOT NULL REFERENCES hr_employee(id), ratio numeric(5,2) NOT NULL DEFAULT 1,
  amount numeric(15,0) NOT NULL,
  paid_status varchar(6) NOT NULL DEFAULT 'UNPAID' CHECK (paid_status IN ('UNPAID','PAID')),
  payment_id bigint REFERENCES ld_payment(id), payroll_line_id bigint,
  UNIQUE (trip_id, employee_id),
  CHECK (NOT (payment_id IS NOT NULL AND payroll_line_id IS NOT NULL))
);
CREATE INDEX ON ld_trip_worker (employee_id);

-- +goose Down
DROP TABLE ld_trip_worker, ld_trip, ld_payment, ld_rate, ld_cargo_type;
