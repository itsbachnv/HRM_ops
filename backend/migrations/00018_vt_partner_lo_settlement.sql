-- +goose Up
-- Phiếu cân: công ty / đối tác, trừ lồ, duyệt cuối ngày, bảng kê & hạch toán.

-- Công ty / đối tác: mặc định trừ lồ và đơn giá; aliases để tự nhận diện từ tên in trên phiếu.
CREATE TABLE vt_partner (
  id bigserial PRIMARY KEY,
  code varchar(30) UNIQUE NOT NULL,
  name varchar(300) NOT NULL,
  aliases text,                       -- tên khác / viết tắt in trên phiếu, cách nhau dấu ;
  lo_mode varchar(8) NOT NULL DEFAULT 'PER_UNIT' CHECK (lo_mode IN ('PER_UNIT','PERCENT','NONE')),
  lo_kg_each numeric(10,3),           -- PER_UNIT: kg mỗi lồ
  lo_percent numeric(6,3),            -- PERCENT: % khối lượng hàng
  unit_price numeric(15,0),           -- đơn giá mặc định khi phiếu không ghi
  price_unit varchar(4) NOT NULL DEFAULT 'KG' CHECK (price_unit IN ('KG','TON')),
  tax_code varchar(20), phone varchar(30), note text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint
);

-- Kỳ hạch toán: chốt các phiếu đã duyệt trong khoảng ngày (theo 1 công ty hoặc tất cả).
CREATE TABLE vt_settlement (
  id bigserial PRIMARY KEY,
  code varchar(30) UNIQUE NOT NULL,
  partner_id bigint REFERENCES vt_partner(id),
  date_from date NOT NULL, date_to date NOT NULL,
  ticket_count int NOT NULL DEFAULT 0,
  net_kg numeric(14,3) NOT NULL DEFAULT 0, lo_kg numeric(14,3) NOT NULL DEFAULT 0, net_after_kg numeric(14,3) NOT NULL DEFAULT 0,
  amount numeric(17,0) NOT NULL DEFAULT 0, lo_amount numeric(17,0) NOT NULL DEFAULT 0, amount_after numeric(17,0) NOT NULL DEFAULT 0,
  note text,
  status varchar(9) NOT NULL DEFAULT 'CLOSED' CHECK (status IN ('CLOSED','CANCELLED')),
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint,
  cancelled_at timestamptz, cancelled_by bigint, cancel_note text
);

ALTER TABLE vt_ticket
  ADD COLUMN partner_id bigint REFERENCES vt_partner(id),
  ADD COLUMN lo_count numeric(10,2),        -- số lồ
  ADD COLUMN lo_kg_each numeric(10,3),      -- kg / lồ
  ADD COLUMN lo_kg numeric(12,3),           -- tổng khối lượng trừ lồ
  ADD COLUMN net_after_kg numeric(12,3),    -- khối lượng sau trừ lồ
  ADD COLUMN lo_amount numeric(15,0),       -- tiền lồ
  ADD COLUMN amount_after numeric(15,0),    -- thành tiền sau trừ lồ
  ADD COLUMN settlement_id bigint REFERENCES vt_settlement(id);
CREATE INDEX ON vt_ticket (partner_id);
CREATE INDEX ON vt_ticket (settlement_id);
CREATE INDEX ON vt_ticket (status) WHERE deleted_at IS NULL;

-- Lái xe bổ sung khi gửi ảnh
ALTER TABLE vt_upload
  ADD COLUMN driver_lo_count numeric(10,2),
  ADD COLUMN driver_note text;
CREATE INDEX ON sys_file (sha256);

-- Tính năng
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1505','15','Duyệt phiếu cuối ngày','/f/1505','CUSTOM',5),
('1506','15','Bảng kê & hạch toán','/f/1506','CUSTOM',6),
('1507','15','Công ty / đối tác cân','/f/1507','META',7);

-- Vai trò lái xe: chỉ chụp phiếu và xem ảnh mình gửi
INSERT INTO sys_role (code, name) VALUES ('DRIVER','Lái xe');

INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, g.code, g.p LIKE '%V%', g.p LIKE '%A%', g.p LIKE '%E%', g.p LIKE '%D%', g.p LIKE '%P%', g.p LIKE '%X%', g.scope
FROM (VALUES
  ('ADMIN','1505','VAEDPX','ALL'), ('ADMIN','1506','VAEDPX','ALL'), ('ADMIN','1507','VAEDPX','ALL'),
  ('DRIVER','1501','VA','SELF'),
  ('MANAGER','1501','VA','ALL'), ('MANAGER','1502','VEP','ALL'), ('MANAGER','1503','V','ALL'), ('MANAGER','1505','VEP','ALL'), ('MANAGER','1507','V','ALL'),
  ('DISPATCH','1505','VEP','ALL'), ('DISPATCH','1506','VX','ALL'), ('DISPATCH','1507','VAE','ALL'),
  ('ACCOUNTANT','1505','VEP','ALL'), ('ACCOUNTANT','1506','VAEPX','ALL'), ('ACCOUNTANT','1507','VAEDX','ALL')
) AS g(role, code, p, scope)
JOIN sys_role r ON r.code = g.role
ON CONFLICT (role_id, feature_code) DO UPDATE SET
  can_view = EXCLUDED.can_view, can_add = EXCLUDED.can_add, can_edit = EXCLUDED.can_edit, can_delete = EXCLUDED.can_delete,
  can_approve = EXCLUDED.can_approve, can_export = EXCLUDED.can_export, data_scope = EXCLUDED.data_scope;

-- 1507 Meta CRUD công ty
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, m_title_field, m_sub_fields, m_right_field) VALUES
('1507','1507','Công ty / đối tác cân', $$
SELECT p.id, p.code, p.name, p.aliases, p.lo_mode, p.lo_kg_each, p.lo_percent, p.unit_price, p.price_unit, p.tax_code, p.phone, p.note, p.is_active
FROM vt_partner p WHERE p.deleted_at IS NULL
$$, 'vt_partner', 'name', 'name', 'code,lo_mode', 'lo_kg_each');
INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, col_span, list_show, filter_show, filter_op, form_required, db_column, default_value, options_json) VALUES
('1507','code','Mã công ty','TEXT','TEXT',1,6,true,true,'LIKE',true,'code',NULL,NULL),
('1507','name','Tên công ty','TEXT','TEXT',2,18,true,true,'LIKE',true,'name',NULL,NULL),
('1507','aliases','Tên khác trên phiếu (cách nhau ;)','TEXT','TEXT',3,24,false,false,'EQ',false,'aliases',NULL,NULL),
('1507','lo_mode','Cách trừ lồ','TEXT','SELECT',4,8,true,true,'EQ',true,'lo_mode','PER_UNIT',
  '[{"v":"PER_UNIT","t":"Số lồ × kg/lồ"},{"v":"PERCENT","t":"% khối lượng"},{"v":"NONE","t":"Không trừ"}]'),
('1507','lo_kg_each','Kg / lồ','DECIMAL','NUMBER',5,8,true,false,'EQ',false,'lo_kg_each',NULL,NULL),
('1507','lo_percent','% trừ','DECIMAL','NUMBER',6,8,true,false,'EQ',false,'lo_percent',NULL,NULL),
('1507','unit_price','Đơn giá mặc định','DECIMAL','NUMBER',7,12,true,false,'EQ',false,'unit_price',NULL,NULL),
('1507','price_unit','Đơn vị giá','TEXT','SELECT',8,12,true,false,'EQ',true,'price_unit','KG','[{"v":"KG","t":"đ/kg"},{"v":"TON","t":"đ/tấn"}]'),
('1507','tax_code','Mã số thuế','TEXT','TEXT',9,12,false,false,'EQ',false,'tax_code',NULL,NULL),
('1507','phone','Điện thoại','TEXT','TEXT',10,12,false,false,'EQ',false,'phone',NULL,NULL),
('1507','note','Ghi chú','TEXT','TEXTAREA',11,24,false,false,'EQ',false,'note',NULL,NULL),
('1507','is_active','Đang dùng','BOOL','CHECKBOX',12,6,true,true,'EQ',false,'is_active','true',NULL);

-- 1503 Danh sách xe hàng: thêm công ty, trừ lồ, thành tiền sau trừ lồ, kỳ hạch toán
UPDATE sys_search SET sql_text = $$
SELECT t.id, t.ticket_no, t.weigh_time, t.weigh_time::date AS weigh_date, t.vehicle_plate, t.driver_name, t.customer, t.goods_name,
       t.partner_id, p.name AS partner_name, t.net_kg, t.lo_count, t.lo_kg, t.net_after_kg,
       t.unit_price, t.amount, t.lo_amount, t.amount_after, t.status, l.trip_no, t.wms_doc_no, s.code AS settlement_code
