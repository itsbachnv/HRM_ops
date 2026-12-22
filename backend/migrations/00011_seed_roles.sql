-- +goose Up
INSERT INTO sys_role (code, name) VALUES
('ADMIN','Quản trị hệ thống'),('HR','Nhân sự'),('MANAGER','Quản lý / tổ trưởng'),
('ACCOUNTANT','Kế toán'),('DISPATCH','Điều phối / thủ kho'),('EMPLOYEE','Nhân viên');

-- Hàm tiện ích cấp quyền: perms là chuỗi ký hiệu VAEDPX
-- +goose StatementBegin
CREATE FUNCTION pg_temp_grant(p_role text, p_codes text[], p_perms text, p_scope text) RETURNS void AS $$
  INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
  SELECT r.id, f.code, p_perms LIKE '%V%', p_perms LIKE '%A%', p_perms LIKE '%E%', p_perms LIKE '%D%',
         p_perms LIKE '%P%', p_perms LIKE '%X%', p_scope
  FROM sys_role r CROSS JOIN sys_feature f
  WHERE r.code = p_role AND f.code = ANY(p_codes)
  ON CONFLICT (role_id, feature_code) DO UPDATE SET
    can_view = EXCLUDED.can_view, can_add = EXCLUDED.can_add, can_edit = EXCLUDED.can_edit,
    can_delete = EXCLUDED.can_delete, can_approve = EXCLUDED.can_approve, can_export = EXCLUDED.can_export,
    data_scope = EXCLUDED.data_scope;
$$ LANGUAGE sql;
-- +goose StatementEnd

SELECT pg_temp_grant('ADMIN', ARRAY(SELECT code FROM sys_feature), 'VAEDPX', 'ALL');

SELECT pg_temp_grant('HR', ARRAY['1201','1202','1203','1204','1205','1206'], 'VAEDPX', 'ALL');
SELECT pg_temp_grant('HR', ARRAY['1101','1102','1103','1104','1105','1106'], 'VAEDPX', 'ALL');
SELECT pg_temp_grant('HR', ARRAY['1301','1302','1303','1304'], 'VAEDX', 'ALL');
SELECT pg_temp_grant('HR', ARRAY['1601','1602'], 'VE', 'ALL');

SELECT pg_temp_grant('MANAGER', ARRAY['1101'], 'VAE', 'DEPT');
SELECT pg_temp_grant('MANAGER', ARRAY['1102'], 'VA', 'DEPT');
SELECT pg_temp_grant('MANAGER', ARRAY['1103'], 'VP', 'DEPT');
SELECT pg_temp_grant('MANAGER', ARRAY['1104'], 'VX', 'DEPT');
SELECT pg_temp_grant('MANAGER', ARRAY['1301','1302','1303','1304'], 'VAED', 'DEPT');
SELECT pg_temp_grant('MANAGER', ARRAY['1401'], 'VAE', 'DEPT');
SELECT pg_temp_grant('MANAGER', ARRAY['1604'], 'V', 'SELF');

SELECT pg_temp_grant('ACCOUNTANT', ARRAY['1401','1402','1403','1404','1405'], 'VAEDPX', 'ALL');
SELECT pg_temp_grant('ACCOUNTANT', ARRAY['1501','1502','1503','1504'], 'VPX', 'ALL');
SELECT pg_temp_grant('ACCOUNTANT', ARRAY['1601','1602','1603','1604'], 'VAEDPX', 'ALL');
SELECT pg_temp_grant('ACCOUNTANT', ARRAY['1104'], 'VX', 'ALL');
SELECT pg_temp_grant('ACCOUNTANT', ARRAY['1205'], 'V', 'ALL');

SELECT pg_temp_grant('DISPATCH', ARRAY['1401','1402','1405'], 'VAEP', 'ALL');
SELECT pg_temp_grant('DISPATCH', ARRAY['1501','1502','1503','1504'], 'VAEPX', 'ALL');
SELECT pg_temp_grant('DISPATCH', ARRAY['1701','1702'], 'V', 'ALL');

SELECT pg_temp_grant('EMPLOYEE', ARRAY['1101'], 'VA', 'SELF');
SELECT pg_temp_grant('EMPLOYEE', ARRAY['1102'], 'VA', 'SELF');
SELECT pg_temp_grant('EMPLOYEE', ARRAY['1301','1303','1604'], 'V', 'SELF');

DROP FUNCTION pg_temp_grant(text, text[], text, text);
-- Tài khoản admin được tạo khi app khởi động lần đầu (ADMIN_PASSWORD trong .env, bắt đổi mật khẩu lần đầu).

-- +goose Down
DELETE FROM sys_role_feature; DELETE FROM sys_role;
