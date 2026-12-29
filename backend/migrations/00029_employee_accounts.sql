-- +goose Up
-- 1201: hiện tên đăng nhập của nhân viên (tài khoản tự tạo cùng hồ sơ)
UPDATE sys_search SET sql_text = replace(sql_text, 'e.base_salary, e.insurance_salary, e.note',
  'e.base_salary, e.insurance_salary, e.note,
       (SELECT string_agg(u.username, '', '' ORDER BY u.id) FROM sys_user u WHERE u.employee_id = e.id) AS username')
WHERE code = '1201';
INSERT INTO sys_searchfld (search_code, field_name, label, data_type, ctrl_type, seq, list_show, list_sortable, form_show, form_readonly, db_column)
VALUES ('1201','username','Tài khoản','TEXT','TEXT',27,true,true,false,true,NULL);

-- +goose Down
DELETE FROM sys_searchfld WHERE search_code = '1201' AND field_name = 'username';
UPDATE sys_search SET sql_text = replace(sql_text, 'e.base_salary, e.insurance_salary, e.note,
       (SELECT string_agg(u.username, '', '' ORDER BY u.id) FROM sys_user u WHERE u.employee_id = e.id) AS username',
  'e.base_salary, e.insurance_salary, e.note')
WHERE code = '1201';
