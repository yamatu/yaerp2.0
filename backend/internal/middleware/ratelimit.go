package middleware

import (
	"fmt"
	"hash/fnv"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

const (
	rateLimitShards          = 32
	maxRateLimitPerShard     = 512
)

type rateCounter struct {
	count     int
	expiresAt time.Time
}

type rateShard struct {
	mu       sync.Mutex
	counters map[string]*rateCounter
}

type shardedLimiter struct {
	shards [rateLimitShards]rateShard
	limit  int
}

func newShardedLimiter(requestsPerMinute int) *shardedLimiter {
	if requestsPerMinute <= 0 {
		requestsPerMinute = 600
	}
	l := &shardedLimiter{limit: requestsPerMinute}
	for i := range l.shards {
		l.shards[i].counters = make(map[string]*rateCounter)
	}
	go func() {
		ticker := time.NewTicker(2 * time.Minute)
		defer ticker.Stop()
		for range ticker.C {
			now := time.Now()
			for i := range l.shards {
				shard := &l.shards[i]
				shard.mu.Lock()
				for k, counter := range shard.counters {
					if now.After(counter.expiresAt) {
						delete(shard.counters, k)
					}
				}
				shard.mu.Unlock()
			}
		}
	}()
	return l
}

func (l *shardedLimiter) allow(key string) (bool, int) {
	if key == "" {
		key = "unknown"
	}
	h := fnv.New32a()
	_, _ = h.Write([]byte(key))
	shard := &l.shards[h.Sum32()%rateLimitShards]
	now := time.Now()

	shard.mu.Lock()
	entry, exists := shard.counters[key]
	if !exists || now.After(entry.expiresAt) {
		if !exists && len(shard.counters) >= maxRateLimitPerShard {
			for oldKey, counter := range shard.counters {
				if now.After(counter.expiresAt) {
					delete(shard.counters, oldKey)
				}
			}
			if len(shard.counters) >= maxRateLimitPerShard {
				var oldestKey string
				var oldestExpiry time.Time
				for candidateKey, counter := range shard.counters {
					if oldestKey == "" || counter.expiresAt.Before(oldestExpiry) {
						oldestKey = candidateKey
						oldestExpiry = counter.expiresAt
					}
				}
				if oldestKey != "" {
					delete(shard.counters, oldestKey)
				}
			}
		}
		shard.counters[key] = &rateCounter{
			count:     1,
			expiresAt: now.Add(time.Minute),
		}
		shard.mu.Unlock()
		return true, 0
	}
	if entry.count >= l.limit {
		retryAfter := int(time.Until(entry.expiresAt).Seconds()) + 1
		if retryAfter < 3 {
			retryAfter = 3
		}
		if retryAfter > 60 {
			retryAfter = 60
		}
		shard.mu.Unlock()
		return false, retryAfter
	}
	entry.count++
	shard.mu.Unlock()
	return true, 0
}

func writeRateLimitExceeded(c *gin.Context, retryAfter int, msg string) {
	if retryAfter < 1 {
		retryAfter = 5
	}
	c.Header("Retry-After", fmt.Sprintf("%d", retryAfter))
	c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
		"code":        http.StatusTooManyRequests,
		"message":     msg,
		"error":       msg,
		"retry_after": retryAfter,
	})
}

// RateLimitMiddleware enforces a sharded per-IP fixed-window rate limit.
// Security note: unverified Authorization headers are intentionally NEVER used
// as bucket keys before authentication.
func RateLimitMiddleware(requestsPerMinute int) gin.HandlerFunc {
	limiter := newShardedLimiter(requestsPerMinute)
	return func(c *gin.Context) {
		if c.Request.URL.Path == "/ws" {
			c.Next()
			return
		}
		if ok, retryAfter := limiter.allow(c.ClientIP()); !ok {
			writeRateLimitExceeded(c, retryAfter, "rate limit exceeded, please try again later")
			return
		}
		c.Next()
	}
}

func rateLimitUserKey(c *gin.Context) string {
	if uid := c.GetInt64("real_user_id"); uid > 0 {
		return fmt.Sprintf("u:%d", uid)
	}
	if uid := c.GetInt64("user_id"); uid > 0 {
		return fmt.Sprintf("u:%d", uid)
	}
	return "ip:" + c.ClientIP()
}

// UserRateLimitMiddleware enforces a per-authenticated-user fixed-window rate
// limit AFTER AuthMiddleware so 200+ office employees behind a single NAT IP
// each get their own independent quota instead of competing in one IP bucket.
func UserRateLimitMiddleware(requestsPerMinute int) gin.HandlerFunc {
	limiter := newShardedLimiter(requestsPerMinute)
	return func(c *gin.Context) {
		if ok, retryAfter := limiter.allow(rateLimitUserKey(c)); !ok {
			writeRateLimitExceeded(c, retryAfter, "操作过于频繁，请稍后再试")
			return
		}
		c.Next()
	}
}

// UserSplitRateLimitMiddleware separates authenticated reads (GET/HEAD),
// mutations (POST/PUT/PATCH/DELETE), and WebSocket ticket issuance into
// independent per-user buckets so rapid page refreshes or a reconnecting WS
// client can never starve normal API usage with HTTP 429.
func UserSplitRateLimitMiddleware(readPerMinute, writePerMinute, wsTicketPerMinute int) gin.HandlerFunc {
	readLimiter := newShardedLimiter(readPerMinute)
	writeLimiter := newShardedLimiter(writePerMinute)
	wsLimiter := newShardedLimiter(wsTicketPerMinute)
	return func(c *gin.Context) {
		userKey := rateLimitUserKey(c)
		path := c.Request.URL.Path
		if path == "/api/auth/ws-ticket" {
			if ok, retryAfter := wsLimiter.allow(userKey); !ok {
				writeRateLimitExceeded(c, retryAfter, "实时连接重连过于频繁，请稍候自动恢复")
				return
			}
			c.Next()
			return
		}
		switch c.Request.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			if ok, retryAfter := readLimiter.allow(userKey); !ok {
				writeRateLimitExceeded(c, retryAfter, "刷新过于频繁，请稍候片刻再试")
				return
			}
		default:
			if ok, retryAfter := writeLimiter.allow(userKey); !ok {
				writeRateLimitExceeded(c, retryAfter, "提交操作过于频繁，请稍后再试")
				return
			}
		}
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
