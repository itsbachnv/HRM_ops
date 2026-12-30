-- +goose Up
-- 1715 Kiểm kê và 1716 Quét nhanh, theo specs/WMS/Stocktake và Quick Scan của nfactory-web (nhánh fix/wms-layout-stocktake), bỏ phần RFID.
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1715','17','Kiểm kê','/f/1715','CUSTOM',15),
('1716','17','Quét nhanh','/f/1716','CUSTOM',9);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1715', true, g.w, g.w, g.w, g.w, true, 'ALL' FROM (VALUES ('ADMIN',true), ('DISPATCH',true), ('ACCOUNTANT',false)) AS g(role, w) JOIN sys_role r ON r.code = g.role;
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1716', true, false, false, false, false, false, 'ALL' FROM sys_role r WHERE r.code IN ('ADMIN','DISPATCH','ACCOUNTANT');

-- Phiếu kiểm kê: Nháp › Hoàn tất. Số đếm chỉ vào tồn khi hoàn tất.
CREATE TABLE wh_count (
  id bigserial PRIMARY KEY, code varchar(50) NOT NULL, client_key varchar(60) UNIQUE, site_id bigint NOT NULL REFERENCES wh_site(id), count_date date NOT NULL,
  person_id bigint REFERENCES hr_employee(id), note varchar(1000), status varchar(5) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','DONE')),
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now(), updated_by bigint, updated_at timestamptz,
  posted_by bigint REFERENCES sys_user(id), posted_at timestamptz
);
CREATE UNIQUE INDEX wh_count_code ON wh_count (lower(code));
CREATE INDEX ON wh_count (site_id, status);

-- Các chỗ được chọn để đếm (ô kệ, hoặc khu không chia nhỏ). is_empty: đã xác nhận chỗ này không có hàng.
CREATE TABLE wh_count_place (
  count_id bigint NOT NULL REFERENCES wh_count(id) ON DELETE CASCADE, unit_id bigint NOT NULL REFERENCES wh_unit(id), is_empty boolean NOT NULL DEFAULT false,
  PRIMARY KEY (count_id, unit_id)
);
CREATE INDEX ON wh_count_place (unit_id);

-- Một dòng cho mỗi lô có trong sổ ở chỗ đã chọn; lot_id trống là hàng thấy ngoài sổ. counted trống là chưa đếm, 0 là đếm không thấy.
-- counted_at: lúc đếm. Số sổ được tính lại đúng tại lúc đó nên nhập, xuất diễn ra sau khi đếm không bị kiểm kê ghi đè.
CREATE TABLE wh_count_line (
  id bigserial PRIMARY KEY, count_id bigint NOT NULL, unit_id bigint NOT NULL, slot_no int, lot_id bigint REFERENCES wh_lot(id), item_id bigint NOT NULL REFERENCES wh_item(id), lot_no varchar(100),
  counted numeric(16,4) CHECK (counted >= 0), counted_at timestamptz, counted_by bigint REFERENCES sys_user(id),
  system numeric(16,4), new_lot_id bigint REFERENCES wh_lot(id), posted boolean NOT NULL DEFAULT false, -- điền khi hoàn tất
  UNIQUE (count_id, lot_id), FOREIGN KEY (count_id, unit_id) REFERENCES wh_count_place (count_id, unit_id) ON DELETE CASCADE
);
CREATE INDEX ON wh_count_line (count_id, unit_id);
CREATE INDEX ON wh_count_line (lot_id);

-- Hàng theo serial đếm từng số: found true là thấy, false là không thấy, trống là chưa đếm. known = false: serial thấy ngoài sổ.
CREATE TABLE wh_count_serial (
  id bigserial PRIMARY KEY, line_id bigint NOT NULL REFERENCES wh_count_line(id) ON DELETE CASCADE, serial_no varchar(100) NOT NULL, known boolean NOT NULL DEFAULT true, found boolean
);
CREATE UNIQUE INDEX wh_count_serial_no ON wh_count_serial (line_id, lower(serial_no));

ALTER TABLE wh_move ADD count_id bigint REFERENCES wh_count(id);
GRANT SELECT ON wh_count, wh_count_place, wh_count_line, wh_count_serial TO hrm_ro;

-- +goose Down
ALTER TABLE wh_move DROP COLUMN count_id;
DROP TABLE wh_count_serial, wh_count_line, wh_count_place, wh_count;
DELETE FROM sys_role_feature WHERE feature_code IN ('1715','1716');
DELETE FROM sys_feature WHERE code IN ('1715','1716');
