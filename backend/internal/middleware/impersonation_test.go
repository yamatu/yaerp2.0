package middleware

import (
	"bufio"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/redis/go-redis/v9"

	"yaerp/internal/model"
	jwtpkg "yaerp/pkg/jwt"
)

type stubImpersonationChecker struct {
	allowed bool
	canEdit bool
	target  *model.User
}

func (s stubImpersonationChecker) ResolveImpersonation(operatorID, targetID int64) (*model.User, bool, bool, error) {
	if s.allowed && s.target != nil && s.target.ID == targetID {
		return s.target, true, s.canEdit, nil
	}
	return nil, false, false, nil
}

// startMinimalRedis responds to EXISTS with :0 and GET with $-1 for test isolation without extra deps.
func startMinimalRedis(t *testing.T) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func(c net.Conn) {
				defer c.Close()
				r := bufio.NewReader(c)
				for {
					line, err := r.ReadString('\n')
					if err != nil {
						return
					}
					if !strings.HasPrefix(line, "*") {
						continue
					}
					var n int
					_, _ = fmtSscanf(line, "*%d", &n)
					args := make([]string, 0, n)
					for i := 0; i < n; i++ {
						szLine, err := r.ReadString('\n')
						if err != nil {
							return
						}
						var sz int
						_, _ = fmtSscanf(szLine, "$%d", &sz)
						buf := make([]byte, sz+2)
						if _, err := io.ReadFull(r, buf); err != nil {
							return
						}
						args = append(args, string(buf[:sz]))
					}
					if len(args) == 0 {
						continue
					}
					cmd := strings.ToUpper(args[0])
					switch cmd {
					case "HELLO":
						_, _ = c.Write([]byte("%1\r\n$5\r\nproto\r\n:3\r\n"))
					case "CLIENT":
						_, _ = c.Write([]byte("+OK\r\n"))
					case "EXISTS":
						_, _ = c.Write([]byte(":0\r\n"))
					case "GET":
						_, _ = c.Write([]byte("$-1\r\n"))
					default:
						_, _ = c.Write([]byte("+OK\r\n"))
					}
				}
			}(conn)
		}
	}()
	return ln.Addr().String()
}

func fmtSscanf(s, layout string, dst *int) (int, error) {
	s = strings.TrimSpace(s)
	if len(s) > 1 && (s[0] == '*' || s[0] == '$') {
		var val int
		for _, ch := range s[1:] {
			if ch < '0' || ch > '9' {
				break
			}
			val = val*10 + int(ch-'0')
		}
		*dst = val
		return 1, nil
	}
	return 0, nil
}

func TestAuthMiddlewareImpersonation(t *testing.T) {
	gin.SetMode(gin.TestMode)
	addr := startMinimalRedis(t)
	rdb := redis.NewClient(&redis.Options{Addr: addr, Protocol: 2})
	t.Cleanup(func() { _ = rdb.Close() })
	jwtUtil := jwtpkg.New("test-secret", 2, 24)
	token, err := jwtUtil.GenerateToken(1, "admin")
	if err != nil {
		t.Fatal(err)
	}

	target := &model.User{ID: 7, Username: "alice", Status: 1}

	newRouter := func(checker ImpersonationChecker) *gin.Engine {
		r := gin.New()
		r.Use(AuthMiddleware(jwtUtil, rdb, checker))
		r.GET("/whoami", func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{
				"user_id":       c.GetInt64("user_id"),
				"real_user_id":  c.GetInt64("real_user_id"),
				"impersonating": c.GetBool("impersonating"),
				"can_edit":      c.GetBool("impersonation_can_edit"),
			})
		})
		r.POST("/mutate", func(c *gin.Context) {
			c.JSON(http.StatusOK, gin.H{"ok": true})
		})
		return r
	}

	// Allowed editable impersonation switches user_id while preserving real_user_id.
	req := httptest.NewRequest(http.MethodGet, "/whoami", nil)
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set(HeaderActAsUserID, "7")
	rec := httptest.NewRecorder()
	newRouter(stubImpersonationChecker{allowed: true, canEdit: true, target: target}).ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("allowed status = %d, body = %s", rec.Code, rec.Body.String())
	}
	if got := rec.Body.String(); got == "" || got != `{"can_edit":true,"impersonating":true,"real_user_id":1,"user_id":7}` {
		t.Fatalf("unexpected whoami = %s", got)
	}

	// Read-only impersonation allows GET but blocks POST writes with 403.
	roRouter := newRouter(stubImpersonationChecker{allowed: true, canEdit: false, target: target})
	reqROGet := httptest.NewRequest(http.MethodGet, "/whoami", nil)
	reqROGet.Header.Set("Authorization", "Bearer "+token)
	reqROGet.Header.Set(HeaderActAsUserID, "7")
	recROGet := httptest.NewRecorder()
	roRouter.ServeHTTP(recROGet, reqROGet)
	if recROGet.Code != http.StatusOK {
		t.Fatalf("read-only GET status = %d, want 200", recROGet.Code)
	}
	reqROPost := httptest.NewRequest(http.MethodPost, "/mutate", nil)
	reqROPost.Header.Set("Authorization", "Bearer "+token)
	reqROPost.Header.Set(HeaderActAsUserID, "7")
	recROPost := httptest.NewRecorder()
	roRouter.ServeHTTP(recROPost, reqROPost)
	if recROPost.Code != http.StatusForbidden {
		t.Fatalf("read-only POST status = %d, want 403", recROPost.Code)
	}

	// Forbidden impersonation returns 403.
	reqDenied := httptest.NewRequest(http.MethodGet, "/whoami", nil)
	reqDenied.Header.Set("Authorization", "Bearer "+token)
	reqDenied.Header.Set(HeaderActAsUserID, "8")
	recDenied := httptest.NewRecorder()
	newRouter(stubImpersonationChecker{allowed: false, target: target}).ServeHTTP(recDenied, reqDenied)
	if recDenied.Code != http.StatusForbidden {
		t.Fatalf("denied status = %d, want 403", recDenied.Code)
	}

	// Invalid header returns 400.
	reqBad := httptest.NewRequest(http.MethodGet, "/whoami", nil)
	reqBad.Header.Set("Authorization", "Bearer "+token)
	reqBad.Header.Set(HeaderActAsUserID, "abc")
	recBad := httptest.NewRecorder()
	newRouter(stubImpersonationChecker{allowed: true, canEdit: true, target: target}).ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusBadRequest {
		t.Fatalf("bad header status = %d, want 400", recBad.Code)
	}
}
