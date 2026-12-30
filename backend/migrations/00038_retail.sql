-- +goose Up
-- Bán hàng nhiều ngành: sản phẩm, bảng giá, đơn bán giao nhiều đợt, bán tại quầy, bàn, pha chế, đổi trả, bảo hành.
-- Mỗi điểm bán (sl_shop) có mẫu ngành và danh sách tính năng riêng; sản phẩm, khách, kho và công nợ dùng chung.
UPDATE sys_module SET name = 'Bán hàng' WHERE code = '20';
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort, is_active) VALUES
('2010','20','Đơn bán','/f/2010','CUSTOM',3,true), ('2004','20','Bán tại quầy','/f/2004','CUSTOM',4,false), ('2006','20','Hóa đơn và đổi trả','/f/2006','CUSTOM',5,false),
('2007','20','Pha chế','/f/2007','CUSTOM',6,false), ('2003','20','Sản phẩm','/f/2003','CUSTOM',7,true), ('2005','20','Bảng giá và khuyến mãi','/f/2005','CUSTOM',8,true),
('2011','20','Tra bảo hành','/f/2011','CUSTOM',9,false), ('2008','20','Báo cáo bán hàng','/f/2008','CUSTOM',10,true), ('2009','20','Thiết lập bán hàng','/f/2009','CUSTOM',11,true);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, g.code, true, g.p LIKE '%A%', g.p LIKE '%E%', g.p LIKE '%D%', g.p LIKE '%P%', g.p LIKE '%X%', 'ALL'
FROM (SELECT 'ADMIN' AS role, code, 'AEDPX' AS p FROM unnest(ARRAY['2003','2004','2005','2006','2007','2008','2009','2010','2011']) code
  UNION ALL VALUES ('ACCOUNTANT','2003','AEX'), ('ACCOUNTANT','2004','AE'), ('ACCOUNTANT','2005','AED'), ('ACCOUNTANT','2006','AEX'), ('ACCOUNTANT','2008','X'), ('ACCOUNTANT','2010','AEDPX'), ('ACCOUNTANT','2011',''),
    ('SALES','2003',''), ('SALES','2004','AE'), ('SALES','2005',''), ('SALES','2006','AE'), ('SALES','2007','E'), ('SALES','2010','AEX'), ('SALES','2011','')) g
JOIN sys_role r ON r.code = g.role;

CREATE TABLE sl_shop (
  id bigserial PRIMARY KEY, name varchar(200) NOT NULL, preset varchar(10) NOT NULL DEFAULT 'tu', features text[] NOT NULL DEFAULT '{}',
  site_ids bigint[] NOT NULL DEFAULT '{}',                       -- kho lấy hàng, theo thứ tự ưu tiên; trống = chưa trừ kho
  categories text[] NOT NULL DEFAULT '{}',                       -- nhóm hàng bán ở đây; trống = bán mọi nhóm
  address varchar(300), phone varchar(40), footer varchar(300), vat_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (vat_percent BETWEEN 0 AND 100),
  earn_per numeric(15,0) NOT NULL DEFAULT 10000 CHECK (earn_per > 0), point_value numeric(15,0) NOT NULL DEFAULT 100 CHECK (point_value >= 0),
  is_active boolean NOT NULL DEFAULT true, updated_by bigint, updated_at timestamptz
);
INSERT INTO sl_shop (name, preset, features) VALUES ('Bán sỉ', 'hat', '{donvi,lo,kho,baogia,giao,bangia,congno}');
CREATE TABLE sl_table (id bigserial PRIMARY KEY, shop_id bigint NOT NULL REFERENCES sl_shop(id), area varchar(60) NOT NULL DEFAULT '', name varchar(60) NOT NULL, seq int NOT NULL DEFAULT 0, is_active boolean NOT NULL DEFAULT true);

