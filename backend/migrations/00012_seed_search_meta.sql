-- +goose Up
-- Hàm tiện ích khai báo trường. opts (jsonb) — khóa nào không có thì lấy mặc định:
--   list(true) width sort(true) filter(false) op(EQ) form(true) req(false) ro(false)
--   col(=field_name; "" = không ghi) def options lk lkv lkt regex sens(false) group span(12)
-- +goose StatementBegin
CREATE FUNCTION meta_fld(p_code text, p_seq int, p_field text, p_label text, p_dtype text, p_ctrl text, o jsonb DEFAULT '{}') RETURNS void AS $$
BEGIN
  INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, group_name, col_span,
    list_show, list_width, list_sortable, filter_show, filter_op, form_show, form_required, form_readonly,
    db_column, default_value, options_json, lookup_search, lookup_value, lookup_text, validate_regex, is_sensitive)
  VALUES (p_code, p_field, p_label, p_dtype, p_ctrl, p_seq, o->>'group', COALESCE((o->>'span')::int, 12),
    COALESCE((o->>'list')::boolean, true), (o->>'width')::int, COALESCE((o->>'sort')::boolean, true),
    COALESCE((o->>'filter')::boolean, false), COALESCE(o->>'op', 'EQ'),
    COALESCE((o->>'form')::boolean, true), COALESCE((o->>'req')::boolean, false), COALESCE((o->>'ro')::boolean, false),
    CASE WHEN o ? 'col' THEN NULLIF(o->>'col', '') ELSE p_field END,
    o->>'def', o->'options', o->>'lk', o->>'lkv', o->>'lkt', o->>'regex', COALESCE((o->>'sens')::boolean, false));
END $$ LANGUAGE plpgsql;
-- +goose StatementEnd

-- ===================== 10 – Hệ thống =====================
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, scope_dept_field,
  m_title_field, m_sub_fields, m_right_field, allow_delete, soft_delete) VALUES
('1001','1001','Người dùng', $$
SELECT u.id, u.username, u.employee_id, e.emp_code || ' – ' || e.full_name AS emp_name, e.dept_id,
       (SELECT string_agg(r.code, ',' ORDER BY r.code) FROM sys_user_role ur JOIN sys_role r ON r.id = ur.role_id
         WHERE ur.user_id = u.id) AS role_codes,
       NULL::text AS password, u.is_active, u.must_change_pw, u.last_login_at
FROM sys_user u LEFT JOIN hr_employee e ON e.id = u.employee_id
$$, 'sys_user', 'username', 'dept_id', 'username', 'emp_name,role_codes', 'is_active', false, false);
SELECT meta_fld('1001',1,'username','Tên đăng nhập','TEXT','TEXT','{"filter":true,"op":"LIKE","req":true,"regex":"^[a-zA-Z0-9._-]{3,50}$"}');
SELECT meta_fld('1001',2,'password','Mật khẩu (để trống = giữ nguyên)','TEXT','PASSWORD','{"list":false,"col":""}');
SELECT meta_fld('1001',3,'employee_id','Nhân viên','INT','LOOKUP','{"list":false,"lk":"1201","lkv":"id","lkt":"emp_label"}');
SELECT meta_fld('1001',4,'emp_name','Nhân viên','TEXT','TEXT','{"form":false,"col":"","filter":true,"op":"LIKE"}');
SELECT meta_fld('1001',5,'role_codes','Vai trò','TEXT','MLOOKUP','{"col":"","lk":"ROLE","lkv":"code","lkt":"name","sort":false}');
SELECT meta_fld('1001',6,'is_active','Đang hoạt động','BOOL','CHECKBOX','{"def":"true","filter":true,"span":6}');
SELECT meta_fld('1001',7,'must_change_pw','Bắt đổi mật khẩu','BOOL','CHECKBOX','{"def":"true","span":6,"list":false}');
SELECT meta_fld('1001',8,'last_login_at','Đăng nhập lần cuối','DATETIME','DATETIME','{"ro":true,"col":""}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, allow_add, allow_edit, allow_delete) VALUES
('ROLE','1002','Vai trò (nguồn lookup)', $$SELECT id, code, name FROM sys_role$$, NULL, 'code', false, false, false);
SELECT meta_fld('ROLE',1,'code','Mã','TEXT','TEXT');
SELECT meta_fld('ROLE',2,'name','Tên','TEXT','TEXT');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, pk_field, default_order, page_size,
  m_title_field, m_sub_fields, m_right_field, allow_delete, soft_delete) VALUES
