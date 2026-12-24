package middleware

import (
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/gin-gonic/gin"

	"yaerp/pkg/response"
)

const (
	ErrorCodeModuleDisabled = "MODULE_DISABLED"
	moduleGuardCacheTTL     = 30 * time.Second
)

// ModuleStateChecker is satisfied by *service.ERPPlatformService (and test doubles)
// to avoid circular dependencies between middleware and domain services.
type ModuleStateChecker interface {
	IsModuleEnabled(moduleKey string) bool
	ModuleLabel(moduleKey string) string
}

// ModuleGuardCacheable optionally allows RequireModuleEnabled to subscribe to
// cache-version bumps so toggling a module takes effect immediately without
// waiting for the 30-second guard TTL.
type ModuleGuardCacheable interface {
	ModuleCacheVersion() uint64
}

type moduleGuardCacheEntry struct {
	enabled   bool
	label     string
	version   uint64
	expiresAt time.Time
}

// RequireModuleEnabled returns a Gin middleware that enforces module activation
// with a 30-second RWMutex cache (invalidated immediately when the backing
// service bumps its cache version) and full read-only impersonation compatibility.
//
// When a module is disabled, requests abort with HTTP 403 and
// error_code = "MODULE_DISABLED" plus data.module_key for UI handling.
func RequireModuleEnabled(checker ModuleStateChecker, moduleKey string) gin.HandlerFunc {
	var (
		mu    sync.RWMutex
		entry moduleGuardCacheEntry
	)

	versioned, hasVersion := checker.(ModuleGuardCacheable)

	lookup := func() (bool, string) {
		if checker == nil {
			return false, moduleKey
		}
		now := time.Now()
		var currentVersion uint64
		if hasVersion {
			currentVersion = versioned.ModuleCacheVersion()
		}

		mu.RLock()
		if !entry.expiresAt.IsZero() && now.Before(entry.expiresAt) && (!hasVersion || entry.version == currentVersion) {
			enabled, label := entry.enabled, entry.label
			mu.RUnlock()
			return enabled, label
		}
		mu.RUnlock()

		enabled := checker.IsModuleEnabled(moduleKey)
		label := checker.ModuleLabel(moduleKey)
		if label == "" {
			label = moduleKey
		}

		mu.Lock()
		entry = moduleGuardCacheEntry{
			enabled:   enabled,
			label:     label,
			version:   currentVersion,
			expiresAt: now.Add(moduleGuardCacheTTL),
		}
		mu.Unlock()
		return enabled, label
	}

	return func(c *gin.Context) {
		// Defense-in-depth compatibility with read-only impersonation:
		// AuthMiddleware already blocks mutating requests, and we enforce it
		// here as well in case the guard is mounted in isolated router trees.
		if c.GetBool("impersonating") && !c.GetBool("impersonation_can_edit") && !isReadOnlyImpersonationAllowed(c.Request.Method, c.Request.URL.Path) {
			c.AbortWithStatusJSON(http.StatusForbidden, response.Response{
				Code:    -1,
				Message: "当前附着模式为只读查看权限，不能修改对方账号数据",
			})
			return
		}

		enabled, label := lookup()
		if !enabled {
			c.AbortWithStatusJSON(http.StatusForbidden, gin.H{
				"code":       -1,
				"error_code": ErrorCodeModuleDisabled,
				"module_key": moduleKey,
				"message":    fmt.Sprintf("「%s」模块未启用，请管理员前往企业配置中心开启", label),
				"data": map[string]any{
					"module_key":   moduleKey,
					"module_label": label,
				},
			})
			return
		}

		c.Next()
	}
}
