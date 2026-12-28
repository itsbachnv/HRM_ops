-- +goose Up
-- Phân hệ 20: xuất bán hạt nhựa và công nợ khách mua. Khách hàng dùng chung crm_customer.
INSERT INTO sys_module (code, name, sort, group_code) VALUES ('20','Xuất bán hàng',75,'KHO');
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('2001','20','Phiếu xuất bán','/f/2001','CUSTOM',1),
('2002','20','Công nợ khách hàng','/f/2002','CUSTOM',2);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, g.code, g.p LIKE '%V%', g.p LIKE '%A%', g.p LIKE '%E%', g.p LIKE '%D%', g.p LIKE '%P%', g.p LIKE '%X%', 'ALL'
FROM (VALUES ('ADMIN','2001','VAEDPX'), ('ADMIN','2002','VAEDPX'), ('ACCOUNTANT','2001','VAEDPX'), ('ACCOUNTANT','2002','VAEDPX'),
  ('SALES','2001','VAEX'), ('SALES','2002','VX'), ('DISPATCH','2001','VAE')) AS g(role, code, p)
JOIN sys_role r ON r.code = g.role;

CREATE TABLE sl_account (
  customer_id bigint PRIMARY KEY REFERENCES crm_customer(id),
  opening_debt numeric(17,0) NOT NULL DEFAULT 0,  -- nợ có từ trước khi dùng phần mềm; âm = khách trả trước
  term_days int CHECK (term_days BETWEEN 0 AND 365), -- hạn thanh toán; trống = không theo dõi quá hạn
  updated_by bigint, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sl_order (
  id bigserial PRIMARY KEY, order_no varchar(20) UNIQUE NOT NULL, client_key varchar(60) UNIQUE,
  out_date date NOT NULL, customer_id bigint NOT NULL REFERENCES crm_customer(id),
  ship_to varchar(300), vehicle_plate varchar(20), driver_name varchar(200),
  bags int NOT NULL DEFAULT 0, kg numeric(14,3) NOT NULL DEFAULT 0,
  amount numeric(17,0) NOT NULL DEFAULT 0, vat_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (vat_percent BETWEEN 0 AND 100),
  vat_amount numeric(17,0) NOT NULL DEFAULT 0, total numeric(17,0) NOT NULL DEFAULT 0,
  note varchar(500),
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now(), updated_by bigint, updated_at timestamptz,
  cancelled_by bigint, cancelled_at timestamptz, cancel_note varchar(300)
);
CREATE INDEX ON sl_order (customer_id, out_date);
CREATE INDEX ON sl_order (out_date);
CREATE TABLE sl_order_line (
  id bigserial PRIMARY KEY, order_id bigint NOT NULL REFERENCES sl_order(id) ON DELETE CASCADE, seq int NOT NULL,
  product varchar(200) NOT NULL CHECK (length(btrim(product)) > 0),
  bags int NOT NULL CHECK (bags >= 0), bag_kg numeric(10,3) NOT NULL CHECK (bag_kg >= 0), extra_kg numeric(10,3) NOT NULL DEFAULT 0 CHECK (extra_kg >= 0),
  unit_price numeric(15,2) NOT NULL CHECK (unit_price >= 0),
  kg numeric(14,3) GENERATED ALWAYS AS (bags * bag_kg + extra_kg) STORED,
  amount numeric(17,0) GENERATED ALWAYS AS (round((bags * bag_kg + extra_kg) * unit_price)) STORED,
  CHECK (bags * bag_kg + extra_kg > 0)
);
CREATE INDEX ON sl_order_line (order_id);
CREATE TABLE sl_receipt (
  id bigserial PRIMARY KEY, receipt_no varchar(20) UNIQUE NOT NULL, client_key varchar(60) UNIQUE,
  received_on date NOT NULL, customer_id bigint NOT NULL REFERENCES crm_customer(id), order_id bigint REFERENCES sl_order(id),
  amount numeric(17,0) NOT NULL CHECK (amount > 0), method varchar(5) NOT NULL CHECK (method IN ('CASH','BANK')), note varchar(300),
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now(),
  cancelled_by bigint, cancelled_at timestamptz, cancel_note varchar(300)
);
CREATE INDEX ON sl_receipt (customer_id, received_on);

-- Mọi phát sinh công nợ: bán làm tăng, thu làm giảm. Phiếu hủy không tính.
CREATE VIEW v_sl_entry AS
SELECT customer_id, out_date AS d, 'ORDER'::text AS kind, id, order_no AS no, total AS debit, 0::numeric AS credit FROM sl_order WHERE cancelled_at IS NULL
UNION ALL
SELECT customer_id, received_on, 'RECEIPT', id, receipt_no, 0, amount FROM sl_receipt WHERE cancelled_at IS NULL;
GRANT SELECT ON sl_account, sl_order, sl_order_line, sl_receipt, v_sl_entry TO hrm_ro;

-- +goose Down
DROP VIEW v_sl_entry;
DROP TABLE sl_receipt, sl_order_line, sl_order, sl_account;
DELETE FROM sys_role_feature WHERE feature_code IN ('2001','2002');
DELETE FROM sys_feature WHERE code IN ('2001','2002');
DELETE FROM sys_module WHERE code = '20';
