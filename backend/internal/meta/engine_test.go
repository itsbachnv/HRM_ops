package meta

import (
	"encoding/json"
	"testing"
)

func TestValidateSQL(t *testing.T) {
	ok := []string{
		"SELECT id, name FROM hr_department",
		"  select e.* from hr_employee e where e.full_name like '%;%'", // ; trong chuỗi được phép
		"WITH x AS (SELECT 1 AS id) SELECT * FROM x",
		"SELECT 'drop table' AS note FROM sys_param",
	}
	for _, s := range ok {
		if err := ValidateSQL(s); err != nil {
			t.Errorf("phải hợp lệ: %q (%v)", s, err)
		}
	}
	bad := []string{
		"", "UPDATE sys_user SET is_active = false",
		"SELECT 1; DROP TABLE sys_user",
		"SELECT 1 -- comment",
		"SELECT 1 /* x */",
		"SELECT $$x$$",
		"WITH d AS (DELETE FROM sys_user RETURNING *) SELECT * FROM d",
		"SELECT * FROM sys_user FOR UPDATE",
		"SELECT pg_sleep(10)",
		"SELECT * INTO hack FROM sys_user",
	}
	for _, s := range bad {
		if err := ValidateSQL(s); err == nil {
			t.Errorf("phải bị chặn: %q", s)
		}
	}
}

func TestConvertImport(t *testing.T) {
	sel := &Field{Label: "Loại", CtrlType: "SELECT", DataType: "TEXT", OptionsJSON: json.RawMessage(`[{"v":"OFFICIAL","t":"Chính thức"},{"v":"LOADER","t":"Bốc xếp"}]`)}
	if v, err := convertImport(sel, "bốc xếp", nil); err != nil || v != "LOADER" {
		t.Errorf("SELECT theo nhãn: %v %v", v, err)
	}
	if _, err := convertImport(sel, "abc", nil); err == nil {
		t.Error("SELECT sai phải lỗi")
	}
	lk := &Field{Label: "Phòng", CtrlType: "LOOKUP", DataType: "INT"}
	if v, err := convertImport(lk, "Kho Vận", map[string]string{"kho vận": "1"}); err != nil || v != "1" {
		t.Errorf("LOOKUP: %v %v", v, err)
	}
	d := &Field{Label: "Ngày", CtrlType: "DATE", DataType: "DATE"}
	for in, want := range map[string]string{"05/01/2026": "2026-01-05", "2026-01-05": "2026-01-05", "46027": "2026-01-05"} {
		if v, err := convertImport(d, in, nil); err != nil || v != want {
			t.Errorf("DATE %q → %v %v, want %s", in, v, err, want)
		}
	}
	n := &Field{Label: "Lương", CtrlType: "NUMBER", DataType: "DECIMAL"}
	for in, want := range map[string]string{"8.000.000": "8000000", "8,000,000": "8000000", "12.5": "12.5", "300.000": "300000"} {
		if v, err := convertImport(n, in, nil); err != nil || v != want {
			t.Errorf("NUMBER %q → %v %v, want %s", in, v, err, want)
		}
	}
	cb := &Field{CtrlType: "CHECKBOX", DataType: "BOOL"}
	if v, _ := convertImport(cb, "Có", nil); v != true {
		t.Error("CHECKBOX Có")
	}
}

func TestSuggestRules(t *testing.T) {
	yes, no := true, false
	title := "name"
	s := &Search{MTitleField: &title}
	cases := []struct {
		f    Field
		want bool
	}{
		{Field{FieldName: "note", DataType: "TEXT", CtrlType: "TEXTAREA"}, true},
		{Field{FieldName: "address", DataType: "TEXT", CtrlType: "TEXT"}, true},
		{Field{FieldName: "emp_code", DataType: "TEXT", CtrlType: "TEXT"}, false},
		{Field{FieldName: "phone", DataType: "TEXT", CtrlType: "TEXT"}, false},
		{Field{FieldName: "bank_account", DataType: "TEXT", CtrlType: "TEXT"}, false},
		{Field{FieldName: "note", DataType: "TEXT", CtrlType: "TEXT", IsSensitive: true}, false},
		{Field{FieldName: "amount", DataType: "DECIMAL", CtrlType: "NUMBER"}, false},
		{Field{FieldName: "status", DataType: "TEXT", CtrlType: "SELECT"}, false},
		{Field{FieldName: "name", DataType: "TEXT", CtrlType: "TEXT"}, false},               // cột tiêu đề bản ghi
		{Field{FieldName: "name", DataType: "TEXT", CtrlType: "TEXT", Suggest: &yes}, true}, // bật tay ở 1004
		{Field{FieldName: "note", DataType: "TEXT", CtrlType: "TEXT", Suggest: &no}, false}, // tắt tay
		{Field{FieldName: "x", DataType: "TEXT", CtrlType: "TEXT", Suggest: &yes, IsSensitive: true}, false},
	}
	for _, c := range cases {
		if got := s.SuggestOn(&c.f); got != c.want {
			t.Errorf("%+v → %v, want %v", c.f, got, c.want)
		}
	}
}