FROM vt_ticket t LEFT JOIN ld_trip l ON l.id = t.ld_trip_id LEFT JOIN vt_partner p ON p.id = t.partner_id
LEFT JOIN vt_settlement s ON s.id = t.settlement_id
WHERE t.deleted_at IS NULL
$$ WHERE code = '1503';
UPDATE sys_searchfld SET seq = seq * 10 WHERE search_code = '1503';
UPDATE sys_searchfld SET label = 'KL hàng / cân tổng (kg)' WHERE search_code = '1503' AND field_name = 'net_kg';
UPDATE sys_searchfld SET label = 'Thành tiền gốc' WHERE search_code = '1503' AND field_name = 'amount';
INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, list_show, filter_show, filter_op, form_show, lookup_search, lookup_value, lookup_text, db_column) VALUES
('1503','partner_id','Công ty','INT','LOOKUP',65,false,true,'EQ',true,'1507','id','name','partner_id'),
('1503','partner_name','Công ty','TEXT','TEXT',66,true,false,'EQ',false,NULL,NULL,NULL,NULL),
('1503','lo_count','Số lồ','DECIMAL','NUMBER',82,true,false,'EQ',true,NULL,NULL,NULL,'lo_count'),
('1503','lo_kg','Trừ lồ (kg)','DECIMAL','NUMBER',84,true,false,'EQ',true,NULL,NULL,NULL,'lo_kg'),
('1503','net_after_kg','KL sau trừ lồ (kg)','DECIMAL','NUMBER',86,true,false,'EQ',true,NULL,NULL,NULL,'net_after_kg'),
('1503','lo_amount','Tiền lồ','DECIMAL','NUMBER',102,true,false,'EQ',true,NULL,NULL,NULL,'lo_amount'),
('1503','amount_after','Thành tiền sau trừ lồ','DECIMAL','NUMBER',104,true,false,'EQ',true,NULL,NULL,NULL,'amount_after'),
('1503','settlement_code','Kỳ hạch toán','TEXT','TEXT',140,true,true,'LIKE',false,NULL,NULL,NULL,NULL);


-- Gợi ý tên công ty ở 1502 lấy theo danh mục đối tác
INSERT INTO sys_text_template (suggest_key, content, seq)
SELECT 'vt.note', x, n FROM (VALUES ('Lái xe gửi trùng ảnh', 900), ('Thiếu số lồ, đã hỏi lại lái xe', 910)) v(x, n)
WHERE EXISTS (SELECT 1 FROM sys_suggest_key WHERE key = 'vt.note');

-- +goose Down
DELETE FROM sys_text_template WHERE suggest_key = 'vt.note' AND content IN ('Lái xe gửi trùng ảnh','Thiếu số lồ, đã hỏi lại lái xe');
DELETE FROM sys_searchfld WHERE search_code = '1503' AND field_name IN ('partner_id','partner_name','lo_count','lo_kg','net_after_kg','lo_amount','amount_after','settlement_code');
UPDATE sys_searchfld SET seq = seq / 10 WHERE search_code = '1503';
UPDATE sys_searchfld SET label = 'KL hàng (kg)' WHERE search_code = '1503' AND field_name = 'net_kg';
UPDATE sys_searchfld SET label = 'Thành tiền' WHERE search_code = '1503' AND field_name = 'amount';
UPDATE sys_search SET sql_text = $$
SELECT t.id, t.ticket_no, t.weigh_time, t.weigh_time::date AS weigh_date, t.vehicle_plate, t.driver_name, t.customer, t.goods_name,
       t.net_kg, t.unit_price, t.amount, t.status, l.trip_no, t.wms_doc_no
FROM vt_ticket t LEFT JOIN ld_trip l ON l.id = t.ld_trip_id
WHERE t.deleted_at IS NULL
$$ WHERE code = '1503';
DELETE FROM sys_searchfld WHERE search_code = '1507';
DELETE FROM sys_search WHERE code = '1507';
DELETE FROM sys_role_feature WHERE feature_code IN ('1505','1506','1507') OR role_id = (SELECT id FROM sys_role WHERE code = 'DRIVER');
DELETE FROM sys_user_role WHERE role_id = (SELECT id FROM sys_role WHERE code = 'DRIVER');
DELETE FROM sys_role WHERE code = 'DRIVER';
DELETE FROM sys_feature WHERE code IN ('1505','1506','1507');
DROP INDEX IF EXISTS sys_file_sha256_idx;
ALTER TABLE vt_upload DROP COLUMN driver_lo_count, DROP COLUMN driver_note;
ALTER TABLE vt_ticket DROP COLUMN partner_id, DROP COLUMN lo_count, DROP COLUMN lo_kg_each, DROP COLUMN lo_kg,
  DROP COLUMN net_after_kg, DROP COLUMN lo_amount, DROP COLUMN amount_after, DROP COLUMN settlement_id;
DROP TABLE vt_settlement, vt_partner;
