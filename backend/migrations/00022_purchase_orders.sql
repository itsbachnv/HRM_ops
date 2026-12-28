-- +goose Up
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1902','19','Đơn đặt hàng & nhận hàng','/f/1902','CUSTOM',2);

INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1902', true, true, true, true, true, true, 'ALL'
FROM sys_role r
ON CONFLICT (role_id, feature_code) DO UPDATE SET
  can_view=true, can_add=true, can_edit=true, can_delete=true, can_approve=true, can_export=true, data_scope='ALL';

CREATE TABLE erp_purchase_order (
  id bigserial PRIMARY KEY,
  order_no varchar(30) UNIQUE NOT NULL,
  request_id bigint NOT NULL UNIQUE REFERENCES erp_purchase_request(id),
  supplier_name varchar(200) NOT NULL CHECK (length(btrim(supplier_name)) > 0),
  supplier_tax_code varchar(40),
  supplier_email varchar(200),
  expected_delivery_date date,
  note text,
  status varchar(12) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','ISSUED','PARTIAL','RECEIVED')),
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  issued_by bigint REFERENCES sys_user(id),
  issued_at timestamptz
);
CREATE INDEX erp_purchase_order_status_idx ON erp_purchase_order (status, expected_delivery_date);

CREATE TABLE erp_purchase_order_item (
  id bigserial PRIMARY KEY,
  purchase_order_id bigint NOT NULL REFERENCES erp_purchase_order(id) ON DELETE CASCADE,
  request_item_id bigint NOT NULL UNIQUE REFERENCES erp_purchase_request_item(id),
  description varchar(300) NOT NULL CHECK (length(btrim(description)) > 0),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit varchar(30) NOT NULL,
  unit_price numeric(16,2) NOT NULL CHECK (unit_price >= 0)
);
CREATE INDEX erp_purchase_order_item_idx ON erp_purchase_order_item (purchase_order_id, id);

CREATE TABLE erp_goods_receipt (
  id bigserial PRIMARY KEY,
  receipt_no varchar(30) UNIQUE NOT NULL,
  purchase_order_id bigint NOT NULL REFERENCES erp_purchase_order(id),
  wms_doc_no varchar(100),
  note varchar(1000),
  received_by bigint NOT NULL REFERENCES sys_user(id),
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX erp_goods_receipt_order_idx ON erp_goods_receipt (purchase_order_id, received_at);

CREATE TABLE erp_goods_receipt_item (
  id bigserial PRIMARY KEY,
  receipt_id bigint NOT NULL REFERENCES erp_goods_receipt(id) ON DELETE CASCADE,
  purchase_order_item_id bigint NOT NULL REFERENCES erp_purchase_order_item(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  UNIQUE (receipt_id, purchase_order_item_id)
);
CREATE INDEX erp_goods_receipt_item_order_idx ON erp_goods_receipt_item (purchase_order_item_id);

GRANT SELECT ON erp_purchase_order, erp_purchase_order_item, erp_goods_receipt, erp_goods_receipt_item TO hrm_ro;

-- +goose Down
DROP TABLE erp_goods_receipt_item, erp_goods_receipt, erp_purchase_order_item, erp_purchase_order;
DELETE FROM sys_role_feature WHERE feature_code = '1902';
DELETE FROM sys_feature WHERE code = '1902';
