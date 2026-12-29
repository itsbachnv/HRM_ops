package config

import "testing"

func TestExtractorAuto(t *testing.T) {
	t.Setenv("EXTRACTOR", "auto")
	for key, want := range map[string]string{"": "none", "k": "llm"} {
		t.Setenv("LLM_API_KEY", key)
		if got := Load().Extractor; got != want {
			t.Errorf("khóa %q: %s, muốn %s", key, got, want)
		}
	}
}
