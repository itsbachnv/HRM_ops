-- +goose Up
CREATE TABLE sys_search (
  code            varchar(20) PRIMARY KEY,
  feature_code    varchar(4)  NOT NULL REFERENCES sys_feature(code),
  title           varchar(200) NOT NULL,
  sql_text        text        NOT NULL,
  base_table      varchar(63),
  pk_field        varchar(63) NOT NULL DEFAULT 'id',
  default_order   varchar(200) DEFAULT 'id DESC',
  page_size       int         NOT NULL DEFAULT 50,
  scope_emp_field varchar(63),
  scope_dept_field varchar(63),
  m_title_field   varchar(63),
  m_sub_fields    varchar(300),
  m_right_field   varchar(63),
  allow_add       boolean NOT NULL DEFAULT true,
  allow_edit      boolean NOT NULL DEFAULT true,
  allow_delete    boolean NOT NULL DEFAULT true,
  soft_delete     boolean NOT NULL DEFAULT true,
  seq             int NOT NULL DEFAULT 0,          -- thứ tự tab khi 1 tính năng có nhiều SEARCH
  note            text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      bigint
);
CREATE TABLE sys_searchfld (
  id             bigserial PRIMARY KEY,
  search_code    varchar(20) NOT NULL REFERENCES sys_search(code) ON DELETE CASCADE,
  field_name     varchar(63) NOT NULL,
  label          varchar(200) NOT NULL,
  data_type      varchar(10) NOT NULL DEFAULT 'TEXT' CHECK (data_type IN ('TEXT','INT','DECIMAL','DATE','DATETIME','BOOL')),
  ctrl_type      varchar(12) NOT NULL DEFAULT 'TEXT' CHECK (ctrl_type IN ('TEXT','TEXTAREA','NUMBER','DATE','DATETIME','SELECT','LOOKUP','MLOOKUP','CHECKBOX','FILE','PASSWORD')),
  seq            int NOT NULL DEFAULT 0,
  group_name     varchar(100),
  col_span       int NOT NULL DEFAULT 12,
  list_show      boolean NOT NULL DEFAULT true,
  list_width     int,
  list_sortable  boolean NOT NULL DEFAULT true,
  filter_show    boolean NOT NULL DEFAULT false,
  filter_op      varchar(8)  DEFAULT 'EQ' CHECK (filter_op IN ('EQ','LIKE','RANGE','IN')),
  form_show      boolean NOT NULL DEFAULT true,
  form_required  boolean NOT NULL DEFAULT false,
  form_readonly  boolean NOT NULL DEFAULT false,
  db_column      varchar(63),
  default_value  varchar(200),
  options_json   jsonb,
  lookup_search  varchar(20),
  lookup_value   varchar(63),
  lookup_text    varchar(63),
  validate_regex varchar(200),
  is_sensitive   boolean NOT NULL DEFAULT false,
  UNIQUE (search_code, field_name)
);

-- +goose Down
DROP TABLE sys_searchfld, sys_search;