('1003','1003','Danh mục tính năng', $$
SELECT f.code, f.module_code, m.name AS module_name, f.name, f.route, f.screen_type, f.sort, f.is_active
FROM sys_feature f JOIN sys_module m ON m.code = f.module_code
$$, 'sys_feature', 'code', 'code', 100, 'name', 'module_name,screen_type', 'code', false, false);
SELECT meta_fld('1003',1,'code','Mã','TEXT','TEXT','{"filter":true,"op":"LIKE","req":true,"regex":"^\\d{4}$","width":80}');
SELECT meta_fld('1003',2,'module_code','Phân hệ','TEXT','LOOKUP','{"list":false,"req":true,"lk":"MODULE","lkv":"code","lkt":"name","filter":true}');
SELECT meta_fld('1003',3,'module_name','Phân hệ','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1003',4,'name','Tên tính năng','TEXT','TEXT','{"filter":true,"op":"LIKE","req":true,"span":24}');
SELECT meta_fld('1003',5,'route','Đường dẫn','TEXT','TEXT');
SELECT meta_fld('1003',6,'screen_type','Loại màn','TEXT','SELECT','{"req":true,"def":"META","options":[{"v":"CUSTOM","t":"Màn riêng"},{"v":"META","t":"Meta CRUD"},{"v":"LINK","t":"Liên kết"},{"v":"PERM","t":"Quyền"}]}');
SELECT meta_fld('1003',7,'sort','Thứ tự','INT','NUMBER','{"def":"0","span":6}');
SELECT meta_fld('1003',8,'is_active','Đang dùng','BOOL','CHECKBOX','{"def":"true","span":6,"filter":true}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, pk_field, default_order, allow_add, allow_edit, allow_delete) VALUES
('MODULE','1003','Phân hệ (nguồn lookup)', $$SELECT code, code || ' – ' || name AS name, sort FROM sys_module$$, NULL, 'code', 'sort', false, false, false);
SELECT meta_fld('MODULE',1,'code','Mã','TEXT','TEXT');
SELECT meta_fld('MODULE',2,'name','Tên','TEXT','TEXT');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, pk_field, default_order, page_size,
  m_title_field, m_sub_fields, m_right_field, soft_delete) VALUES
('1005','1005','Tham số hệ thống', $$SELECT code, group_code, name, value, note FROM sys_param$$,
 'sys_param', 'code', 'group_code, code', 100, 'name', 'code', 'value', false);
SELECT meta_fld('1005',1,'code','Mã','TEXT','TEXT','{"filter":true,"op":"LIKE","req":true}');
SELECT meta_fld('1005',2,'group_code','Nhóm','TEXT','SELECT','{"filter":true,"def":"SYSTEM","options":[{"v":"SYSTEM","t":"Hệ thống"},{"v":"PAYROLL","t":"Lương"},{"v":"ATTEND","t":"Chấm công"},{"v":"VEHICLE","t":"Xe hàng"}]}');
SELECT meta_fld('1005',3,'name','Tên','TEXT','TEXT','{"span":24}');
SELECT meta_fld('1005',4,'value','Giá trị','TEXT','TEXT','{"req":true}');
SELECT meta_fld('1005',5,'note','Ghi chú','TEXT','TEXTAREA','{"list":false,"span":24}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, page_size,
  m_title_field, m_sub_fields, m_right_field, allow_add, allow_edit, allow_delete) VALUES
