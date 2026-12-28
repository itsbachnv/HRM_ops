-- +goose Up
-- Người làm thời vụ: không cần tài khoản. Hồ sơ nằm ở hr_employee, công nằm ở att_record (dùng chung bảng công, khóa kỳ);
-- phần riêng là đơn giá, số kg mỗi ngày và phiếu trả lương thời vụ.
CREATE TABLE tv_worker (
  employee_id bigint PRIMARY KEY REFERENCES hr_employee(id),
  day_rate numeric(15,0) NOT NULL DEFAULT 0 CHECK (day_rate >= 0),
  ot_rate numeric(15,0) NOT NULL DEFAULT 0 CHECK (ot_rate >= 0),
  kg_rate numeric(15,2) NOT NULL DEFAULT 0 CHECK (kg_rate >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_here boolean NOT NULL DEFAULT true, -- hồ sơ tạo từ 1108; false = nhân viên có sẵn chuyển sang
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by bigint, updated_at timestamptz
);
COMMENT ON TABLE tv_worker IS 'Người thời vụ: trả lương ở 1605, KHÔNG tính ở bảng lương 1603';

CREATE TABLE tv_payment (
  id bigserial PRIMARY KEY, pay_no varchar(20) UNIQUE NOT NULL,
  employee_id bigint NOT NULL REFERENCES tv_worker(employee_id),
  from_date date NOT NULL, to_date date NOT NULL CHECK (to_date >= from_date),
  work_days numeric(6,2) NOT NULL, ot_hours numeric(7,2) NOT NULL, kg numeric(14,2) NOT NULL,
  gross numeric(15,0) NOT NULL CHECK (gross > 0),
  deduction numeric(15,0) NOT NULL DEFAULT 0 CHECK (deduction >= 0),
  net numeric(15,0) NOT NULL CHECK (net = gross - deduction AND net >= 0),
  note varchar(300),
  paid_by bigint NOT NULL REFERENCES sys_user(id), paid_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by bigint REFERENCES sys_user(id), cancelled_at timestamptz, cancel_note varchar(300)
);
CREATE INDEX ON tv_payment (employee_id, paid_at);

CREATE TABLE tv_day (
  id bigserial PRIMARY KEY, employee_id bigint NOT NULL REFERENCES tv_worker(employee_id), work_date date NOT NULL,
  kg numeric(12,2) NOT NULL DEFAULT 0 CHECK (kg >= 0), note varchar(300),
  -- đơn giá chốt tại ngày làm, đổi giá sau này không làm sai ngày cũ
  day_rate numeric(15,0) NOT NULL, ot_rate numeric(15,0) NOT NULL, kg_rate numeric(15,2) NOT NULL,
  payment_id bigint REFERENCES tv_payment(id),
  updated_by bigint, updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (employee_id, work_date)
);
CREATE INDEX ON tv_day (payment_id);

CREATE VIEW v_tv_day AS
SELECT a.employee_id, a.work_date, a.status, a.work_value, a.ot_hours, COALESCE(d.kg, 0) AS kg, COALESCE(d.note, a.note) AS note,
  COALESCE(d.day_rate, w.day_rate) AS day_rate, COALESCE(d.ot_rate, w.ot_rate) AS ot_rate, COALESCE(d.kg_rate, w.kg_rate) AS kg_rate,
  round(a.work_value * COALESCE(d.day_rate, w.day_rate) + a.ot_hours * COALESCE(d.ot_rate, w.ot_rate)
    + COALESCE(d.kg, 0) * COALESCE(d.kg_rate, w.kg_rate)) AS amount,
  d.payment_id,
  -- đã trả ở bảng lương 1603 trước khi chuyển sang thời vụ
  EXISTS (SELECT 1 FROM py_payroll h JOIN py_payroll_line l ON l.payroll_id = h.id
    WHERE h.status = 'LOCKED' AND h.period = to_char(a.work_date, 'YYYY-MM') AND l.employee_id = a.employee_id) AS in_payroll
FROM att_record a JOIN tv_worker w ON w.employee_id = a.employee_id
LEFT JOIN tv_day d ON d.employee_id = a.employee_id AND d.work_date = a.work_date;

-- Ngày đã trả lương thời vụ thì không đường nào (1101, 1103, import…) sửa được công.
-- +goose StatementBegin
CREATE FUNCTION tv_guard_paid_day() RETURNS trigger AS $$
BEGIN
  IF (TG_OP = 'DELETE' OR (NEW.employee_id, NEW.work_date, NEW.status, NEW.work_value, NEW.ot_hours)
      IS DISTINCT FROM (OLD.employee_id, OLD.work_date, OLD.status, OLD.work_value, OLD.ot_hours))
     AND EXISTS (SELECT 1 FROM tv_day WHERE employee_id = OLD.employee_id AND work_date = OLD.work_date AND payment_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Ngày % đã trả lương thời vụ — hủy phiếu trả ở 1605 trước khi sửa công', to_char(OLD.work_date, 'DD/MM/YYYY');
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
-- +goose StatementEnd
CREATE TRIGGER tv_guard_paid_day BEFORE UPDATE OR DELETE ON att_record FOR EACH ROW EXECUTE FUNCTION tv_guard_paid_day();

INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1108','11','Chấm công thời vụ','/f/1108','CUSTOM',8),
('1605','16','Lương thời vụ','/f/1605','CUSTOM',5);
-- Ai điểm danh được (không phải tự chấm) thì chấm được thời vụ; ai làm bảng lương thì trả được lương thời vụ.
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT role_id, '1108', can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope
FROM sys_role_feature WHERE feature_code = '1101' AND can_edit AND data_scope <> 'SELF';
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT role_id, '1605', can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope
FROM sys_role_feature WHERE feature_code = '1603';
GRANT SELECT ON tv_worker, tv_day, tv_payment, v_tv_day TO hrm_ro;

-- +goose Down
DELETE FROM sys_role_feature WHERE feature_code IN ('1108','1605');
DELETE FROM sys_feature WHERE code IN ('1108','1605');
DROP TRIGGER tv_guard_paid_day ON att_record;
DROP FUNCTION tv_guard_paid_day();
DROP VIEW v_tv_day;
DROP TABLE tv_day, tv_payment, tv_worker;
