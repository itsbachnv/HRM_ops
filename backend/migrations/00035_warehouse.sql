-- +goose Up
-- Phân hệ 17: kho chạy hẳn trong HRM-Ops, theo đặc tả specs/WMS của nfactory-web (nhánh fix/wms-layout-stocktake).
-- Dữ liệu riêng, không nối sang hệ thống cũ. Đợt 1: mặt hàng, kho & vị trí, nhập / xuất / chuyển, tồn kho.
-- 1701 (mở hệ thống kho ngoài) giữ nguyên; 1702 chỉ là màn giữ chỗ nên ẩn đi.
UPDATE sys_feature SET is_active = false WHERE code = '1702';
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1711','17','Tồn kho','/f/1711','CUSTOM',11),
('1712','17','Nhập kho','/f/1712','CUSTOM',12),
('1713','17','Xuất kho','/f/1713','CUSTOM',13),
('1714','17','Chuyển kho','/f/1714','CUSTOM',14),
('1717','17','Kho & vị trí','/f/1717','CUSTOM',17),
('1718','17','Mặt hàng kho','/f/1718','CUSTOM',18);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, c.code, g.p LIKE '%V%', g.p LIKE '%A%', g.p LIKE '%E%', g.p LIKE '%D%', g.p LIKE '%P%', g.p LIKE '%X%', 'ALL'
FROM (VALUES ('ADMIN','VAEDPX'), ('DISPATCH','VAEDPX'), ('ACCOUNTANT','VX')) AS g(role, p)
JOIN sys_role r ON r.code = g.role
CROSS JOIN (VALUES ('1711'),('1712'),('1713'),('1714'),('1717'),('1718')) AS c(code);

INSERT INTO sys_param (code, group_code, name, value, note) VALUES
('WH_CAP_VOLUME','KHO','Sức chứa m³ khi nhập / chuyển','BLOCK','OFF: không kiểm · WARN: chỉ báo · BLOCK: không cho lưu phiếu làm vượt'),
('WH_CAP_WEIGHT','KHO','Giới hạn tải (kg) khi nhập / chuyển','BLOCK','OFF · WARN · BLOCK'),
('WH_CAP_SIZE','KHO','Kích thước hàng lọt ô kệ','BLOCK','OFF · WARN · BLOCK'),
('WH_CAP_STRUCT','KHO','Sức chứa khi khai kho và vị trí','BLOCK','OFF · WARN: tự nâng vị trí cha và báo · BLOCK: không cho lưu'),
('WH_ISSUE_ORDER','KHO','Thứ tự xuất FIFO / LIFO / FEFO và hàng hết hạn','WARN','OFF · WARN: hỏi lại · BLOCK: không cho gửi duyệt và duyệt'),
('WH_CODE_SOURCE','KHO','Số lô / serial do ai cấp','SUPPLIER','SUPPLIER: nhập hoặc quét mã nhà cung cấp · INTERNAL: hệ thống tự sinh khi lưu phiếu')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE wh_item (
  id bigserial PRIMARY KEY, code varchar(50) NOT NULL, name varchar(200) NOT NULL,
  kind varchar(5) NOT NULL DEFAULT 'RAW' CHECK (kind IN ('RAW','WIP','FG','SPARE')),
  category varchar(100), unit varchar(30) NOT NULL DEFAULT 'cái', barcode varchar(60), -- mã vạch sản phẩm (GTIN)
  tracking varchar(10) NOT NULL DEFAULT 'NONE' CHECK (tracking IN ('NONE','LOT','SERIAL','LOT_SERIAL')),
  policy varchar(4) NOT NULL DEFAULT 'FIFO' CHECK (policy IN ('FIFO','LIFO','FEFO')),
  code_source varchar(8) CHECK (code_source IN ('SUPPLIER','INTERNAL')),                -- NULL: theo WH_CODE_SOURCE
  per_lot numeric(16,4) CHECK (per_lot > 0),
  min_stock numeric(16,4) CHECK (min_stock >= 0), max_stock numeric(16,4) CHECK (max_stock >= 0),
  volume numeric(14,6) CHECK (volume > 0), weight numeric(14,4) CHECK (weight > 0),     -- m³, kg mỗi đơn vị
  per_carton numeric(12,2) CHECK (per_carton > 0), per_pallet numeric(12,2) CHECK (per_pallet > 0), -- đơn vị/thùng, thùng/chỗ
  length numeric(10,3) CHECK (length > 0), width numeric(10,3) CHECK (width > 0), height numeric(10,3) CHECK (height > 0), -- m
  note varchar(1000), is_active boolean NOT NULL DEFAULT true,
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now(), updated_by bigint, updated_at timestamptz
);
CREATE UNIQUE INDEX wh_item_code ON wh_item (lower(code));
CREATE INDEX wh_item_barcode ON wh_item (barcode) WHERE barcode IS NOT NULL;