('1006','1006','Nhật ký thao tác', $$
SELECT a.id, a.created_at, a.user_id, u.username, a.feature_code, a.action, a.entity, a.entity_id, a.ip,
       a.old_data::text AS old_data, a.new_data::text AS new_data
FROM sys_audit_log a LEFT JOIN sys_user u ON u.id = a.user_id
$$, NULL, 'id DESC', 50, 'action', 'username,entity,entity_id', 'created_at', false, false, false);
SELECT meta_fld('1006',1,'created_at','Thời gian','DATETIME','DATETIME','{"filter":true,"op":"RANGE","width":170}');
SELECT meta_fld('1006',2,'username','Người dùng','TEXT','TEXT','{"filter":true,"op":"LIKE"}');
SELECT meta_fld('1006',3,'feature_code','Mã TN','TEXT','TEXT','{"filter":true,"width":80}');
SELECT meta_fld('1006',4,'action','Thao tác','TEXT','TEXT','{"filter":true}');
SELECT meta_fld('1006',5,'entity','Đối tượng','TEXT','TEXT');
SELECT meta_fld('1006',6,'entity_id','ID','TEXT','TEXT','{"width":80}');
SELECT meta_fld('1006',7,'ip','IP','TEXT','TEXT','{"list":false}');
SELECT meta_fld('1006',8,'old_data','Dữ liệu cũ','TEXT','TEXTAREA','{"list":false,"span":24}');
SELECT meta_fld('1006',9,'new_data','Dữ liệu mới','TEXT','TEXTAREA','{"list":false,"span":24}');

-- ===================== 11 – Chấm công =====================
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order,
  m_title_field, m_sub_fields, m_right_field) VALUES
('1105','1105','Ca làm việc', $$
SELECT id, code, name, start_time, end_time, break_minutes, work_value, is_night, color,
       code || ' ' || to_char(start_time,'HH24:MI') || '–' || to_char(end_time,'HH24:MI') AS shift_label
FROM wk_shift WHERE deleted_at IS NULL
$$, 'wk_shift', 'code', 'name', 'shift_label', 'work_value');
SELECT meta_fld('1105',1,'code','Mã ca','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE","width":90}');
SELECT meta_fld('1105',2,'name','Tên ca','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE"}');
SELECT meta_fld('1105',3,'start_time','Giờ vào','TEXT','TEXT','{"req":true,"regex":"^([01]\\d|2[0-3]):[0-5]\\d(:00)?$","span":6}');
SELECT meta_fld('1105',4,'end_time','Giờ ra','TEXT','TEXT','{"req":true,"regex":"^([01]\\d|2[0-3]):[0-5]\\d(:00)?$","span":6}');
SELECT meta_fld('1105',5,'break_minutes','Nghỉ giữa ca (phút)','INT','NUMBER','{"def":"60","span":6}');
SELECT meta_fld('1105',6,'work_value','Số công','DECIMAL','NUMBER','{"def":"1","span":6}');
SELECT meta_fld('1105',7,'is_night','Ca đêm','BOOL','CHECKBOX','{"span":6}');
SELECT meta_fld('1105',8,'color','Màu hiển thị','TEXT','TEXT','{"list":false,"span":6}');
SELECT meta_fld('1105',9,'shift_label','Hiển thị','TEXT','TEXT','{"list":false,"form":false,"col":""}');

-- ===================== 12 – Nhân sự =====================
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order,
  scope_emp_field, scope_dept_field, m_title_field, m_sub_fields, m_right_field) VALUES
