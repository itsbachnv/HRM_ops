-- +goose Up
-- Mẫu nội dung gợi ý (template) sửa được trên giao diện — màn 1007.
-- Khóa ô nhập:
--   * màn tự viết: khóa cố định trong code (internal/suggest Registry), liệt kê ở sys_suggest_key
--   * màn Meta CRUD: 'meta:<SEARCH>.<trường>' (tự sinh từ sys_searchfld)
CREATE TABLE sys_suggest_key (
  key varchar(80) PRIMARY KEY,
  label varchar(200) NOT NULL,
  feature_code varchar(4) REFERENCES sys_feature(code)
);
INSERT INTO sys_suggest_key (key, label, feature_code) VALUES
('task.title','Giao việc › Tiêu đề','1302'),
('task.description','Giao việc › Mô tả','1302'),
('task.check','Công việc › Mục checklist','1303'),
('task.comment','Công việc › Bình luận / báo cáo tiến độ','1303'),
('adj.reason','Chấm công bù › Lý do','1102'),
('adj.reject','Duyệt chấm công bù › Lý do từ chối','1103'),
('att.note','Điểm danh › Ghi chú','1101'),
('trip.note','Chuyến bốc xếp › Ghi chú','1401'),
('trip.driver','Chuyến bốc xếp › Tài xế','1401'),
('trip.plate','Chuyến bốc xếp › Biển số','1401'),
('trip.override','Chuyến bốc xếp › Lý do ghi đè đơn giá','1401'),
('pay.note','Chi trả bốc xếp › Ghi chú phiếu chi','1404'),
('vt.customer','Phiếu cân › Khách hàng','1502'),
('vt.goods','Phiếu cân › Tên hàng','1502'),
('vt.driver','Phiếu cân › Tài xế','1502'),
('vt.note','Phiếu cân › Ghi chú / lý do từ chối','1502'),
('payslip.feedback','Phiếu lương › Phản hồi của nhân viên','1604');

CREATE TABLE sys_text_template (
  id bigserial PRIMARY KEY,
  suggest_key varchar(80) NOT NULL,
  content text NOT NULL CHECK (length(btrim(content)) > 0),
  seq int NOT NULL DEFAULT 10,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint
);
CREATE INDEX ON sys_text_template (suggest_key, seq) WHERE deleted_at IS NULL;

INSERT INTO sys_text_template (suggest_key, content, seq)
SELECT k, c, row_number() OVER (PARTITION BY k ORDER BY o) * 10
FROM (VALUES
 ('task.comment','Đã nhận việc',1),('task.comment','Đang xử lý',2),('task.comment','Đã hoàn thành, nhờ kiểm tra lại',3),
 ('task.comment','Cần hỗ trợ thêm',4),('task.comment','Bị vướng, chưa làm tiếp được',5),
 ('adj.reason','Quên chấm công vào ca',1),('adj.reason','Quên chấm công ra ca',2),('adj.reason','Đi công tác bên ngoài',3),
 ('adj.reason','Điện thoại lỗi, không chấm được',4),('adj.reason','Nghỉ phép đã báo quản lý',5),('adj.reason','Làm thêm giờ theo yêu cầu',6),
 ('adj.reject','Không đúng thực tế',1),('adj.reject','Thiếu minh chứng',2),('adj.reject','Đã có chấm công ngày này',3),
 ('att.note','Đi muộn',1),('att.note','Về sớm',2),('att.note','Nghỉ có phép',3),('att.note','Nghỉ không phép',4),('att.note','Đi công tác',5),('att.note','Ốm',6),
 ('trip.override','Hàng khó bốc, cộng thêm',1),('trip.override','Giá thỏa thuận với khách',2),('trip.override','Hàng nhẹ, giảm giá',3),
 ('pay.note','Chi tiền mặt bốc xếp',1),
 ('vt.note','Ảnh mờ, không đọc được',1),('vt.note','Phiếu trùng',2),('vt.note','Không phải phiếu cân',3),
 ('payslip.feedback','Sai số công',1),('payslip.feedback','Thiếu phụ cấp',2),('payslip.feedback','Thiếu tiền bốc xếp',3),('payslip.feedback','Sai khoản khấu trừ',4),
 ('meta:1202.note','Ký mới',1),('meta:1202.note','Gia hạn hợp đồng',2),
 ('meta:1602.note','Phụ cấp xăng xe',1),('meta:1602.note','Phụ cấp điện thoại',2),('meta:1602.note','Phụ cấp ăn trưa',3),
 ('meta:1602D.note','Tạm ứng lương giữa tháng',1)
) v(k, c, o);

