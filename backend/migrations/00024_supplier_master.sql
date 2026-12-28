-- +goose Up
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1904','19','Danh mục nhà cung cấp','/f/1904','CUSTOM',4);

INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1904', true, true, true, false, true, true, 'ALL'
FROM sys_role r
ON CONFLICT (role_id, feature_code) DO UPDATE SET
  can_view=true, can_add=true, can_edit=true, can_delete=false, can_approve=true, can_export=true, data_scope='ALL';

CREATE TABLE erp_supplier (
  id bigserial PRIMARY KEY,
  name varchar(200) NOT NULL CHECK (length(btrim(name)) > 0),
  tax_code varchar(40),
  contact_name varchar(200),
  phone varchar(40),
  email varchar(200),
  address varchar(500),
  payment_terms varchar(200),
  note varchar(1000),
  is_active boolean NOT NULL DEFAULT true,
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz
);
CREATE UNIQUE INDEX erp_supplier_tax_code_unique
  ON erp_supplier (tax_code) WHERE tax_code IS NOT NULL AND btrim(tax_code) <> '';

ALTER TABLE erp_supplier_quote
  ADD COLUMN supplier_id bigint REFERENCES erp_supplier(id),
  ADD COLUMN supplier_contact_name varchar(200),
  ADD COLUMN supplier_phone varchar(40),
  ADD COLUMN supplier_address varchar(500);
CREATE INDEX erp_supplier_quote_supplier_idx ON erp_supplier_quote (supplier_id, created_at);

ALTER TABLE erp_purchase_order
  ADD COLUMN supplier_contact_name varchar(200),
  ADD COLUMN supplier_phone varchar(40),
  ADD COLUMN supplier_address varchar(500);

GRANT SELECT ON erp_supplier TO hrm_ro;

-- +goose Down
ALTER TABLE erp_purchase_order
  DROP COLUMN supplier_address, DROP COLUMN supplier_phone, DROP COLUMN supplier_contact_name;
ALTER TABLE erp_supplier_quote DROP COLUMN supplier_id;
ALTER TABLE erp_supplier_quote
  DROP COLUMN supplier_address, DROP COLUMN supplier_phone, DROP COLUMN supplier_contact_name;
DROP TABLE erp_supplier;
DELETE FROM sys_role_feature WHERE feature_code = '1904';
DELETE FROM sys_feature WHERE code = '1904';