('1201','1201','Hồ sơ nhân sự', $$
SELECT e.id, e.emp_code, e.full_name, e.emp_code || ' – ' || e.full_name AS emp_label,
       e.gender, e.dob, e.phone, e.email, e.address,
       e.dept_id, d.name AS dept_name, e.position_id, p.name AS position_name,
       e.manager_id, m.full_name AS manager_name, e.emp_type, e.salary_type, e.join_date, e.leave_date, e.status,
       e.id_number, e.id_issue_date, e.id_issue_place, e.bank_account, e.bank_name,
       e.base_salary, e.insurance_salary, e.note
FROM hr_employee e
LEFT JOIN hr_department d ON d.id = e.dept_id
LEFT JOIN hr_position  p ON p.id = e.position_id
LEFT JOIN hr_employee  m ON m.id = e.manager_id
WHERE e.deleted_at IS NULL
$$, 'hr_employee', 'emp_code', 'id', 'dept_id', 'full_name', 'emp_code,dept_name,position_name', 'status');
SELECT meta_fld('1201',1,'emp_code','Mã NV','TEXT','TEXT','{"group":"Thông tin chung","filter":true,"op":"LIKE","regex":"^NV\\d{4}$","width":90}');
SELECT meta_fld('1201',2,'full_name','Họ tên','TEXT','TEXT','{"group":"Thông tin chung","filter":true,"op":"LIKE","req":true}');
SELECT meta_fld('1201',3,'emp_label','Nhân viên','TEXT','TEXT','{"list":false,"form":false,"col":""}');
SELECT meta_fld('1201',4,'gender','Giới tính','TEXT','SELECT','{"group":"Thông tin chung","list":false,"span":6,"options":[{"v":"M","t":"Nam"},{"v":"F","t":"Nữ"}]}');
SELECT meta_fld('1201',5,'dob','Ngày sinh','DATE','DATE','{"group":"Thông tin chung","list":false,"span":6}');
SELECT meta_fld('1201',6,'phone','Điện thoại','TEXT','TEXT','{"group":"Liên hệ","filter":true,"op":"LIKE","regex":"^0\\d{9,10}$"}');
SELECT meta_fld('1201',7,'email','Email','TEXT','TEXT','{"group":"Liên hệ","list":false}');
SELECT meta_fld('1201',8,'address','Địa chỉ','TEXT','TEXTAREA','{"group":"Liên hệ","list":false,"span":24}');
SELECT meta_fld('1201',9,'dept_id','Phòng ban','INT','LOOKUP','{"group":"Công việc","list":false,"filter":true,"req":true,"lk":"1203","lkv":"id","lkt":"name","def":"@MY_DEPT"}');
SELECT meta_fld('1201',10,'dept_name','Phòng ban','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1201',11,'position_id','Chức vụ','INT','LOOKUP','{"group":"Công việc","list":false,"lk":"1204","lkv":"id","lkt":"name"}');
SELECT meta_fld('1201',12,'position_name','Chức vụ','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1201',13,'manager_id','Quản lý trực tiếp','INT','LOOKUP','{"group":"Công việc","list":false,"lk":"1201","lkv":"id","lkt":"emp_label"}');
SELECT meta_fld('1201',14,'emp_type','Loại NV','TEXT','SELECT','{"group":"Công việc","filter":true,"op":"IN","def":"OFFICIAL","req":true,"options":[{"v":"OFFICIAL","t":"Chính thức"},{"v":"SEASONAL","t":"Thời vụ"},{"v":"DAILY","t":"Công nhật"},{"v":"LOADER","t":"Bốc xếp"}]}');
SELECT meta_fld('1201',15,'salary_type','Kiểu lương','TEXT','SELECT','{"group":"Công việc","list":false,"def":"MONTH","req":true,"options":[{"v":"MONTH","t":"Theo tháng"},{"v":"DAY","t":"Theo ngày"}]}');
SELECT meta_fld('1201',16,'join_date','Ngày vào','DATE','DATE','{"group":"Công việc","filter":true,"op":"RANGE","span":6}');
SELECT meta_fld('1201',17,'leave_date','Ngày nghỉ việc','DATE','DATE','{"group":"Công việc","list":false,"span":6}');
SELECT meta_fld('1201',18,'status','Trạng thái','TEXT','SELECT','{"group":"Công việc","filter":true,"def":"ACTIVE","req":true,"options":[{"v":"ACTIVE","t":"Đang làm"},{"v":"LEFT","t":"Nghỉ việc"}]}');
SELECT meta_fld('1201',19,'id_number','Số CCCD','TEXT','TEXT','{"group":"Thông tin nhạy cảm","list":false,"sens":true,"regex":"^\\d{9,12}$"}');
SELECT meta_fld('1201',20,'id_issue_date','Ngày cấp','DATE','DATE','{"group":"Thông tin nhạy cảm","list":false,"sens":true,"span":6}');
SELECT meta_fld('1201',21,'id_issue_place','Nơi cấp','TEXT','TEXT','{"group":"Thông tin nhạy cảm","list":false,"sens":true,"span":6}');
SELECT meta_fld('1201',22,'bank_account','Số tài khoản','TEXT','TEXT','{"group":"Thông tin nhạy cảm","list":false,"sens":true}');
SELECT meta_fld('1201',23,'bank_name','Ngân hàng','TEXT','TEXT','{"group":"Thông tin nhạy cảm","list":false,"sens":true}');
SELECT meta_fld('1201',24,'base_salary','Lương cơ bản / đơn giá ngày','DECIMAL','NUMBER','{"group":"Thông tin nhạy cảm","list":false,"sens":true,"def":"0"}');
SELECT meta_fld('1201',25,'insurance_salary','Lương đóng BH','DECIMAL','NUMBER','{"group":"Thông tin nhạy cảm","list":false,"sens":true,"def":"0"}');
SELECT meta_fld('1201',26,'note','Ghi chú','TEXT','TEXTAREA','{"group":"Khác","list":false,"span":24}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order,
  scope_emp_field, scope_dept_field, m_title_field, m_sub_fields, m_right_field) VALUES
