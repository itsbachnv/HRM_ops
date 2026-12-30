-- +goose Up
-- Ảnh mặt hàng kho (1718) và sản phẩm (2003). Sản phẩm nối với mặt hàng kho thì bên nào có ảnh, bên kia chưa có, dùng chung ảnh đó.
ALTER TABLE wh_item ADD COLUMN photo_id bigint REFERENCES sys_file(id);
ALTER TABLE sl_product ADD COLUMN photo_id bigint REFERENCES sys_file(id);
CREATE INDEX wh_item_photo ON wh_item (photo_id) WHERE photo_id IS NOT NULL;
CREATE INDEX sl_product_photo ON sl_product (photo_id) WHERE photo_id IS NOT NULL;

-- +goose Down
ALTER TABLE sl_product DROP COLUMN photo_id;
ALTER TABLE wh_item DROP COLUMN photo_id;