-- Mỗi sản phẩm có ít nhất một loại bán (sl_sku); cỡ, màu là nhiều sl_sku, mỗi loại nối một mặt hàng kho riêng.
CREATE TABLE sl_product (
  id bigserial PRIMARY KEY, code varchar(50) NOT NULL, name varchar(200) NOT NULL, kind varchar(7) NOT NULL DEFAULT 'GOODS' CHECK (kind IN ('GOODS','RECIPE','COMBO','SERVICE')),
  category varchar(100), unit varchar(30) NOT NULL DEFAULT 'cái', price numeric(15,2) NOT NULL DEFAULT 0 CHECK (price >= 0), edit_price boolean NOT NULL DEFAULT false,
  warranty_months int NOT NULL DEFAULT 0 CHECK (warranty_months BETWEEN 0 AND 240), note varchar(500), is_active boolean NOT NULL DEFAULT true,
  created_by bigint, created_at timestamptz NOT NULL DEFAULT now(), updated_by bigint, updated_at timestamptz
);
CREATE UNIQUE INDEX sl_product_code ON sl_product (lower(code));
CREATE TABLE sl_sku (
  id bigserial PRIMARY KEY, product_id bigint NOT NULL REFERENCES sl_product(id) ON DELETE CASCADE, seq int NOT NULL DEFAULT 0, code varchar(60) NOT NULL, name varchar(120) NOT NULL DEFAULT '',
  barcode varchar(60), price numeric(15,2) CHECK (price >= 0), item_id bigint REFERENCES wh_item(id), is_active boolean NOT NULL DEFAULT true
);
CREATE UNIQUE INDEX sl_sku_code ON sl_sku (lower(code));
CREATE UNIQUE INDEX sl_sku_barcode ON sl_sku (barcode) WHERE barcode IS NOT NULL;
CREATE INDEX ON sl_sku (product_id);
CREATE INDEX ON sl_sku (item_id);
CREATE TABLE sl_unit (id bigserial PRIMARY KEY, product_id bigint NOT NULL REFERENCES sl_product(id) ON DELETE CASCADE, name varchar(30) NOT NULL, factor numeric(14,4) NOT NULL CHECK (factor > 0), price numeric(15,2) CHECK (price >= 0), barcode varchar(60), UNIQUE (product_id, name));
CREATE UNIQUE INDEX sl_unit_barcode ON sl_unit (barcode) WHERE barcode IS NOT NULL;
CREATE TABLE sl_option (id bigserial PRIMARY KEY, product_id bigint NOT NULL REFERENCES sl_product(id) ON DELETE CASCADE, seq int NOT NULL, grp varchar(60) NOT NULL, multi boolean NOT NULL DEFAULT false, name varchar(60) NOT NULL, price numeric(15,2) NOT NULL DEFAULT 0);
CREATE INDEX ON sl_option (product_id);
-- Định lượng của món pha chế (item_id) và món trong combo (sku_id).
CREATE TABLE sl_part (id bigserial PRIMARY KEY, product_id bigint NOT NULL REFERENCES sl_product(id) ON DELETE CASCADE, item_id bigint REFERENCES wh_item(id), sku_id bigint REFERENCES sl_sku(id), qty numeric(14,4) NOT NULL CHECK (qty > 0), CHECK ((item_id IS NULL) <> (sku_id IS NULL)));
CREATE INDEX ON sl_part (product_id);

