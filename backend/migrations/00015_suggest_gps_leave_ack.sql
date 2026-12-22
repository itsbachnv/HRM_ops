-- +goose Up
-- Bổ sung sau bản đầu (xem mục 17 tài liệu thiết kế):
--  1. Gợi ý nội dung đã nhập cho ô chữ (sys_searchfld.suggest)
--  2. Chấm công kèm vị trí GPS + điểm chấm công có bán kính (1107)
--  3. Quỹ phép năm (tham số), cảnh báo nhân sự (tham số)
--  4. Nhân viên xác nhận / phản hồi phiếu lương
--  5. Danh sách việc con (checklist) trong công việc

-- 1. Gợi ý: NULL = tự quyết (ô chữ tự do, không phải mã/số định danh, không nhạy cảm)
ALTER TABLE sys_searchfld ADD COLUMN suggest boolean;

-- 2. Điểm chấm công GPS
CREATE TABLE att_site (
  id bigserial PRIMARY KEY,
  name varchar(100) NOT NULL,
  address varchar(300),
  lat numeric(9,6) NOT NULL CHECK (lat BETWEEN -90 AND 90),
  lng numeric(9,6) NOT NULL CHECK (lng BETWEEN -180 AND 180),
  radius_m int NOT NULL DEFAULT 200 CHECK (radius_m BETWEEN 20 AND 5000),
  is_active boolean NOT NULL DEFAULT true,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint, updated_at timestamptz, updated_by bigint,
  deleted_at timestamptz, deleted_by bigint
);
ALTER TABLE att_record
  ADD COLUMN in_lat numeric(9,6), ADD COLUMN in_lng numeric(9,6), ADD COLUMN in_acc_m int, ADD COLUMN in_dist_m int,
  ADD COLUMN in_site_id bigint REFERENCES att_site(id), ADD COLUMN in_geo varchar(8) CHECK (in_geo IN ('OK','OUTSIDE','NO_GPS')),
  ADD COLUMN out_lat numeric(9,6), ADD COLUMN out_lng numeric(9,6), ADD COLUMN out_acc_m int, ADD COLUMN out_dist_m int,
  ADD COLUMN out_site_id bigint REFERENCES att_site(id), ADD COLUMN out_geo varchar(8) CHECK (out_geo IN ('OK','OUTSIDE','NO_GPS'));

-- 4. Xác nhận / phản hồi phiếu lương (chỉ khi bảng lương đã khóa)
CREATE TABLE py_payslip_ack (
  id bigserial PRIMARY KEY,
  payroll_line_id bigint NOT NULL UNIQUE REFERENCES py_payroll_line(id) ON DELETE CASCADE,
  employee_id bigint NOT NULL REFERENCES hr_employee(id),
  status varchar(10) NOT NULL CHECK (status IN ('CONFIRMED','FEEDBACK')),
  feedback text CHECK (status = 'CONFIRMED' OR length(btrim(feedback)) > 0),
  reply text, replied_by bigint, replied_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint NOT NULL, updated_at timestamptz
);

-- 5. Checklist trong công việc
CREATE TABLE wk_task_check (
  id bigserial PRIMARY KEY,
  task_id bigint NOT NULL REFERENCES wk_task(id) ON DELETE CASCADE,
  content varchar(300) NOT NULL CHECK (length(btrim(content)) > 0),
  seq int NOT NULL DEFAULT 0,
  done boolean NOT NULL DEFAULT false, done_by bigint, done_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), created_by bigint
);
CREATE INDEX ON wk_task_check (task_id, seq);

GRANT SELECT ON att_site, py_payslip_ack, wk_task_check TO hrm_ro;

-- Tham số mới
INSERT INTO sys_param (code, group_code, name, value, note) VALUES
('ATT_GEO_MODE','ATTEND','Kiểm tra vị trí khi tự chấm công: OFF / WARN / BLOCK','WARN',
 'Chỉ áp dụng khi đã khai báo điểm chấm công (1107). WARN: vẫn ghi nhận nhưng đánh dấu "ngoài vùng"; BLOCK: không cho chấm ngoài vùng'),
('LEAVE_DAYS_PER_YEAR','ATTEND','Số ngày phép năm (đủ 12 tháng)','12','Theo Điều 113 BLLĐ 2019: 12 ngày với công việc bình thường'),
('LEAVE_SENIORITY_YEARS','ATTEND','Thâm niên: cứ đủ N năm được thêm 1 ngày phép','5','Điều 114 BLLĐ 2019; đặt 0 để tắt'),
('HR_ALERT_DAYS','HR','Cảnh báo trước khi hết hạn hợp đồng / giấy tờ (ngày)','30',NULL);

-- Tính năng 1107 + quyền
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES
('1107','11','Điểm chấm công (GPS)','/f/1107','META',7);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1107', true, r.code IN ('ADMIN','HR'), r.code IN ('ADMIN','HR'), r.code IN ('ADMIN','HR'), false, r.code IN ('ADMIN','HR'), 'ALL'
FROM sys_role r WHERE r.code IN ('ADMIN','HR','MANAGER');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, m_title_field, m_sub_fields, m_right_field, soft_delete) VALUES
('1107','1107','Điểm chấm công (GPS)', $$
SELECT id, name, address, lat, lng, radius_m, is_active, note
FROM att_site WHERE deleted_at IS NULL
$$, 'att_site', 'name', 'name', 'address,radius_m', 'is_active', true);
INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, col_span, list_show, list_sortable, filter_show, filter_op,
  form_show, form_required, form_readonly, db_column, default_value) VALUES
('1107','name','Tên điểm','TEXT','TEXT',1,12,true,true,true,'LIKE',true,true,false,'name',NULL),
('1107','address','Địa chỉ','TEXT','TEXT',2,12,true,true,false,'EQ',true,false,false,'address',NULL),
('1107','lat','Vĩ độ (lat)','DECIMAL','NUMBER',3,6,true,false,false,'EQ',true,true,false,'lat',NULL),
('1107','lng','Kinh độ (lng)','DECIMAL','NUMBER',4,6,true,false,false,'EQ',true,true,false,'lng',NULL),
('1107','radius_m','Bán kính (m)','INT','NUMBER',5,6,true,true,false,'EQ',true,true,false,'radius_m','200'),
('1107','is_active','Đang dùng','BOOL','CHECKBOX',6,6,true,true,true,'EQ',true,false,false,'is_active','true'),
('1107','note','Ghi chú','TEXT','TEXTAREA',7,24,false,false,false,'EQ',true,false,false,'note',NULL);

-- +goose Down
DELETE FROM sys_searchfld WHERE search_code = '1107';
DELETE FROM sys_search WHERE code = '1107';
DELETE FROM sys_role_feature WHERE feature_code = '1107';
DELETE FROM sys_feature WHERE code = '1107';
DELETE FROM sys_param WHERE code IN ('ATT_GEO_MODE','LEAVE_DAYS_PER_YEAR','LEAVE_SENIORITY_YEARS','HR_ALERT_DAYS');
DROP TABLE wk_task_check, py_payslip_ack;
ALTER TABLE att_record DROP COLUMN in_lat, DROP COLUMN in_lng, DROP COLUMN in_acc_m, DROP COLUMN in_dist_m, DROP COLUMN in_site_id, DROP COLUMN in_geo,
  DROP COLUMN out_lat, DROP COLUMN out_lng, DROP COLUMN out_acc_m, DROP COLUMN out_dist_m, DROP COLUMN out_site_id, DROP COLUMN out_geo;
DROP TABLE att_site;
ALTER TABLE sys_searchfld DROP COLUMN suggest;