('1202','1202','Hợp đồng lao động', $$
SELECT c.id, c.contract_no, c.employee_id, e.emp_code || ' – ' || e.full_name AS emp_name, e.dept_id,
       c.contract_type, c.start_date, c.end_date, c.salary, c.file_id, c.note
FROM hr_contract c JOIN hr_employee e ON e.id = c.employee_id
WHERE c.deleted_at IS NULL
$$, 'hr_contract', 'start_date DESC', 'employee_id', 'dept_id', 'emp_name', 'contract_no,contract_type', 'end_date');
SELECT meta_fld('1202',1,'contract_no','Số HĐ','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE"}');
SELECT meta_fld('1202',2,'employee_id','Nhân viên','INT','LOOKUP','{"list":false,"req":true,"filter":true,"lk":"1201","lkv":"id","lkt":"emp_label"}');
SELECT meta_fld('1202',3,'emp_name','Nhân viên','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1202',4,'contract_type','Loại HĐ','TEXT','SELECT','{"filter":true,"options":[{"v":"PROBATION","t":"Thử việc"},{"v":"FIXED","t":"Xác định thời hạn"},{"v":"INDEFINITE","t":"Không xác định thời hạn"},{"v":"SEASONAL","t":"Thời vụ"}]}');
SELECT meta_fld('1202',5,'start_date','Từ ngày','DATE','DATE','{"req":true,"filter":true,"op":"RANGE","span":6}');
SELECT meta_fld('1202',6,'end_date','Đến ngày','DATE','DATE','{"span":6}');
SELECT meta_fld('1202',7,'salary','Mức lương','DECIMAL','NUMBER','{"sens":true,"list":false}');
SELECT meta_fld('1202',8,'file_id','File hợp đồng','INT','FILE','{"list":false}');
SELECT meta_fld('1202',9,'note','Ghi chú','TEXT','TEXTAREA','{"list":false,"span":24}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order,
  m_title_field, m_sub_fields, m_right_field) VALUES