CREATE TABLE sl_price_list (id bigserial PRIMARY KEY, name varchar(100) NOT NULL, is_active boolean NOT NULL DEFAULT true);
CREATE UNIQUE INDEX sl_price_list_name ON sl_price_list (lower(name));
CREATE TABLE sl_price (
  id bigserial PRIMARY KEY, list_id bigint REFERENCES sl_price_list(id), customer_id bigint REFERENCES crm_customer(id), product_id bigint NOT NULL REFERENCES sl_product(id) ON DELETE CASCADE,
  unit varchar(30) NOT NULL DEFAULT '', min_qty numeric(14,4) NOT NULL DEFAULT 0 CHECK (min_qty >= 0), price numeric(15,2) NOT NULL CHECK (price >= 0), from_date date, to_date date, CHECK ((list_id IS NULL) <> (customer_id IS NULL))
);
CREATE INDEX ON sl_price (product_id);
ALTER TABLE sl_account ADD COLUMN credit_limit numeric(17,0) CHECK (credit_limit >= 0), ADD COLUMN price_list_id bigint REFERENCES sl_price_list(id); -- hạn mức trống = không giới hạn
CREATE TABLE sl_promo (
  id bigserial PRIMARY KEY, name varchar(200) NOT NULL, kind varchar(7) NOT NULL CHECK (kind IN ('PERCENT','AMOUNT')), value numeric(15,2) NOT NULL CHECK (value > 0), min_total numeric(15,0) NOT NULL DEFAULT 0,
  product_id bigint REFERENCES sl_product(id) ON DELETE CASCADE, shop_id bigint REFERENCES sl_shop(id), from_date date, to_date date, is_active boolean NOT NULL DEFAULT true, CHECK (kind = 'AMOUNT' OR value <= 100)
);

CREATE TABLE sl_shift (
  id bigserial PRIMARY KEY, shop_id bigint NOT NULL REFERENCES sl_shop(id), user_id bigint NOT NULL REFERENCES sys_user(id), opened_at timestamptz NOT NULL DEFAULT now(), open_cash numeric(17,0) NOT NULL DEFAULT 0,
  closed_at timestamptz, count_cash numeric(17,0), expect_cash numeric(17,0), note varchar(300)
);
CREATE UNIQUE INDEX sl_shift_open ON sl_shift (shop_id, user_id) WHERE closed_at IS NULL;

