package handler

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

type deniedPaymentAttachmentAuthorizer struct{}

func (deniedPaymentAttachmentAuthorizer) AuthorizePaymentAttachment(_, _ int64) (bool, bool, error) {
	return true, false, nil
}

func TestGetFileRejectsProtectedPaymentAttachment(t *testing.T) {
	gin.SetMode(gin.TestMode)
	handler := NewUploadHandler(nil, deniedPaymentAttachmentAuthorizer{})
	router := gin.New()
	router.GET("/api/files/:id", func(c *gin.Context) {
		c.Set("user_id", int64(7))
		handler.GetFile(c)
	})

	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodGet, "/api/files/42", nil)
	router.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusForbidden {
		t.Fatalf("expected protected payment attachment to return 403, got %d: %s", recorder.Code, recorder.Body.String())
	}
}

func TestIsSafeInlineAttachmentBlocksScriptableTypes(t *testing.T) {
	blocked := []struct {
		mime string
		name string
	}{
		{"text/html", "poc.html"},
		{"text/html; charset=utf-8", "file.txt"},
		{"image/svg+xml", "icon.svg"},
		{"image/png", "disguised.html"},
		{"application/javascript", "payload.js"},
		{"application/xml", "doc.xml"},
		{"application/xhtml+xml", "page.xhtml"},
	}
	for _, tc := range blocked {
		if isSafeInlineAttachment(tc.mime, tc.name) {
			t.Fatalf("expected (%q, %q) to be blocked from inline rendering", tc.mime, tc.name)
		}
	}

	allowed := []struct {
		mime string
		name string
	}{
		{"image/png", "photo.png"},
		{"image/jpeg", "product.jpg"},
		{"application/pdf", "label.pdf"},
		{"text/plain", "notes.txt"},
	}
	for _, tc := range allowed {
		if !isSafeInlineAttachment(tc.mime, tc.name) {
			t.Fatalf("expected (%q, %q) to be allowed inline", tc.mime, tc.name)
		}
	}
}