('1203','1203','Phòng ban', $$
SELECT d.id, d.code, d.name, d.parent_id, p.name AS parent_name, d.manager_id, m.full_name AS manager_name,
       (SELECT count(*) FROM hr_employee e WHERE e.dept_id = d.id AND e.deleted_at IS NULL AND e.status = 'ACTIVE') AS emp_count
FROM hr_department d
LEFT JOIN hr_department p ON p.id = d.parent_id
LEFT JOIN hr_employee m ON m.id = d.manager_id
WHERE d.deleted_at IS NULL
$$, 'hr_department', 'code', 'name', 'code,parent_name', 'emp_count');
SELECT meta_fld('1203',1,'code','Mã','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE","width":100}');
SELECT meta_fld('1203',2,'name','Tên phòng ban','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE"}');
SELECT meta_fld('1203',3,'parent_id','Thuộc phòng ban','INT','LOOKUP','{"list":false,"lk":"1203","lkv":"id","lkt":"name"}');
SELECT meta_fld('1203',4,'parent_name','Thuộc','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1203',5,'manager_id','Trưởng phòng','INT','LOOKUP','{"list":false,"lk":"1201","lkv":"id","lkt":"emp_label"}');
SELECT meta_fld('1203',6,'manager_name','Trưởng phòng','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1203',7,'emp_count','Số NV','INT','NUMBER','{"form":false,"col":"","width":80}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, m_title_field, m_sub_fields) VALUES
('1204','1204','Chức vụ', $$SELECT id, code, name FROM hr_position WHERE deleted_at IS NULL$$, 'hr_position', 'code', 'name', 'code');
SELECT meta_fld('1204',1,'code','Mã','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE","width":100}');
SELECT meta_fld('1204',2,'name','Tên chức vụ','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE"}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order,
  scope_emp_field, scope_dept_field, m_title_field, m_sub_fields, m_right_field) VALUES
('1206','1206','Giấy tờ nhân sự', $$
SELECT g.id, g.employee_id, e.emp_code || ' – ' || e.full_name AS emp_name, e.dept_id, g.doc_type, g.doc_no,
       g.file_id, g.expiry_date,
       CASE WHEN g.expiry_date IS NULL THEN 'OK'
            WHEN g.expiry_date < current_date THEN 'EXPIRED'
            WHEN g.expiry_date < current_date + 30 THEN 'SOON' ELSE 'OK' END AS expiry_status,
       g.note
FROM hr_document g JOIN hr_employee e ON e.id = g.employee_id
WHERE g.deleted_at IS NULL
$$, 'hr_document', 'expiry_date NULLS LAST', 'employee_id', 'dept_id', 'emp_name', 'doc_type,doc_no', 'expiry_date');
SELECT meta_fld('1206',1,'employee_id','Nhân viên','INT','LOOKUP','{"list":false,"req":true,"filter":true,"lk":"1201","lkv":"id","lkt":"emp_label"}');
SELECT meta_fld('1206',2,'emp_name','Nhân viên','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1206',3,'doc_type','Loại giấy tờ','TEXT','SELECT','{"req":true,"filter":true,"options":[{"v":"CCCD","t":"CCCD"},{"v":"GPLX","t":"Giấy phép lái xe"},{"v":"HEALTH","t":"Giấy khám sức khỏe"},{"v":"DEGREE","t":"Bằng cấp"},{"v":"OTHER","t":"Khác"}]}');
SELECT meta_fld('1206',4,'doc_no','Số giấy tờ','TEXT','TEXT','{"sens":true}');
SELECT meta_fld('1206',5,'expiry_date','Ngày hết hạn','DATE','DATE','{"filter":true,"op":"RANGE"}');
SELECT meta_fld('1206',6,'expiry_status','Tình trạng','TEXT','SELECT','{"form":false,"col":"","filter":true,"options":[{"v":"OK","t":"Còn hạn"},{"v":"SOON","t":"Sắp hết hạn"},{"v":"EXPIRED","t":"Hết hạn"}]}');
SELECT meta_fld('1206',7,'file_id','File đính kèm','INT','FILE','{"list":false}');
SELECT meta_fld('1206',8,'note','Ghi chú','TEXT','TEXTAREA','{"list":false,"span":24}');

-- ===================== 14 – Bốc xếp =====================
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, m_title_field, m_sub_fields) VALUES
('1405','1405','Loại hàng', $$SELECT id, code, name FROM ld_cargo_type WHERE deleted_at IS NULL$$, 'ld_cargo_type', 'code', 'name', 'code');
SELECT meta_fld('1405',1,'code','Mã','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE","width":120}');
SELECT meta_fld('1405',2,'name','Tên loại hàng','TEXT','TEXT','{"req":true,"filter":true,"op":"LIKE"}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, m_title_field, m_sub_fields, m_right_field) VALUES
('1402','1402','Đơn giá bốc xếp', $$
SELECT r.id, r.cargo_type_id, c.name AS cargo_name, r.direction, r.unit, r.unit_price, r.effective_from, r.effective_to
FROM ld_rate r JOIN ld_cargo_type c ON c.id = r.cargo_type_id
WHERE r.deleted_at IS NULL
$$, 'ld_rate', 'cargo_name, direction, effective_from DESC', 'cargo_name', 'direction,unit,effective_from', 'unit_price');
SELECT meta_fld('1402',1,'cargo_type_id','Loại hàng','INT','LOOKUP','{"list":false,"req":true,"filter":true,"lk":"1405","lkv":"id","lkt":"name"}');
SELECT meta_fld('1402',2,'cargo_name','Loại hàng','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1402',3,'direction','Chiều','TEXT','SELECT','{"req":true,"filter":true,"span":6,"options":[{"v":"IN","t":"Nhập (xuống hàng)"},{"v":"OUT","t":"Xuất (bốc lên)"}]}');
SELECT meta_fld('1402',4,'unit','Đơn vị','TEXT','SELECT','{"req":true,"filter":true,"span":6,"options":[{"v":"TON","t":"Tấn"},{"v":"PACKAGE","t":"Kiện"},{"v":"TRIP","t":"Chuyến"}]}');
SELECT meta_fld('1402',5,'unit_price','Đơn giá (đ)','DECIMAL','NUMBER','{"req":true}');
SELECT meta_fld('1402',6,'effective_from','Hiệu lực từ','DATE','DATE','{"req":true,"def":"@TODAY","span":6}');
SELECT meta_fld('1402',7,'effective_to','Đến','DATE','DATE','{"span":6}');

-- ===================== 15 – Kiểm kê xe hàng =====================
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order,
  m_title_field, m_sub_fields, m_right_field, allow_add, allow_edit, allow_delete) VALUES
