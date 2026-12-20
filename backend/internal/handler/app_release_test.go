package handler

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"

	"yaerp/internal/service"
)

func TestCompleteUploadAcceptsAutoDetectedBlankVersionFields(t *testing.T) {
	gin.SetMode(gin.TestMode)
	svc := service.NewAppReleaseService(nil, nil)
	h := NewAppReleaseHandler(svc)

	r := gin.New()
	r.POST("/uploads/:uploadId/complete", func(c *gin.Context) {
		c.Set("user_id", int64(1))
		h.CompleteUpload(c)
	})

	// Frontend leaves version_code=0 and/or version_name="" so backend reads them from AndroidManifest.xml.
	// With an unknown uploadId we expect 404 (ErrUploadSessionNotFound), NOT 400 binding failure.
	body := []byte(`{"platform":"android","channel":"stable","version_name":"","version_code":0}`)
	req := httptest.NewRequest(http.MethodPost, "/uploads/nonexistent/complete", bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)

	if w.Code != http.StatusNotFound {
		t.Fatalf("expected HTTP 404 (passed JSON binding to session lookup), got HTTP %d: %s", w.Code, w.Body.String())
	}
}
