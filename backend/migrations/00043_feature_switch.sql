-- +goose Up
-- 1008: tắt từng màn, không phải tắt cả phân hệ. Khác is_active (màn tự ẩn khi chưa điểm bán nào dùng), is_on là công tắc của quản trị.
ALTER TABLE sys_feature ADD COLUMN is_on boolean NOT NULL DEFAULT true;
CREATE OR REPLACE VIEW v_feature_on AS
SELECT f.code, EXISTS (SELECT 1 FROM v_module_on o WHERE o.code = f.module_code) AS module_on
FROM sys_feature f
WHERE f.is_active AND f.is_on AND EXISTS (SELECT 1 FROM v_module_on o WHERE o.code = f.module_code OR o.code = ANY(f.shared_with));

-- +goose Down
CREATE OR REPLACE VIEW v_feature_on AS
SELECT f.code, EXISTS (SELECT 1 FROM v_module_on o WHERE o.code = f.module_code) AS module_on
FROM sys_feature f
WHERE f.is_active AND EXISTS (SELECT 1 FROM v_module_on o WHERE o.code = f.module_code OR o.code = ANY(f.shared_with));
ALTER TABLE sys_feature DROP COLUMN is_on;
