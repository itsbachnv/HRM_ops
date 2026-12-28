-- +goose Up
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1905','19','Đối chiếu hóa đơn','/f/1905','CUSTOM',5);

INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1905', true, true, true, false, true, true, 'ALL'
FROM sys_role r
ON CONFLICT (role_id, feature_code) DO UPDATE SET
  can_view=true, can_add=true, can_edit=true, can_delete=false, can_approve=true, can_export=true, data_scope='ALL';

CREATE TABLE erp_supplier_invoice (
  id bigserial PRIMARY KEY,
  invoice_no varchar(30) UNIQUE NOT NULL,
  purchase_order_id bigint NOT NULL REFERENCES erp_purchase_order(id),
  supplier_invoice_no varchar(100) NOT NULL CHECK (length(btrim(supplier_invoice_no)) > 0),
  invoice_date date NOT NULL,
  due_date date,
  total_amount numeric(16,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  match_status varchar(10) NOT NULL CHECK (match_status IN ('MATCHED','EXCEPTION')),
  match_note varchar(2000),
  note varchar(1000),
  created_by bigint NOT NULL REFERENCES sys_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (due_date IS NULL OR due_date >= invoice_date),
  UNIQUE (purchase_order_id, supplier_invoice_no)
);
CREATE INDEX erp_supplier_invoice_order_idx ON erp_supplier_invoice (purchase_order_id, invoice_date DESC);
CREATE INDEX erp_supplier_invoice_due_idx ON erp_supplier_invoice (due_date) WHERE match_status='MATCHED';

CREATE TABLE erp_supplier_invoice_item (
  id bigserial PRIMARY KEY,
  invoice_id bigint NOT NULL REFERENCES erp_supplier_invoice(id) ON DELETE CASCADE,
  purchase_order_item_id bigint NOT NULL REFERENCES erp_purchase_order_item(id),
  quantity numeric(14,3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(16,2) NOT NULL CHECK (unit_price >= 0),
  UNIQUE (invoice_id, purchase_order_item_id)
);
CREATE INDEX erp_supplier_invoice_item_order_idx ON erp_supplier_invoice_item (purchase_order_item_id);

GRANT SELECT ON erp_supplier_invoice, erp_supplier_invoice_item TO hrm_ro;

-- +goose Down
DROP TABLE erp_supplier_invoice_item, erp_supplier_invoice;
DELETE FROM sys_role_feature WHERE feature_code = '1905';
DELETE FROM sys_feature WHERE code = '1905';
