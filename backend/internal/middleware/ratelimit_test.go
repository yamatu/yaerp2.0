package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestUserSplitRateLimitMiddlewareIsolatesBucketsAndSetsRetryAfter(t *testing.T) {
	gin.SetMode(gin.TestMode)
	r := gin.New()
	r.Use(func(c *gin.Context) {
		c.Set("user_id", int64(42))
		c.Next()
	})
	r.Use(UserSplitRateLimitMiddleware(3, 2, 1))
	r.GET("/api/trade/dashboard", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"code": 0}) })
	r.POST("/api/trade/orders", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"code": 0}) })
	r.POST("/api/auth/ws-ticket", func(c *gin.Context) { c.JSON(http.StatusOK, gin.H{"code": 0}) })

	// Exhaust ws-ticket bucket (limit 1)
	req := httptest.NewRequest(http.MethodPost, "/api/auth/ws-ticket", nil)
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("first ws-ticket expected 200, got %d", w.Code)
	}

	req = httptest.NewRequest(http.MethodPost, "/api/auth/ws-ticket", nil)
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("second ws-ticket expected 429, got %d", w.Code)
	}
	if w.Header().Get("Retry-After") == "" {
		t.Fatalf("expected Retry-After header on 429 response")
	}
	var body map[string]any
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("invalid 429 JSON body: %v", err)
	}
	if body["code"] != float64(http.StatusTooManyRequests) {
		t.Fatalf("expected code=429 in body, got %v", body["code"])
	}

	// Exhausted ws-ticket bucket must NOT starve GET reads or normal writes
	for i := 0; i < 3; i++ {
		req = httptest.NewRequest(http.MethodGet, "/api/trade/dashboard", nil)
		w = httptest.NewRecorder()
		r.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("GET %d expected 200 despite ws-ticket 429, got %d", i+1, w.Code)
		}
	}
	// 4th GET hits read limit
	req = httptest.NewRequest(http.MethodGet, "/api/trade/dashboard", nil)
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("4th GET expected 429, got %d", w.Code)
	}

	// Write bucket still independent
	req = httptest.NewRequest(http.MethodPost, "/api/trade/orders", nil)
	w = httptest.NewRecorder()
	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("POST expected 200 despite GET 429, got %d", w.Code)
	}
}
