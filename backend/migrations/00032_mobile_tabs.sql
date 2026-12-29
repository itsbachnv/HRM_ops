-- +goose Up
-- Thanh menu dưới trên điện thoại: mã màn theo thứ tự ưu tiên, mỗi người thấy 4 màn đầu tiên mình có quyền.
INSERT INTO sys_param (code, group_code, name, value, note) VALUES
('MOBILE_TABS','SYSTEM','Thanh menu dưới trên điện thoại','2101,1303,1101,1501','Bấm nút "Thanh menu điện thoại" ở đầu màn này để chọn, không cần gõ mã. Trang chủ và Thêm luôn cố định.')
ON CONFLICT (code) DO NOTHING;

-- +goose Down
DELETE FROM sys_param WHERE code = 'MOBILE_TABS';