CREATE TABLE wh_site (
  id bigserial PRIMARY KEY, code varchar(30) NOT NULL, name varchar(200) NOT NULL,
  kind varchar(5) NOT NULL DEFAULT 'RAW' CHECK (kind IN ('RAW','WIP','FG','SPARE')),
  manager_id bigint REFERENCES hr_employee(id), address varchar(300), note varchar(1000), is_active boolean NOT NULL DEFAULT true,
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now(), updated_by bigint, updated_at timestamptz
);
CREATE UNIQUE INDEX wh_site_code ON wh_site (lower(code));

-- Cây vị trí: kho (ROOT) › khu, bãi, hộp (AREA, lồng nhau tùy ý) · kệ (RACK) › ô (CELL, máy sinh). Hàng chỉ nằm ở vị trí không có con.
-- Mã vị trí được trùng nhau; tem QR mang số id nên vẫn phân biệt được.
CREATE TABLE wh_unit (
  id bigserial PRIMARY KEY, site_id bigint NOT NULL REFERENCES wh_site(id), parent_id bigint REFERENCES wh_unit(id),
  kind varchar(4) NOT NULL CHECK (kind IN ('ROOT','AREA','RACK','CELL')), code varchar(60) NOT NULL, name varchar(200) NOT NULL,
  capacity numeric(14,4) CHECK (capacity > 0), max_kg numeric(14,2) CHECK (max_kg > 0),
  length numeric(10,3) CHECK (length > 0), width numeric(10,3) CHECK (width > 0), height numeric(10,3) CHECK (height > 0),
  rack_kind varchar(10) CHECK (rack_kind IN ('PALLET','SHELF','CASSETTE','CANTILEVER','FLOOR')),
  sections int CHECK (sections BETWEEN 1 AND 40), section_w numeric(6,2), depth numeric(6,2), levels int CHECK (levels BETWEEN 1 AND 20), rack_h numeric(6,2),
  per_level int CHECK (per_level BETWEEN 1 AND 12), deep int CHECK (deep BETWEEN 1 AND 4),
  section_no int, level_no int, slots int NOT NULL DEFAULT 0,                              -- của ô kệ
  note varchar(1000), is_active boolean NOT NULL DEFAULT true,
  CHECK ((kind = 'ROOT') = (parent_id IS NULL)), CHECK ((kind = 'RACK') = (rack_kind IS NOT NULL))
);
CREATE INDEX ON wh_unit (site_id);
CREATE INDEX ON wh_unit (parent_id);

-- Phiếu nhập (IN), xuất (OUT), chuyển (MOVE): Nháp › Chờ duyệt › Sẵn sàng › Hoàn tất.
CREATE TABLE wh_doc (
  id bigserial PRIMARY KEY, kind varchar(4) NOT NULL CHECK (kind IN ('IN','OUT','MOVE')), code varchar(50) NOT NULL, client_key varchar(60) UNIQUE,
  site_id bigint NOT NULL REFERENCES wh_site(id), to_site_id bigint REFERENCES wh_site(id), doc_date date NOT NULL,
  ref_type varchar(10), ref_no varchar(100), partner varchar(200), person_id bigint REFERENCES hr_employee(id), note varchar(1000),
  status varchar(7) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','PENDING','READY','DONE')),
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now(), updated_by bigint, updated_at timestamptz,
  ready_by bigint REFERENCES sys_user(id), ready_at timestamptz, posted_by bigint REFERENCES sys_user(id), posted_at timestamptz,
  CHECK ((kind = 'MOVE') = (to_site_id IS NOT NULL))
);
CREATE UNIQUE INDEX wh_doc_code ON wh_doc (kind, lower(code));
CREATE INDEX ON wh_doc (kind, status);
CREATE INDEX ON wh_doc (site_id);

