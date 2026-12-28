-- +goose Up
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1903','19','So sánh báo giá','/f/1903','CUSTOM',3);

INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1903', true, true, true, true, true, true, 'ALL'
FROM sys_role r
ON CONFLICT (role_id, feature_code) DO UPDATE SET
  can_view=true, can_add=true, can_edit=true, can_delete=true, can_approve=true, can_export=true, data_scope='ALL';

CREATE TABLE erp_supplier_quote (
  id bigserial PRIMARY KEY,
  quote_no varchar(30) UNIQUE NOT NULL,
  request_id bigint NOT NULL REFERENCES erp_purchase_request(id),
  supplier_name varchar(200) NOT NULL CHECK (length(btrim(supplier_name)) > 0),
  supplier_tax_code varchar(40),
  supplier_email varchar(200),
  valid_until date,
  expected_delivery_date date,
  payment_terms varchar(200),
  note varchar(1000),
  status varchar(10) NOT NULL DEFAULT 'RECORDED' CHECK (status IN ('RECORDED','SELECTED')),
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX erp_supplier_quote_request_idx ON erp_supplier_quote (request_id, created_at);
CREATE UNIQUE INDEX erp_supplier_quote_selected_idx ON erp_supplier_quote (request_id) WHERE status='SELECTED';

CREATE TABLE erp_supplier_quote_item (
  id bigserial PRIMARY KEY,
  quote_id bigint NOT NULL REFERENCES erp_supplier_quote(id) ON DELETE CASCADE,
  request_item_id bigint NOT NULL REFERENCES erp_purchase_request_item(id),
  unit_price numeric(16,2) NOT NULL CHECK (unit_price >= 0),
  UNIQUE (quote_id, request_item_id)
);
CREATE INDEX erp_supplier_quote_item_idx ON erp_supplier_quote_item (quote_id, request_item_id);

ALTER TABLE erp_purchase_order
  ADD COLUMN quote_id bigint UNIQUE REFERENCES erp_supplier_quote(id);
GRANT SELECT ON erp_supplier_quote, erp_supplier_quote_item TO hrm_ro;

-- +goose Down
ALTER TABLE erp_purchase_order DROP COLUMN quote_id;
DROP TABLE erp_supplier_quote_item, erp_supplier_quote;
DELETE FROM sys_role_feature WHERE feature_code = '1903';
DELETE FROM sys_feature WHERE code = '1903';
