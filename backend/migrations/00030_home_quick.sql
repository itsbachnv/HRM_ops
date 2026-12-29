-- +goose Up
-- Ô mở nhanh ở Trang chủ (điện thoại) do từng người tự chọn; NULL = theo mặc định
ALTER TABLE sys_user ADD COLUMN home_quick text[];

-- +goose Down
ALTER TABLE sys_user DROP COLUMN home_quick;
