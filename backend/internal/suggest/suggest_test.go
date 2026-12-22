package suggest

import (
	"strings"
	"testing"
)

func vals(it []Item) string {
	s := []string{}
	for _, i := range it {
		s = append(s, i.Kind+":"+i.Value)
	}
	return strings.Join(s, "|")
}

func TestMerge(t *testing.T) {
	got := vals(Merge([]string{"Quên chấm công vào ca", "Đi công tác"}, []string{"quên chấm công vào ca", "Đi muộn"}, 12))
	if got != "T:Quên chấm công vào ca|T:Đi công tác|H:Đi muộn" {
		t.Fatalf("mẫu trước, lịch sử sau, bỏ trùng không phân biệt hoa thường: %s", got)
	}
	// Nhiều mẫu vẫn chừa chỗ cho lịch sử
	tpl := []string{"1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12"}
	if got := Merge(tpl, []string{"a", "b"}, 12); len(got) != 12 || got[10].Value != "a" || got[11].Value != "b" {
		t.Fatalf("phải giữ chỗ cho lịch sử: %s", vals(got))
	}
	if got := Merge(tpl, nil, 12); len(got) != 12 {
		t.Fatalf("không có lịch sử thì dùng hết chỗ cho mẫu: %d", len(got))
	}
}

func TestRegistrySafe(t *testing.T) {
	for k, s := range Registry {
		for _, id := range []string{s.Table, s.Column, s.TimeCol} {
			if strings.ContainsAny(id, ";'\"") {
				t.Errorf("%s: định danh không an toàn %q", k, id)
			}
		}
		if s.Feature == "" || s.Op == 0 {
			t.Errorf("%s: thiếu quyền", k)
		}
	}
	if MetaKey("1201", "note") != "meta:1201.note" {
		t.Error("khóa meta sai")
	}
}
