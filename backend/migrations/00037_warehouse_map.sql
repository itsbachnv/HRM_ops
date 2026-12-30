-- +goose Up
-- 1719 Sơ đồ kho: bản vẽ mặt bằng của một kho (ROOT) hoặc của một khu có vị trí con (AREA). 1 đơn vị = 1 m.
-- Kệ chỉ lưu chỗ đứng và hướng; dài, sâu luôn lấy từ thông số kệ ở wh_unit nên không bao giờ lệch nhau. Chỉ là hình vẽ, không ảnh hưởng tồn.
INSERT INTO sys_feature (code, module_code, name, route, screen_type, sort) VALUES ('1719','17','Sơ đồ kho','/f/1719','CUSTOM',10);
INSERT INTO sys_role_feature (role_id, feature_code, can_view, can_add, can_edit, can_delete, can_approve, can_export, data_scope)
SELECT r.id, '1719', true, g.w, g.w, g.w, g.w, true, 'ALL' FROM (VALUES ('ADMIN',true), ('DISPATCH',true), ('ACCOUNTANT',false)) AS g(role, w) JOIN sys_role r ON r.code = g.role;

CREATE TABLE wh_layout (
  unit_id bigint PRIMARY KEY REFERENCES wh_unit(id) ON DELETE CASCADE,
  rev int NOT NULL DEFAULT 1,                    -- hai người cùng sửa: bản lưu sau phải mở lại, không đè mất bản trước
  places jsonb NOT NULL DEFAULT '[]',            -- [{id,x,y,r,w,h}]: r = kệ đứng dọc; w,h chỉ dùng cho khu
  zones jsonb NOT NULL DEFAULT '[]',             -- [{id,kind,name,color,x,y,w,h}]: phòng, khu vực, nền, cửa dock
  updated_by bigint NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON wh_layout TO hrm_ro;

-- +goose Down
DROP TABLE wh_layout;
DELETE FROM sys_role_feature WHERE feature_code = '1719';
DELETE FROM sys_feature WHERE code = '1719';
