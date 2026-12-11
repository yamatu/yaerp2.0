package middleware

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestRateLimitCannotBeBypassedWithRandomBearerTokens(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(RateLimitMiddleware(3))
	r.GET("/ping", func(c *gin.Context) {
		c.String(http.StatusOK, "ok")
	})

	for i := 0; i < 3; i++ {
		req := httptest.NewRequest(http.MethodGet, "/ping", nil)
		req.RemoteAddr = "203.0.113.10:12345"
		req.Header.Set("Authorization", fmt.Sprintf("Bearer forged-token-%d", i))
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d expected 200, got %d", i+1, rec.Code)
		}
	}

	// 4th request from the same IP with another arbitrary Bearer token MUST be rejected.
	req := httptest.NewRequest(http.MethodGet, "/ping", nil)
	req.RemoteAddr = "203.0.113.10:12345"
	req.Header.Set("Authorization", "Bearer forged-token-999")
	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, req)
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("expected 429 after exceeding per-IP limit with random Bearer tokens, got %d", rec.Code)
	}
}

func TestSecurityHeadersMiddlewareSetsBaselineHeaders(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(SecurityHeadersMiddleware())
	r.GET("/health", func(c *gin.Context) {
		c.String(http.StatusOK, "ok")
	})

	rec := httptest.NewRecorder()
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("missing X-Content-Type-Options: nosniff")
	}
	if rec.Header().Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("missing X-Frame-Options: SAMEORIGIN")
	}
	if rec.Header().Get("Referrer-Policy") == "" {
		t.Fatalf("missing Referrer-Policy header")
	}
}

func TestCORSMiddlewareAllowlistEchoesTrustedAndRejectsEvilOrigin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(CORSMiddleware([]string{"https://erp.yamatu.xyz:9321", "http://10.0.0.226:5555"}))
	r.GET("/api/ping", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	// Trusted origin should echo exact origin + Vary: Origin.
	trustedReq := httptest.NewRequest(http.MethodGet, "/api/ping", nil)
	trustedReq.Header.Set("Origin", "https://erp.yamatu.xyz:9321")
	trustedRec := httptest.NewRecorder()
	r.ServeHTTP(trustedRec, trustedReq)
	if got := trustedRec.Header().Get("Access-Control-Allow-Origin"); got != "https://erp.yamatu.xyz:9321" {
		t.Fatalf("trusted origin ACAO = %q, want exact origin", got)
	}
	if got := trustedRec.Header().Get("Vary"); got == "" {
		t.Fatalf("expected Vary: Origin header on trusted CORS response")
	}

	// Untrusted origin (evil.example) must NOT receive any ACAO header.
	evilReq := httptest.NewRequest(http.MethodGet, "/api/ping", nil)
	evilReq.Header.Set("Origin", "https://evil.example")
	evilRec := httptest.NewRecorder()
	r.ServeHTTP(evilRec, evilReq)
	if got := evilRec.Header().Get("Access-Control-Allow-Origin"); got != "" {
		t.Fatalf("evil origin must not receive ACAO header, got %q", got)
	}
}
