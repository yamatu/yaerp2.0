package middleware

import (
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

const maxRateLimitEntries = 10000

// ipCounter tracks request counts for a single IP address within a
// one-minute window.
type ipCounter struct {
	count     int
	expiresAt time.Time
}

// RateLimitMiddleware enforces a per-IP fixed-window rate limit.
// Security note: unverified Authorization headers are intentionally NEVER used
// as bucket keys before authentication, preventing rate-limit bypass and
// memory-exhaustion DoS via randomized Bearer tokens.
func RateLimitMiddleware(requestsPerMinute int) gin.HandlerFunc {
	if requestsPerMinute <= 0 {
		requestsPerMinute = 300
	}

	var mu sync.Mutex
	counters := make(map[string]*ipCounter)

	// Background cleanup: remove expired entries every 2 minutes.
	go func() {
		ticker := time.NewTicker(2 * time.Minute)
		defer ticker.Stop()
		for range ticker.C {
			now := time.Now()
			mu.Lock()
			for ip, c := range counters {
				if now.After(c.expiresAt) {
					delete(counters, ip)
				}
			}
			mu.Unlock()
		}
	}()

	return func(c *gin.Context) {
		if c.Request.URL.Path == "/ws" {
			c.Next()
			return
		}

		key := c.ClientIP()
		if key == "" {
			key = "unknown"
		}
		limit := requestsPerMinute
		now := time.Now()

		mu.Lock()
		entry, exists := counters[key]
		if !exists || now.After(entry.expiresAt) {
			if !exists && len(counters) >= maxRateLimitEntries {
				for oldKey, counter := range counters {
					if now.After(counter.expiresAt) {
						delete(counters, oldKey)
					}
				}
				// If still full under a distributed flood, evict the soonest-expiring
				// bucket instead of blocking every legitimate user globally.
				if len(counters) >= maxRateLimitEntries {
					var oldestKey string
					var oldestExpiry time.Time
					for candidateKey, counter := range counters {
						if oldestKey == "" || counter.expiresAt.Before(oldestExpiry) {
							oldestKey = candidateKey
							oldestExpiry = counter.expiresAt
						}
					}
					if oldestKey != "" {
						delete(counters, oldestKey)
					}
				}
			}
			counters[key] = &ipCounter{
				count:     1,
				expiresAt: now.Add(1 * time.Minute),
			}
			mu.Unlock()
			c.Next()
			return
		}

		if entry.count >= limit {
			mu.Unlock()
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"error": "rate limit exceeded, please try again later",
			})
			return
		}

		entry.count++
		mu.Unlock()

		c.Next()
	}
}

// SecurityHeadersMiddleware adds baseline HTTP hardening headers to every
// backend response.
func SecurityHeadersMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("X-Frame-Options", "SAMEORIGIN")
		c.Header("Referrer-Policy", "strict-origin-when-cross-origin")
		c.Header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
		c.Next()
	}
}
