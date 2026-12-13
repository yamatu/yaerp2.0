package model

import "time"

type User struct {
	ID            int64        `json:"id" db:"id"`
	Username      string       `json:"username" db:"username"`
	Email         string       `json:"email" db:"email"`
	Password      string       `json:"-" db:"password"`
	Avatar        *string      `json:"avatar" db:"avatar"`
	Status        int          `json:"status" db:"status"`
	CreatedAt     time.Time    `json:"created_at" db:"created_at"`
	UpdatedAt     time.Time    `json:"updated_at" db:"updated_at"`
	Roles                []Role       `json:"roles"`
	Impersonating        bool         `json:"impersonating,omitempty"`
	ImpersonationCanEdit *bool        `json:"impersonation_can_edit,omitempty"`
	RealUser             *UserSummary `json:"real_user,omitempty"`
}

type LoginRequest struct {
	Username string `json:"username" binding:"required"`
	Password string `json:"password" binding:"required"`
}

type RegisterRequest struct {
	Username string `json:"username" binding:"required,min=3,max=64"`
	Email    string `json:"email" binding:"required,email"`
	Password string `json:"password" binding:"required,min=6"`
}

type CreateUserRequest struct {
	Username string  `json:"username" binding:"required,min=2,max=64"`
	Email    string  `json:"email" binding:"required,email"`
	Password string  `json:"password" binding:"required,min=6"`
	RoleIDs  []int64 `json:"role_ids"`
}

type TokenResponse struct {
	AccessToken  string `json:"access_token"`
	RefreshToken string `json:"refresh_token"`
	ExpiresIn    int    `json:"expires_in"`
}

type UpdateUserRequest struct {
	Username *string `json:"username"`
	Email    *string `json:"email"`
	Avatar   *string `json:"avatar"`
	Status   *int    `json:"status"`
}

type ChangePasswordRequest struct {
	CurrentPassword string `json:"current_password" binding:"required,min=6"`
	NewPassword     string `json:"new_password" binding:"required,min=6"`
}

type ResetPasswordRequest struct {
	NewPassword string `json:"new_password" binding:"required,min=6"`
}

type UserAvatarRequest struct {
	AttachmentID int64 `json:"attachment_id" binding:"required"`
}
