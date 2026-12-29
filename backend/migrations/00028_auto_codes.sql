-- +goose Up
-- Mã danh mục tự sinh khi bỏ trống: @CODE:<tiền tố>:<số chữ số>. Vẫn gõ tay được, mã cũ giữ nguyên.
UPDATE sys_searchfld f SET form_required = false, default_value = v.def
FROM (VALUES ('1105','@CODE:CA:2'), ('1203','@CODE:PB:2'), ('1204','@CODE:CV:2'), ('1405','@CODE:LH:2'), ('1507','@CODE:CT:3')) AS v(search_code, def)
WHERE f.search_code = v.search_code AND f.field_name = 'code';
UPDATE sys_searchfld SET default_value = '@CODE:NV:4' WHERE search_code = '1201' AND field_name = 'emp_code';

-- +goose Down
UPDATE sys_searchfld SET form_required = true, default_value = NULL WHERE search_code IN ('1105','1203','1204','1405','1507') AND field_name = 'code';
UPDATE sys_searchfld SET default_value = NULL WHERE search_code = '1201' AND field_name = 'emp_code';