('1503','1503','Danh sách xe hàng', $$
SELECT t.id, t.ticket_no, t.weigh_time, t.weigh_time::date AS weigh_date, t.vehicle_plate, t.driver_name, t.customer, t.goods_name,
       t.net_kg, t.unit_price, t.amount, t.status, l.trip_no, t.wms_doc_no
FROM vt_ticket t LEFT JOIN ld_trip l ON l.id = t.ld_trip_id
WHERE t.deleted_at IS NULL
$$, NULL, 'weigh_time DESC NULLS LAST', 'vehicle_plate', 'ticket_no,goods_name,weigh_time', 'amount', false, false, false);
SELECT meta_fld('1503',1,'ticket_no','Mã phiếu cân','TEXT','TEXT','{"filter":true,"op":"LIKE"}');
SELECT meta_fld('1503',2,'weigh_time','Giờ cân','DATETIME','DATETIME','{"width":160}');
SELECT meta_fld('1503',3,'weigh_date','Ngày cân','DATE','DATE','{"list":false,"filter":true,"op":"RANGE"}');
SELECT meta_fld('1503',4,'vehicle_plate','Biển số','TEXT','TEXT','{"filter":true,"op":"LIKE"}');
SELECT meta_fld('1503',5,'driver_name','Lái xe','TEXT','TEXT');
SELECT meta_fld('1503',6,'customer','Khách hàng','TEXT','TEXT','{"filter":true,"op":"LIKE"}');
SELECT meta_fld('1503',7,'goods_name','Hàng hóa','TEXT','TEXT','{"filter":true,"op":"LIKE"}');
SELECT meta_fld('1503',8,'net_kg','KL hàng (kg)','DECIMAL','NUMBER');
SELECT meta_fld('1503',9,'unit_price','Đơn giá','DECIMAL','NUMBER','{"list":false}');
SELECT meta_fld('1503',10,'amount','Thành tiền','DECIMAL','NUMBER');
SELECT meta_fld('1503',11,'status','Trạng thái','TEXT','SELECT','{"filter":true,"options":[{"v":"REVIEW","t":"Chờ soát"},{"v":"CONFIRMED","t":"Đã xác nhận"},{"v":"REJECTED","t":"Từ chối"}]}');
SELECT meta_fld('1503',12,'trip_no','Chuyến BX','TEXT','TEXT');
SELECT meta_fld('1503',13,'wms_doc_no','Số phiếu kho','TEXT','TEXT','{"list":false}');

-- ===================== 16 – Lương =====================
INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, pk_field, default_order,
  m_title_field, m_sub_fields, m_right_field, allow_add, allow_delete, soft_delete) VALUES
('1601','1601','Tham số lương', $$SELECT code, name, value, note FROM sys_param WHERE group_code = 'PAYROLL'$$,
 'sys_param', 'code', 'code', 'name', 'code', 'value', false, false, false);
