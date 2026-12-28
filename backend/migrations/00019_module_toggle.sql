-- +goose Up
-- Tách phân hệ thành 2 khối HRM / Kho (+ Hệ thống) và cho bật / tắt từng phân hệ (màn 1008).
-- Tắt = ẩn màn, chặn API, dừng tiến trình nền. KHÔNG xóa dữ liệu, KHÔNG xóa phân quyền; bật lại là dùng tiếp.
CREATE TABLE sys_module_group (code varchar(10) PRIMARY KEY, name varchar(200) NOT NULL, sort int NOT NULL DEFAULT 0);
INSERT INTO sys_module_group (code, name, sort) VALUES ('HRM','Nhân sự (HRM)',10), ('KHO','Kho & xe hàng',20), ('SYS','Hệ thống',90);

ALTER TABLE sys_module
  ADD COLUMN group_code varchar(10) NOT NULL DEFAULT 'HRM' REFERENCES sys_module_group(code),
  ADD COLUMN is_enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN requires varchar(2)[] NOT NULL DEFAULT '{}';
UPDATE sys_module SET group_code = 'KHO' WHERE code IN ('14','15','17');
UPDATE sys_module SET group_code = 'SYS' WHERE code = '10';
UPDATE sys_module SET requires = '{11}' WHERE code = '16'; -- khóa bảng lương cần khóa kỳ công (1106)
-- Hệ thống luôn bật, nếu không sẽ không còn chỗ để bật lại
ALTER TABLE sys_module ADD CONSTRAINT sys_module_core_on CHECK (group_code <> 'SYS' OR is_enabled);

-- Danh mục dùng chung: vẫn mở khi phân hệ chứa nó tắt, nếu một phân hệ trong shared_with đang bật.
ALTER TABLE sys_feature ADD COLUMN shared_with varchar(2)[] NOT NULL DEFAULT '{}';
UPDATE sys_feature SET shared_with = '{11,13,14,16}' WHERE code IN ('1201','1203','1204'); -- nhân viên / phòng ban / chức vụ
UPDATE sys_feature SET shared_with = '{16}' WHERE code = '1205';                           -- lương cơ bản để tính lương
UPDATE sys_feature SET shared_with = '{13}' WHERE code = '1105';                           -- ca làm việc để xếp ca

-- Phân hệ đang chạy thật = tự nó bật và mọi phân hệ nó cần cũng bật.
CREATE VIEW v_module_on AS
SELECT m.code FROM sys_module m
WHERE m.is_enabled AND NOT EXISTS (
  SELECT 1 FROM unnest(m.requires) q(code) LEFT JOIN sys_module d ON d.code = q.code WHERE d.is_enabled IS NOT TRUE);

-- Tính năng dùng được: module_on = false nghĩa là chỉ còn mở nhờ dùng chung.
CREATE VIEW v_feature_on AS
SELECT f.code, EXISTS (SELECT 1 FROM v_module_on o WHERE o.code = f.module_code) AS module_on
FROM sys_feature f
WHERE f.is_active AND EXISTS (SELECT 1 FROM v_module_on o WHERE o.code = f.module_code OR o.code = ANY(f.shared_with));

INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1008','10','Bật / tắt phân hệ','/f/1008','CUSTOM',8);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_edit, data_scope)
SELECT id, '1008', true, true, 'ALL' FROM sys_role WHERE code = 'ADMIN';

-- +goose Down
DELETE FROM sys_role_feature WHERE feature_code = '1008';
DELETE FROM sys_feature WHERE code = '1008';
DROP VIEW v_feature_on;
DROP VIEW v_module_on;
ALTER TABLE sys_feature DROP COLUMN shared_with;
ALTER TABLE sys_module DROP CONSTRAINT sys_module_core_on, DROP COLUMN requires, DROP COLUMN is_enabled, DROP COLUMN group_code;
DROP TABLE sys_module_group;