-- ORDER: Báo giá › Chờ duyệt › Đang giao › Xong. POS: Đang mở › Xong. Hủy thì còn chứng từ.
CREATE TABLE sl_sale (
  id bigserial PRIMARY KEY, kind varchar(5) NOT NULL CHECK (kind IN ('ORDER','POS')), status varchar(6) NOT NULL CHECK (status IN ('QUOTE','WAIT','OPEN','TICKET','DONE','CANCEL')), code varchar(20) UNIQUE NOT NULL, client_key varchar(60) UNIQUE,
  shop_id bigint NOT NULL REFERENCES sl_shop(id), customer_id bigint REFERENCES crm_customer(id), table_id bigint REFERENCES sl_table(id), label varchar(100), sale_date date NOT NULL,
  ship_to varchar(300), vehicle_plate varchar(20), driver_name varchar(200), note varchar(500), einvoice_no varchar(50),
  gross numeric(17,0) NOT NULL DEFAULT 0, discount numeric(17,0) NOT NULL DEFAULT 0 CHECK (discount >= 0), promo_id bigint REFERENCES sl_promo(id) ON DELETE SET NULL, promo_name varchar(200), promo_amount numeric(17,0) NOT NULL DEFAULT 0,
  points_used int NOT NULL DEFAULT 0, points_amount numeric(17,0) NOT NULL DEFAULT 0, points_earned int NOT NULL DEFAULT 0,
  vat_percent numeric(5,2) NOT NULL DEFAULT 0 CHECK (vat_percent BETWEEN 0 AND 100), vat_amount numeric(17,0) NOT NULL DEFAULT 0, total numeric(17,0) NOT NULL DEFAULT 0 CHECK (total >= 0),
  rev int NOT NULL DEFAULT 0, hold_docs bigint[] NOT NULL DEFAULT '{}', out_docs bigint[] NOT NULL DEFAULT '{}', -- phiếu xuất kho đang giữ hàng, và đã xuất (bán tại quầy)
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now(), updated_by bigint, updated_at timestamptz, approved_by bigint REFERENCES sys_user(id), approved_at timestamptz,
  done_at timestamptz, cancelled_by bigint, cancelled_at timestamptz, cancel_note varchar(300), CHECK (kind = 'POS' OR customer_id IS NOT NULL)
);
CREATE INDEX ON sl_sale (kind, sale_date);
CREATE INDEX ON sl_sale (customer_id);
CREATE UNIQUE INDEX sl_sale_table ON sl_sale (table_id) WHERE status = 'TICKET';
CREATE TABLE sl_sale_line (
  id bigserial PRIMARY KEY, sale_id bigint NOT NULL REFERENCES sl_sale(id) ON DELETE CASCADE, seq int NOT NULL, sku_id bigint NOT NULL REFERENCES sl_sku(id), name varchar(330) NOT NULL, unit varchar(30) NOT NULL, factor numeric(14,4) NOT NULL DEFAULT 1,
  qty numeric(14,4) NOT NULL CHECK (qty > 0), price numeric(15,2) NOT NULL CHECK (price >= 0), amount numeric(17,0) GENERATED ALWAYS AS (round(qty * price)) STORED, options jsonb NOT NULL DEFAULT '[]', manual boolean NOT NULL DEFAULT false, serials text[] NOT NULL DEFAULT '{}', note varchar(200),
  warranty_months int NOT NULL DEFAULT 0, delivered numeric(14,4) NOT NULL DEFAULT 0, returned numeric(14,4) NOT NULL DEFAULT 0, sent_at timestamptz, made_at timestamptz, made_by bigint, CHECK (delivered BETWEEN 0 AND qty), CHECK (returned BETWEEN 0 AND delivered)
);
CREATE INDEX ON sl_sale_line (sale_id);
CREATE INDEX ON sl_sale_line (sku_id);
CREATE INDEX sl_sale_line_kitchen ON sl_sale_line (sent_at) WHERE made_at IS NULL AND sent_at IS NOT NULL;
CREATE INDEX sl_sale_line_serial ON sl_sale_line USING gin (serials);
CREATE TABLE sl_delivery (
  id bigserial PRIMARY KEY, sale_id bigint NOT NULL REFERENCES sl_sale(id), no int NOT NULL, client_key varchar(60) UNIQUE, deliver_on date NOT NULL, vehicle_plate varchar(20), driver_name varchar(200), note varchar(300), amount numeric(17,0) NOT NULL, doc_ids bigint[] NOT NULL DEFAULT '{}',
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (sale_id, no)
);
CREATE TABLE sl_delivery_line (delivery_id bigint NOT NULL REFERENCES sl_delivery(id) ON DELETE CASCADE, line_id bigint NOT NULL REFERENCES sl_sale_line(id), qty numeric(14,4) NOT NULL CHECK (qty > 0), serials text[] NOT NULL DEFAULT '{}', PRIMARY KEY (delivery_id, line_id));
CREATE TABLE sl_return (
  id bigserial PRIMARY KEY, sale_id bigint NOT NULL REFERENCES sl_sale(id), code varchar(20) UNIQUE NOT NULL, client_key varchar(60) UNIQUE, return_on date NOT NULL, amount numeric(17,0) NOT NULL, restock boolean NOT NULL, doc_ids bigint[] NOT NULL DEFAULT '{}', note varchar(300) NOT NULL,
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sl_return_line (return_id bigint NOT NULL REFERENCES sl_return(id) ON DELETE CASCADE, line_id bigint NOT NULL REFERENCES sl_sale_line(id), qty numeric(14,4) NOT NULL CHECK (qty > 0), serials text[] NOT NULL DEFAULT '{}', PRIMARY KEY (return_id, line_id));
CREATE INDEX ON sl_return (sale_id);
-- Tiền của đơn và hóa đơn; số âm = hoàn tiền. Phần chưa thu nằm ở công nợ.
CREATE TABLE sl_pay (
  id bigserial PRIMARY KEY, sale_id bigint NOT NULL REFERENCES sl_sale(id), client_key varchar(60) UNIQUE, shift_id bigint REFERENCES sl_shift(id), paid_on date NOT NULL, method varchar(5) NOT NULL CHECK (method IN ('CASH','BANK')), amount numeric(17,0) NOT NULL CHECK (amount <> 0), note varchar(300),
  created_by bigint NOT NULL REFERENCES sys_user(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON sl_pay (sale_id);
CREATE INDEX ON sl_pay (shift_id);
CREATE TABLE sl_point (id bigserial PRIMARY KEY, customer_id bigint NOT NULL REFERENCES crm_customer(id), sale_id bigint NOT NULL REFERENCES sl_sale(id), delta int NOT NULL, created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX ON sl_point (customer_id);

-- Phiếu xuất kho sinh từ đơn bán: chỉ màn bán hàng được đổi, kho chỉ xem.
ALTER TABLE wh_doc ADD COLUMN sale_id bigint REFERENCES sl_sale(id);
CREATE INDEX ON wh_doc (sale_id) WHERE sale_id IS NOT NULL;

CREATE OR REPLACE VIEW v_sl_entry AS
SELECT customer_id, out_date AS d, 'ORDER'::text AS kind, id, order_no AS no, total AS debit, 0::numeric AS credit FROM sl_order WHERE cancelled_at IS NULL
UNION ALL SELECT customer_id, received_on, 'RECEIPT', id, receipt_no, 0, amount FROM sl_receipt WHERE cancelled_at IS NULL
UNION ALL SELECT s.customer_id, x.deliver_on, 'DELIVERY', x.id, s.code, x.amount, 0 FROM sl_delivery x JOIN sl_sale s ON s.id = x.sale_id
UNION ALL SELECT customer_id, sale_date, 'POS', id, code, total, 0 FROM sl_sale WHERE kind = 'POS' AND status = 'DONE' AND customer_id IS NOT NULL
UNION ALL SELECT s.customer_id, r.return_on, 'RETURN', r.id, r.code, 0, r.amount FROM sl_return r JOIN sl_sale s ON s.id = r.sale_id WHERE s.customer_id IS NOT NULL
UNION ALL SELECT s.customer_id, p.paid_on, 'PAY', p.id, s.code, GREATEST(-p.amount, 0), GREATEST(p.amount, 0) FROM sl_pay p JOIN sl_sale s ON s.id = p.sale_id WHERE s.customer_id IS NOT NULL;
GRANT SELECT ON sl_shop, sl_table, sl_product, sl_sku, sl_unit, sl_option, sl_part, sl_price_list, sl_price, sl_promo, sl_shift, sl_sale, sl_sale_line, sl_delivery, sl_delivery_line, sl_return, sl_return_line, sl_pay, sl_point TO hrm_ro;

-- +goose Down
CREATE OR REPLACE VIEW v_sl_entry AS
SELECT customer_id, out_date AS d, 'ORDER'::text AS kind, id, order_no AS no, total AS debit, 0::numeric AS credit FROM sl_order WHERE cancelled_at IS NULL
UNION ALL SELECT customer_id, received_on, 'RECEIPT', id, receipt_no, 0, amount FROM sl_receipt WHERE cancelled_at IS NULL;
ALTER TABLE wh_doc DROP COLUMN sale_id;
ALTER TABLE sl_account DROP COLUMN credit_limit, DROP COLUMN price_list_id;
DROP TABLE sl_point, sl_pay, sl_return_line, sl_return, sl_delivery_line, sl_delivery, sl_sale_line, sl_sale, sl_shift, sl_promo, sl_price, sl_price_list, sl_part, sl_option, sl_unit, sl_sku, sl_product, sl_table, sl_shop;
UPDATE sys_module SET name = 'Xuất bán hàng' WHERE code = '20';
DELETE FROM sys_role_feature WHERE feature_code IN ('2003','2004','2005','2006','2007','2008','2009','2010','2011');
DELETE FROM sys_feature WHERE code IN ('2003','2004','2005','2006','2007','2008','2009','2010','2011');
