-- +goose Up
-- Biến thể của sản phẩm (2003): tên các thuộc tính (Màu, Cỡ, Quy cách…) theo đúng thứ tự trong tên biến thể "Trắng, M"; mỗi SKU có ảnh riêng.
ALTER TABLE sl_product ADD COLUMN attrs text[] NOT NULL DEFAULT '{}';
ALTER TABLE sl_sku ADD COLUMN photo_id bigint REFERENCES sys_file(id);
CREATE INDEX sl_sku_photo ON sl_sku (photo_id) WHERE photo_id IS NOT NULL;

-- +goose Down
ALTER TABLE sl_sku DROP COLUMN photo_id;
ALTER TABLE sl_product DROP COLUMN attrs;
