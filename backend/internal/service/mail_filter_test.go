package service

import "testing"

func TestNormalizeMailFilter(t *testing.T) {
	cases := map[string]string{
		"":            "",
		"all":         "all",
		"unread":      "unread",
		"starred":     "starred",
		" STARRED ":   "starred",
		"attachment":  "attachment",
		"contacts":    "contacts",
		"unknown_xyz": "all",
	}
	for input, want := range cases {
		if got := normalizeMailFilter(input); got != want {
			t.Errorf("normalizeMailFilter(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestAliMailMessageStarred(t *testing.T) {
	if !aliMailMessageStarred([]string{"star"}) {
		t.Fatal("expected star tag to be starred")
	}
	if !aliMailMessageStarred([]string{"flagged"}) {
		t.Fatal("expected flagged tag to be starred")
	}
	if aliMailMessageStarred([]string{"inbox"}) {
		t.Fatal("expected inbox tag not to be starred")
	}
}