SELECT meta_fld('1601',1,'code','Mã','TEXT','TEXT','{"ro":true}');
SELECT meta_fld('1601',2,'name','Ý nghĩa','TEXT','TEXT','{"ro":true,"span":24}');
SELECT meta_fld('1601',3,'value','Giá trị','TEXT','TEXT','{"req":true}');
SELECT meta_fld('1601',4,'note','Ghi chú','TEXT','TEXTAREA','{"span":24}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, seq,
  scope_emp_field, scope_dept_field, m_title_field, m_sub_fields, m_right_field) VALUES
('1602','1602','Phụ cấp cố định', $$
SELECT a.id, a.employee_id, e.emp_code || ' – ' || e.full_name AS emp_name, e.dept_id, a.type, a.amount,
       a.from_period, a.to_period, a.note
FROM py_allowance a JOIN hr_employee e ON e.id = a.employee_id
WHERE a.deleted_at IS NULL
$$, 'py_allowance', 'from_period DESC', 1, 'employee_id', 'dept_id', 'emp_name', 'type,from_period', 'amount');
SELECT meta_fld('1602',1,'employee_id','Nhân viên','INT','LOOKUP','{"list":false,"req":true,"filter":true,"lk":"1201","lkv":"id","lkt":"emp_label"}');
SELECT meta_fld('1602',2,'emp_name','Nhân viên','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1602',3,'type','Loại phụ cấp','TEXT','SELECT','{"req":true,"filter":true,"options":[{"v":"LUNCH","t":"Ăn trưa"},{"v":"PHONE","t":"Điện thoại"},{"v":"FUEL","t":"Xăng xe"},{"v":"RESPONSIBILITY","t":"Trách nhiệm"},{"v":"OTHER","t":"Khác"}]}');
SELECT meta_fld('1602',4,'amount','Số tiền / tháng','DECIMAL','NUMBER','{"req":true}');
SELECT meta_fld('1602',5,'from_period','Từ kỳ (YYYY-MM)','TEXT','TEXT','{"req":true,"regex":"^\\d{4}-\\d{2}$","span":6}');
SELECT meta_fld('1602',6,'to_period','Đến kỳ','TEXT','TEXT','{"regex":"^\\d{4}-\\d{2}$","span":6}');
SELECT meta_fld('1602',7,'note','Ghi chú','TEXT','TEXTAREA','{"list":false,"span":24}');

INSERT INTO sys_search (code, feature_code, title, sql_text, base_table, default_order, seq,
  scope_emp_field, scope_dept_field, m_title_field, m_sub_fields, m_right_field) VALUES
('1602D','1602','Tạm ứng & khấu trừ', $$
SELECT k.id, k.employee_id, e.emp_code || ' – ' || e.full_name AS emp_name, e.dept_id, k.period, k.type, k.amount, k.note
FROM py_deduction k JOIN hr_employee e ON e.id = k.employee_id
WHERE k.deleted_at IS NULL
$$, 'py_deduction', 'period DESC', 2, 'employee_id', 'dept_id', 'emp_name', 'type,period', 'amount');
SELECT meta_fld('1602D',1,'employee_id','Nhân viên','INT','LOOKUP','{"list":false,"req":true,"filter":true,"lk":"1201","lkv":"id","lkt":"emp_label"}');
SELECT meta_fld('1602D',2,'emp_name','Nhân viên','TEXT','TEXT','{"form":false,"col":""}');
SELECT meta_fld('1602D',3,'period','Kỳ (YYYY-MM)','TEXT','TEXT','{"req":true,"filter":true,"regex":"^\\d{4}-\\d{2}$"}');
SELECT meta_fld('1602D',4,'type','Loại','TEXT','SELECT','{"req":true,"filter":true,"options":[{"v":"ADVANCE","t":"Tạm ứng"},{"v":"OTHER","t":"Khấu trừ khác"}]}');
SELECT meta_fld('1602D',5,'amount','Số tiền','DECIMAL','NUMBER','{"req":true}');
SELECT meta_fld('1602D',6,'note','Ghi chú','TEXT','TEXTAREA','{"list":false,"span":24}');

DROP FUNCTION meta_fld(text, int, text, text, text, text, jsonb);

-- +goose Down
DELETE FROM sys_searchfld; DELETE FROM sys_search;
