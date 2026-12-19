package handler

import (
	"errors"
	"io"
	"net/http"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"

	"github.com/gin-gonic/gin"
)

type AuthHandler struct {
	authService *service.AuthService
}

func NewAuthHandler(authService *service.AuthService) *AuthHandler {
	return &AuthHandler{authService: authService}
}

func (h *AuthHandler) Login(c *gin.Context) {
	var req model.LoginRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}

	token, err := h.authService.Login(&req)
	if err != nil {
		response.Unauthorized(c, err.Error())
		return
	}

	response.OK(c, token)
}

func (h *AuthHandler) Register(c *gin.Context) {
	var req model.RegisterRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}

	if err := h.authService.Register(&req); err != nil {
		response.Error(c, http.StatusConflict, err.Error())
		return
	}

	response.OKMsg(c, "registered successfully")
}

func (h *AuthHandler) Me(c *gin.Context) {
	userID := c.GetInt64("user_id")
	profile, err := h.authService.GetProfile(userID)
	if err != nil {
		response.NotFound(c, err.Error())
		return
	}

	if c.GetBool("impersonating") {
		realUserID := c.GetInt64("real_user_id")
		if realUserID > 0 && realUserID != userID {
			if realProfile, realErr := h.authService.GetProfile(realUserID); realErr == nil && realProfile != nil {
				isRealAdmin := false
				for _, role := range realProfile.Roles {
					if role.Code == "admin" {
						isRealAdmin = true
						break
					}
				}
				canEdit := c.GetBool("impersonation_can_edit")
				profile.Impersonating = true
				profile.ImpersonationCanEdit = &canEdit
				profile.RealUser = &model.UserSummary{
					ID:       realProfile.ID,
					Username: realProfile.Username,
					Email:    realProfile.Email,
					IsAdmin:  isRealAdmin,
				}
			}
		}
	}

	response.OK(c, profile)
}

func (h *AuthHandler) RefreshToken(c *gin.Context) {
	var body struct {
		RefreshToken string `json:"refresh_token" binding:"required"`
	}
	if err := c.ShouldBindJSON(&body); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}

	token, err := h.authService.RefreshToken(body.RefreshToken)
	if err != nil {
		response.Unauthorized(c, err.Error())
		return
	}

	response.OK(c, token)
}

func (h *AuthHandler) Logout(c *gin.Context) {
	accessToken := c.GetString("access_token")
	if accessToken == "" {
		response.Unauthorized(c, "missing access token")
		return
	}
	var body struct {
		RefreshToken string `json:"refresh_token"`
	}
	if err := c.ShouldBindJSON(&body); err != nil && !errors.Is(err, io.EOF) {
		response.BadRequest(c, "invalid request body")
		return
	}
	if err := h.authService.Logout(accessToken, body.RefreshToken); err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OKMsg(c, "logged out")
}

func (h *AuthHandler) CreateWebSocketTicket(c *gin.Context) {
	impersonating := c.GetBool("impersonating")
	readOnly := impersonating && !c.GetBool("impersonation_can_edit")
	realUserID := c.GetInt64("real_user_id")
	if realUserID <= 0 {
		realUserID = c.GetInt64("user_id")
	}
	ticket, expiresIn, err := h.authService.CreateWebSocketTicketWithActor(
		c.Request.Context(),
		service.WebSocketTicketClaims{
			UserID:        c.GetInt64("user_id"),
			Username:      c.GetString("username"),
			RealUserID:    realUserID,
			Impersonating: impersonating,
			ReadOnly:      readOnly,
		},
	)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, gin.H{"ticket": ticket, "expires_in": expiresIn})
}

func (h *AuthHandler) ChangePassword(c *gin.Context) {
	if c.GetBool("impersonating") {
		response.Forbidden(c, "附着业务员模式下不能修改对方登录密码")
		return
	}
	userID := c.GetInt64("user_id")

	var req model.ChangePasswordRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}

	if err := h.authService.ChangePassword(userID, req.CurrentPassword, req.NewPassword); err != nil {
		response.Error(c, http.StatusBadRequest, err.Error())
		return
	}

	response.OKMsg(c, "password updated")
}
