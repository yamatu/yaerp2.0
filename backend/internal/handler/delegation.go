package handler

import (
	"database/sql"
	"errors"
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/ws"
	"yaerp/pkg/response"
)

type DelegationHandler struct {
	delegationRepo *repo.DelegationRepo
	userRepo       *repo.UserRepo
	hub            *ws.Hub
}

func NewDelegationHandler(delegationRepo *repo.DelegationRepo, userRepo *repo.UserRepo) *DelegationHandler {
	return &DelegationHandler{delegationRepo: delegationRepo, userRepo: userRepo}
}

func (h *DelegationHandler) SetHub(hub *ws.Hub) {
	h.hub = hub
}

func realOperatorID(c *gin.Context) int64 {
	if id := c.GetInt64("real_user_id"); id > 0 {
		return id
	}
	return c.GetInt64("user_id")
}

func (h *DelegationHandler) ListTargets(c *gin.Context) {
	operatorID := realOperatorID(c)
	roles, err := h.userRepo.GetUserRoles(operatorID)
	if err != nil {
		response.ServerError(c, "读取用户角色失败")
		return
	}
	isAdmin := false
	for _, role := range roles {
		if role.Code == "admin" {
			isAdmin = true
			break
		}
	}
	targets, err := h.delegationRepo.ListTargetsForOperator(operatorID, isAdmin)
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, targets)
}

func (h *DelegationHandler) ListAll(c *gin.Context) {
	items, err := h.delegationRepo.ListAll()
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, items)
}

func (h *DelegationHandler) isAdminUser(userID int64) (bool, error) {
	roles, err := h.userRepo.GetUserRoles(userID)
	if err != nil {
		return false, err
	}
	for _, role := range roles {
		if role.Code == "admin" {
			return true, nil
		}
	}
	return false, nil
}

func (h *DelegationHandler) CreateOrUpdate(c *gin.Context) {
	var req model.CreateDelegationRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "授权参数无效")
		return
	}
	canEdit := true
	if req.CanEdit != nil {
		canEdit = *req.CanEdit
	}
	op, err := h.userRepo.GetByID(req.OperatorID)
	if err != nil || op == nil {
		response.BadRequest(c, "操作人账号不存在")
		return
	}
	target, err := h.userRepo.GetByID(req.TargetUserID)
	if err != nil || target == nil {
		response.BadRequest(c, "目标业务员账号不存在")
		return
	}
	opAdmin, err := h.isAdminUser(req.OperatorID)
	if err != nil {
		response.ServerError(c, "读取操作人角色失败")
		return
	}
	targetAdmin, err := h.isAdminUser(req.TargetUserID)
	if err != nil {
		response.ServerError(c, "读取目标角色失败")
		return
	}
	if !opAdmin && targetAdmin {
		response.Forbidden(c, "普通账号不允许获得管理员账号的附着操控权限")
		return
	}
	item, err := h.delegationRepo.Upsert(req.OperatorID, req.TargetUserID, realOperatorID(c), canEdit, req.Note)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	if h.hub != nil && !canEdit {
		h.hub.DisconnectImpersonation(req.OperatorID, req.TargetUserID)
	}
	response.OK(c, item)
}

func (h *DelegationHandler) ReplaceForOperator(c *gin.Context) {
	operatorID, err := strconv.ParseInt(c.Param("userId"), 10, 64)
	if err != nil || operatorID <= 0 {
		response.BadRequest(c, "无效的操作人编号")
		return
	}
	op, err := h.userRepo.GetByID(operatorID)
	if err != nil || op == nil {
		response.NotFound(c, "操作人账号不存在")
		return
	}
	var req model.ReplaceOperatorDelegationsRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		response.BadRequest(c, "请求格式无效")
		return
	}
	canEdit := true
	if req.CanEdit != nil {
		canEdit = *req.CanEdit
	}
	opAdmin, err := h.isAdminUser(operatorID)
	if err != nil {
		response.ServerError(c, "读取操作人角色失败")
		return
	}
	if !opAdmin {
		for _, targetID := range req.TargetUserIDs {
			targetAdmin, roleErr := h.isAdminUser(targetID)
			if roleErr != nil {
				response.ServerError(c, "读取目标角色失败")
				return
			}
			if targetAdmin {
				response.Forbidden(c, "普通账号不允许获得管理员账号的附着操控权限")
				return
			}
		}
	}
	if err := h.delegationRepo.ReplaceForOperator(operatorID, realOperatorID(c), req.TargetUserIDs, canEdit, req.Note); err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	if h.hub != nil {
		h.hub.DisconnectImpersonation(operatorID, 0)
	}
	items, err := h.delegationRepo.ListAll()
	if err != nil {
		response.ServerError(c, err.Error())
		return
	}
	response.OK(c, items)
}

func (h *DelegationHandler) Delete(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		response.BadRequest(c, "无效的授权编号")
		return
	}
	existing, _ := h.delegationRepo.GetByID(id)
	if err := h.delegationRepo.Delete(id); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			response.NotFound(c, "授权记录不存在")
			return
		}
		response.ServerError(c, err.Error())
		return
	}
	if h.hub != nil && existing != nil {
		h.hub.DisconnectImpersonation(existing.OperatorID, existing.TargetUserID)
	}
	response.OK(c, gin.H{"deleted": true, "status": http.StatusOK})
}
