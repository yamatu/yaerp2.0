package model

import "time"

// UserDelegation grants an operator permission to attach to (act as) a target
// salesperson's account and directly view/edit their orders, customers, and mail.
type UserDelegation struct {
	ID               int64     `json:"id"`
	OperatorID       int64     `json:"operator_id"`
	OperatorUsername string    `json:"operator_username"`
	TargetUserID     int64     `json:"target_user_id"`
	TargetUsername   string    `json:"target_username"`
	TargetEmail      string    `json:"target_email"`
	CanEdit          bool      `json:"can_edit"`
	Note             string    `json:"note"`
	CreatedBy        *int64    `json:"created_by,omitempty"`
	CreatedAt        time.Time `json:"created_at"`
	UpdatedAt        time.Time `json:"updated_at"`
}

// ImpersonationTarget describes a salesperson account that the signed-in user
// may attach to and operate directly.
type ImpersonationTarget struct {
	ID               int64    `json:"id"`
	Username         string   `json:"username"`
	Email            string   `json:"email"`
	Avatar           *string  `json:"avatar,omitempty"`
	TradePositions   []string `json:"trade_positions"`
	OrdoroConfigured bool     `json:"ordoro_configured"`
	CanEdit          bool     `json:"can_edit"`
}

type CreateDelegationRequest struct {
	OperatorID   int64  `json:"operator_id" binding:"required,gt=0"`
	TargetUserID int64  `json:"target_user_id" binding:"required,gt=0"`
	CanEdit      *bool  `json:"can_edit"`
	Note         string `json:"note"`
}

type ReplaceOperatorDelegationsRequest struct {
	TargetUserIDs []int64 `json:"target_user_ids"`
	CanEdit       *bool   `json:"can_edit"`
	Note          string  `json:"note"`
}

// UserSummary identifies the underlying real operator when impersonating.
type UserSummary struct {
	ID       int64  `json:"id"`
	Username string `json:"username"`
	Email    string `json:"email"`
	IsAdmin  bool   `json:"is_admin"`
}
