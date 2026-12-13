package handler

import (
	"strings"
	"testing"
)

func TestValidateUsernameInput(t *testing.T) {
	cases := []struct {
		name     string
		input    string
		wantName string
		wantErr  bool
	}{
		{name: "valid ascii", input: "  calara_01 ", wantName: "calara_01", wantErr: false},
		{name: "valid chinese 2 chars", input: "张三", wantName: "张三", wantErr: false},
		{name: "valid chinese with number", input: "员工1", wantName: "员工1", wantErr: false},
		{name: "too short 1 char", input: "a", wantErr: true},
		{name: "only spaces", input: "   ", wantErr: true},
		{name: "newline control char", input: "abc\ndef", wantErr: true},
		{name: "tab control char", input: "abc\tdef", wantErr: true},
		{name: "64 chinese chars ok", input: strings.Repeat("张", 64), wantName: strings.Repeat("张", 64), wantErr: false},
		{name: "65 chinese chars too long", input: strings.Repeat("张", 65), wantErr: true},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, errMsg := validateUsernameInput(tc.input)
			if tc.wantErr {
				if errMsg == "" {
					t.Fatalf("expected error for %q, got none (value=%q)", tc.input, got)
				}
				return
			}
			if errMsg != "" {
				t.Fatalf("unexpected error for %q: %s", tc.input, errMsg)
			}
			if got != tc.wantName {
				t.Fatalf("got %q, want %q", got, tc.wantName)
			}
		})
	}
}