-- Nguồn tra cứu "ô nhập" cho màn 1007 (màn tự viết + mọi ô chữ của Meta CRUD)
CREATE VIEW v_suggest_key AS
SELECT key, label, feature_code FROM sys_suggest_key
UNION ALL
SELECT 'meta:' || f.search_code || '.' || f.field_name, s.title || ' › ' || f.label, s.feature_code
FROM sys_searchfld f JOIN sys_search s ON s.code = f.search_code
WHERE f.data_type = 'TEXT' AND f.ctrl_type IN ('TEXT','TEXTAREA') AND NOT f.is_sensitive;

GRANT SELECT ON sys_suggest_key, sys_text_template, v_suggest_key TO hrm_ro;

INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1007','10','Mẫu nội dung gợi ý','/f/1007','META',7);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1007', true, true, true, true, false, true, 'ALL' FROM sys_role r WHERE r.code IN ('ADMIN','HR');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, allow_add, allow_edit, allow_delete) VALUES
('SGKEY','1007','Ô nhập có gợi ý (nguồn lookup)', $$SELECT key, label FROM v_suggest_key$$, NULL, 'label', false, false, false);
INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, col_span, list_show, list_sortable, filter_show, filter_op, form_show, form_required, form_readonly, db_column) VALUES
('SGKEY','key','Khóa','TEXT','TEXT',1,12,true,true,false,'EQ',true,false,true,NULL),
('SGKEY','label','Ô nhập','TEXT','TEXT',2,12,true,true,true,'LIKE',true,false,true,NULL);

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, m_title_field, m_sub_fields, m_right_field, soft_delete) VALUES
('1007','1007','Mẫu nội dung gợi ý', $$
SELECT t.id, t.suggest_key, k.label AS key_label, t.content, t.seq, t.is_active
FROM sys_text_template t LEFT JOIN v_suggest_key k ON k.key = t.suggest_key
WHERE t.deleted_at IS NULL
$$, 'sys_text_template', 'key_label, seq', 'content', 'key_label', 'is_active', true);
INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, col_span, list_show, list_sortable, filter_show, filter_op,
  form_show, form_required, form_readonly, db_column, default_value, lookup_search, lookup_value, lookup_text, suggest) VALUES
('1007','suggest_key','Ô nhập','TEXT','LOOKUP',1,24,false,false,false,'EQ',true,true,false,'suggest_key',NULL,'SGKEY','key','label',NULL),
('1007','key_label','Ô nhập','TEXT','TEXT',2,12,true,true,true,'LIKE',false,false,true,NULL,NULL,NULL,NULL,NULL,NULL),
('1007','content','Nội dung mẫu','TEXT','TEXTAREA',3,24,true,true,true,'LIKE',true,true,false,'content',NULL,NULL,NULL,NULL,false),
('1007','seq','Thứ tự','INT','NUMBER',4,6,true,true,false,'EQ',true,false,false,'seq','10',NULL,NULL,NULL,NULL),
('1007','is_active','Đang dùng','BOOL','CHECKBOX',5,6,true,true,true,'EQ',true,false,false,'is_active','true',NULL,NULL,NULL,NULL);

-- +goose Down
DELETE FROM sys_searchfld WHERE search_code IN ('1007','SGKEY');
DELETE FROM sys_search WHERE code IN ('1007','SGKEY');
DELETE FROM sys_role_feature WHERE feature_code = '1007';
DELETE FROM sys_feature WHERE code = '1007';
DROP VIEW v_suggest_key;
DROP TABLE sys_text_template, sys_suggest_key;
