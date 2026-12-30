-- +goose Up
-- 1701 chỉ mở phần mềm kho bên ngoài. Kho đã có ngay trong app (1711–1718) nên ẩn đi khi chưa khai địa chỉ WMS_URL.
UPDATE sys_feature SET is_active = false
WHERE code = '1701' AND NOT EXISTS (SELECT 1 FROM sys_param WHERE code = 'WMS_URL' AND btrim(COALESCE(value,'')) <> '');

-- +goose Down
UPDATE sys_feature SET is_active = true WHERE code = '1701';