-- Tồn thật nằm ở lô. Mỗi dòng nhập tạo một lô riêng để luôn truy được về phiếu; hàng chỉ theo serial thì lô không có số.
CREATE TABLE wh_lot (
  id bigserial PRIMARY KEY, item_id bigint NOT NULL REFERENCES wh_item(id), unit_id bigint NOT NULL REFERENCES wh_unit(id), slot_no int,
  lot_no varchar(100), total numeric(16,4) NOT NULL CHECK (total >= 0), booked numeric(16,4) NOT NULL DEFAULT 0 CHECK (booked >= 0),
  unit_cost numeric(17,2), expiry_date date, warranty_date date, received_at timestamptz NOT NULL DEFAULT now(), in_line_id bigint,
  CHECK (booked <= total)
);
CREATE INDEX ON wh_lot (unit_id);
CREATE INDEX ON wh_lot (item_id) WHERE total > 0;
CREATE TABLE wh_serial (
  id bigserial PRIMARY KEY, item_id bigint NOT NULL REFERENCES wh_item(id), lot_id bigint NOT NULL REFERENCES wh_lot(id), serial_no varchar(100) NOT NULL,
  status varchar(6) NOT NULL DEFAULT 'IN' CHECK (status IN ('IN','BOOKED','OUT','SCRAP'))
);
CREATE UNIQUE INDEX wh_serial_no ON wh_serial (item_id, lower(serial_no));
CREATE INDEX ON wh_serial (lot_id);

CREATE TABLE wh_doc_line (
  id bigserial PRIMARY KEY, doc_id bigint NOT NULL REFERENCES wh_doc(id) ON DELETE CASCADE, seq int NOT NULL,
  item_id bigint NOT NULL REFERENCES wh_item(id), qty numeric(16,4) NOT NULL CHECK (qty > 0),
  unit_id bigint REFERENCES wh_unit(id), slot_no int,                                   -- nơi cất (IN, MOVE)
  lot_id bigint REFERENCES wh_lot(id), from_unit_id bigint REFERENCES wh_unit(id),      -- lô lấy và nơi lấy (OUT, MOVE)
  new_lot_id bigint REFERENCES wh_lot(id),                                              -- lô ở nơi cất sau khi hoàn tất (IN, MOVE)
  lot_no varchar(100), expiry_date date, warranty_date date, unit_cost numeric(17,2) CHECK (unit_cost >= 0),
  serials text[] NOT NULL DEFAULT '{}', note varchar(500)
);
CREATE INDEX ON wh_doc_line (doc_id);
CREATE INDEX ON wh_doc_line (lot_id);
CREATE INDEX ON wh_doc_line (unit_id);
CREATE INDEX ON wh_doc_line (from_unit_id);
ALTER TABLE wh_lot ADD FOREIGN KEY (in_line_id) REFERENCES wh_doc_line(id);

-- Sổ biến động: mọi thay đổi tồn đều có dòng; tổng qty của một lô luôn bằng wh_lot.total.
CREATE TABLE wh_move (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), kind varchar(5) NOT NULL CHECK (kind IN ('IN','OUT','MOVE','COUNT')),
  site_id bigint NOT NULL REFERENCES wh_site(id), unit_id bigint NOT NULL REFERENCES wh_unit(id), item_id bigint NOT NULL REFERENCES wh_item(id),
  lot_id bigint NOT NULL REFERENCES wh_lot(id), qty numeric(16,4) NOT NULL CHECK (qty <> 0),
  doc_id bigint REFERENCES wh_doc(id), user_id bigint NOT NULL
);
CREATE INDEX ON wh_move (item_id, at);
CREATE INDEX ON wh_move (lot_id);
CREATE INDEX ON wh_move (unit_id);
CREATE INDEX ON wh_move (at);
GRANT SELECT ON wh_item, wh_site, wh_unit, wh_doc, wh_doc_line, wh_lot, wh_serial, wh_move TO hrm_ro;

-- +goose Down
DROP TABLE wh_move, wh_serial;
ALTER TABLE wh_lot DROP COLUMN in_line_id;
DROP TABLE wh_doc_line, wh_lot, wh_doc, wh_unit, wh_site, wh_item;
DELETE FROM sys_param WHERE code LIKE 'WH\_%';
DELETE FROM sys_role_feature WHERE feature_code IN ('1711','1712','1713','1714','1717','1718');
DELETE FROM sys_feature WHERE code IN ('1711','1712','1713','1714','1717','1718');
UPDATE sys_feature SET is_active = true WHERE code = '1702';
