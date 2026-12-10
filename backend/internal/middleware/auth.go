package middleware

import (
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"

	"yaerp/internal/model"
	"yaerp/internal/repo"
	jwtpkg "yaerp/pkg/jwt"
)

const HeaderActAsUserID = "X-Act-As-User-Id"

// ImpersonationChecker checks whether operatorID may attach to targetID and
// returns the target user, whether impersonation is allowed, and whether write
// operations are permitted.
type ImpersonationChecker interface {
	ResolveImpersonation(operatorID, targetID int64) (*model.User, bool, bool, error)
}

type repoImpersonationChecker struct {
	userRepo       *repo.UserRepo
	delegationRepo *repo.DelegationRepo
}

func NewImpersonationChecker(userRepo *repo.UserRepo, delegationRepo *repo.DelegationRepo) ImpersonationChecker {
	return &repoImpersonationChecker{userRepo: userRepo, delegationRepo: delegationRepo}
}

func (c *repoImpersonationChecker) ResolveImpersonation(operatorID, targetID int64) (*model.User, bool, bool, error) {
	if c.userRepo == nil || operatorID <= 0 || targetID <= 0 || operatorID == targetID {
		return nil, false, false, nil
	}
	operator, err := c.userRepo.GetByID(operatorID)
	if err != nil {
		return nil, false, false, err
	}
	if operator == nil || operator.Status != 1 {
		return nil, false, false, nil
	}
	target, err := c.userRepo.GetByID(targetID)
	if err != nil {
		return nil, false, false, err
	}
	if target == nil || target.Status != 1 {
		return nil, false, false, nil
	}
	roles, err := c.userRepo.GetUserRoles(operatorID)
	if err != nil {
		return nil, false, false, err
	}
	for _, role := range roles {
		if role.Code == "admin" {
			return target, true, true, nil
		}
	}
	// Prevent vertical privilege escalation: a non-admin operator may never
	// impersonate an admin account even if a delegation row exists.
	targetRoles, err := c.userRepo.GetUserRoles(targetID)
	if err != nil {
		return nil, false, false, err
	}
	for _, role := range targetRoles {
		if role.Code == "admin" {
			return nil, false, false, nil
		}
	}
	if c.delegationRepo == nil {
		return nil, false, false, nil
	}
	allowed, canEdit, err := c.delegationRepo.CanImpersonate(operatorID, targetID)
	if err != nil {
		return nil, false, false, err
	}
	if !allowed {
		return nil, false, false, nil
	}
	return target, true, canEdit, nil
}

func isReadOnlyImpersonationAllowed(method, path string) bool {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodOptions:
		return true
	}
	switch path {
	case "/api/auth/logout", "/api/auth/refresh", "/api/auth/ws-ticket":
		return true
	}
	return false
}

// AuthMiddleware returns a Gin middleware that validates JWT tokens.
// It extracts the token from the Authorization header (Bearer <token>),
// verifies it with jwtUtil, checks the Redis blacklist, handles optional
// X-Act-As-User-Id impersonation, and injects "user_id", "username",
// "real_user_id", "real_username", and "impersonating" into the Gin context.
func AuthMiddleware(jwtUtil *jwtpkg.JWTUtil, rdb *redis.Client, checkers ...ImpersonationChecker) gin.HandlerFunc {
	var checker ImpersonationChecker
	if len(checkers) > 0 {
		checker = checkers[0]
	}

	return func(c *gin.Context) {
		authHeader := c.GetHeader("Authorization")
		if authHeader == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "missing Authorization header"})
			return
		}

		parts := strings.SplitN(authHeader, " ", 2)
		if len(parts) != 2 || !strings.EqualFold(parts[0], "Bearer") {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid Authorization header format"})
			return
		}
		tokenString := parts[1]

		// Parse and validate the token.
		claims, err := jwtUtil.ParseAccessToken(tokenString)
		if err != nil {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired token"})
			return
		}

		// Fetch both revocation signals in one network round trip. This middleware
		// runs on every authenticated request, so pipelining materially reduces
		// Redis connection pressure under concurrency.
		pipe := rdb.Pipeline()
		revokedToken := pipe.Exists(c.Request.Context(), jwtpkg.BlacklistKey(tokenString), "token:blacklist:"+tokenString)
		revokedBeforeCommand := pipe.Get(c.Request.Context(), jwtpkg.UserRevokedBeforeKey(claims.UserID))
		_, err = pipe.Exec(c.Request.Context())
		if err != nil && !errors.Is(err, redis.Nil) {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "failed to check token status"})
			return
		}
		if revokedToken.Err() != nil || revokedToken.Val() > 0 {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "token has been revoked"})
			return
		}

		revokedBefore, err := revokedBeforeCommand.Int64()
		if err != nil && !errors.Is(err, redis.Nil) {
			c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"error": "failed to check account session status"})
			return
		}
		if err == nil && claims.IssuedAt != nil && claims.IssuedAt.Time.Unix() <= revokedBefore {
			c.AbortWithStatusJSON(http.StatusUnauthorized, gin.H{"error": "account session has been revoked"})
			return
		}

		// Inject real and effective user information into the context.
		c.Set("real_user_id", claims.UserID)
		c.Set("real_username", claims.Username)
		c.Set("impersonating", false)
		c.Set("impersonation_can_edit", true)
		c.Set("user_id", claims.UserID)
		c.Set("username", claims.Username)
		c.Set("access_token", tokenString)

		if rawActAs := strings.TrimSpace(c.GetHeader(HeaderActAsUserID)); rawActAs != "" {
			targetID, parseErr := strconv.ParseInt(rawActAs, 10, 64)
			if parseErr != nil || targetID <= 0 {
				c.AbortWithStatusJSON(http.StatusBadRequest, gin.H{"code": 400, "message": "无效的附着业务员编号"})
				return
			}
			if targetID != claims.UserID {
				if checker == nil {
					c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": 403, "message": "当前环境未开启附着业务员功能"})
					return
				}
				target, allowed, canEdit, checkErr := checker.ResolveImpersonation(claims.UserID, targetID)
				if checkErr != nil {
					c.AbortWithStatusJSON(http.StatusInternalServerError, gin.H{"code": 500, "message": "校验附着权限失败"})
					return
				}
				if !allowed || target == nil {
					c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": 403, "message": "没有附着操控该业务员账号的权限"})
					return
				}
				if !canEdit && !isReadOnlyImpersonationAllowed(c.Request.Method, c.Request.URL.Path) {
					c.AbortWithStatusJSON(http.StatusForbidden, gin.H{"code": 403, "message": "当前附着模式为只读查看权限，不能修改对方账号数据"})
					return
				}
				c.Set("user_id", target.ID)
				c.Set("username", target.Username)
				c.Set("impersonating", true)
				c.Set("impersonation_can_edit", canEdit)
				c.Set("impersonated_user_id", target.ID)
			}
		}

		c.Next()
	}
}
