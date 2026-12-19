package service

import (
	"errors"
	"testing"
)

func TestIsPermanentMailSendError(t *testing.T) {
	cases := []struct {
		err       error
		permanent bool
	}{
		{errors.New("535 Authentication failed"), true},
		{errors.New("550 User unknown"), true},
		{errors.New("当前邮箱账号已停用"), true},
		{errors.New("请填写有效的收件人邮箱"), true},
		{errors.New("dial tcp 1.2.3.4:465: i/o timeout"), false},
		{errors.New("dial tcp 10.0.0.1:55012: i/o timeout"), false},
		{errors.New("request timed out after 5350ms"), false},
		{errors.New("421 Service not available, closing transmission channel"), false},
		{errors.New("unexpected EOF"), false},
	}
	for _, tc := range cases {
		if got := isPermanentMailSendError(tc.err); got != tc.permanent {
			t.Fatalf("isPermanentMailSendError(%q) = %v, want %v", tc.err, got, tc.permanent)
		}
	}
}
