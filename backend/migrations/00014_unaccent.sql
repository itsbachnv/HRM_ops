-- +goose Up
-- Tìm kiếm không dấu cho Meta CRUD (LIKE). Nếu không có quyền tạo extension thì dùng lower() thay thế.
-- +goose StatementBegin
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS unaccent;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'Không tạo được extension unaccent: %', SQLERRM;
  END;
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'unaccent') THEN
    EXECUTE $f$CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
      AS 'SELECT lower(public.unaccent(''public.unaccent'', replace(replace($1, ''đ'', ''d''), ''Đ'', ''D'')))'$f$;
  ELSE
    EXECUTE $f$CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
      AS 'SELECT lower($1)'$f$;
  END IF;
END $$;
-- +goose StatementEnd
GRANT EXECUTE ON FUNCTION f_unaccent(text) TO hrm_ro;

-- +goose Down
DROP FUNCTION IF EXISTS f_unaccent(text);
