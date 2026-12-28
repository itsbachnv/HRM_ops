-- +goose Up
INSERT INTO sys_module_group (code, name, sort) VALUES
('CRM','Quan hệ khách hàng (CRM)',30),
('ERP','Mua hàng (ERP)',40);
INSERT INTO sys_module (code, name, sort, group_code) VALUES
('18','CRM',90,'CRM'),
('19','Mua hàng',100,'ERP');

INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1801','18','Khách hàng','/f/1801','CUSTOM',1),
('1802','18','Cơ hội & chăm sóc','/f/1802','CUSTOM',2),
('1901','19','Đề nghị mua hàng','/f/1901','CUSTOM',1);

INSERT INTO sys_role (code, name) VALUES ('SALES','Kinh doanh')
ON CONFLICT (code) DO NOTHING;

INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, f.code, true, true, true, true, true, true, 'ALL'
FROM sys_role r CROSS JOIN sys_feature f
WHERE f.code IN ('1801','1802','1901')
ON CONFLICT (role_id, feature_code) DO UPDATE SET
  can_view=true, can_add=true, can_edit=true, can_delete=true, can_approve=true, can_export=true, data_scope='ALL';

INSERT INTO sys_role_feature (role_id, feature_code, can_view, data_scope)
SELECT id, '1009', true, 'SELF' FROM sys_role
ON CONFLICT (role_id, feature_code) DO UPDATE SET can_view=true;

CREATE TABLE crm_customer (
  id bigserial PRIMARY KEY,
  name varchar(200) NOT NULL CHECK (length(btrim(name)) > 0),
  phone varchar(40),
  email varchar(200),
  address varchar(500),
  industry varchar(100),
  notes text,
  owner_employee_id bigint REFERENCES hr_employee(id),
  department_id bigint REFERENCES hr_department(id),
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  deleted_at timestamptz,
  deleted_by bigint
);
CREATE INDEX crm_customer_owner_idx ON crm_customer (owner_employee_id) WHERE deleted_at IS NULL;

CREATE TABLE crm_opportunity (
  id bigserial PRIMARY KEY,
  customer_id bigint NOT NULL REFERENCES crm_customer(id),
  title varchar(200) NOT NULL CHECK (length(btrim(title)) > 0),
  stage varchar(20) NOT NULL DEFAULT 'NEW' CHECK (stage IN ('NEW','QUALIFIED','PROPOSAL','WON','LOST')),
  probability int NOT NULL DEFAULT 10 CHECK (probability BETWEEN 0 AND 100),
  expected_value numeric(16,2) NOT NULL DEFAULT 0 CHECK (expected_value >= 0),
  expected_close_date date,
  owner_employee_id bigint REFERENCES hr_employee(id),
  department_id bigint REFERENCES hr_department(id),
  notes text,
  lost_reason text,
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  deleted_at timestamptz,
  deleted_by bigint
);
CREATE INDEX crm_opportunity_stage_idx ON crm_opportunity (stage, expected_close_date) WHERE deleted_at IS NULL;

CREATE TABLE crm_activity (
  id bigserial PRIMARY KEY,
  opportunity_id bigint NOT NULL REFERENCES crm_opportunity(id),
  activity_type varchar(20) NOT NULL CHECK (activity_type IN ('CALL','MEETING','EMAIL','TASK')),
  subject varchar(200) NOT NULL CHECK (length(btrim(subject)) > 0),
  due_at timestamptz NOT NULL,
  note text,
  assigned_employee_id bigint REFERENCES hr_employee(id),
  completed_at timestamptz,
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX crm_activity_due_idx ON crm_activity (due_at) WHERE completed_at IS NULL;

CREATE TABLE erp_purchase_request (
  id bigserial PRIMARY KEY,
  request_no varchar(30) UNIQUE NOT NULL,
  department_id bigint REFERENCES hr_department(id),
  requester_employee_id bigint REFERENCES hr_employee(id),
  needed_by date NOT NULL,
  justification text NOT NULL CHECK (length(btrim(justification)) > 0),
  status varchar(20) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','SUBMITTED','APPROVED','REJECTED')),
  review_note text,
  submitted_at timestamptz,
  reviewed_at timestamptz,
  reviewed_by bigint REFERENCES sys_user(id),
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz,
  deleted_at timestamptz
);
CREATE INDEX erp_purchase_request_status_idx ON erp_purchase_request (status, needed_by) WHERE deleted_at IS NULL;

CREATE TABLE erp_purchase_request_item (
  id bigserial PRIMARY KEY,
  request_id bigint NOT NULL REFERENCES erp_purchase_request(id) ON DELETE CASCADE,
  description varchar(300) NOT NULL CHECK (length(btrim(description)) > 0),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit varchar(30) NOT NULL,
  estimated_unit_price numeric(16,2) NOT NULL DEFAULT 0 CHECK (estimated_unit_price >= 0)
);
CREATE INDEX erp_purchase_item_request_idx ON erp_purchase_request_item (request_id, id);

GRANT SELECT ON crm_customer, crm_opportunity, crm_activity, erp_purchase_request, erp_purchase_request_item TO hrm_ro;

-- +goose Down
DROP TABLE erp_purchase_request_item, erp_purchase_request, crm_activity, crm_opportunity, crm_customer;
DELETE FROM sys_role_feature WHERE feature_code IN ('1801','1802','1901');
DELETE FROM sys_feature WHERE code IN ('1801','1802','1901');
DELETE FROM sys_role WHERE code='SALES';
DELETE FROM sys_module WHERE code IN ('18','19');
DELETE FROM sys_module_group WHERE code IN ('CRM','ERP');
