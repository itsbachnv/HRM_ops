package platform

import "strings"

var viMap = map[rune]rune{}

func init() {
	groups := map[rune]string{
		'a': "àáạảãâầấậẩẫăằắặẳẵ", 'e': "èéẹẻẽêềếệểễ", 'i': "ìíịỉĩ", 'o': "òóọỏõôồốộổỗơờớợởỡ",
		'u': "ùúụủũưừứựửữ", 'y': "ỳýỵỷỹ", 'd': "đ",
	}
	for base, chars := range groups {
		for _, c := range chars {
			viMap[c] = base
		}
	}
}

// Unaccent bỏ dấu tiếng Việt và về chữ thường (dùng cho tìm kiếm không dấu).
func Unaccent(s string) string {
	s = strings.ToLower(s)
	var b strings.Builder
	for _, r := range s {
		if m, ok := viMap[r]; ok {
			b.WriteRune(m)
		} else {
			b.WriteRune(r)
		}
	}
	return b.String()
}
