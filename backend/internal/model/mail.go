package model

import "time"

type MailServerSettings struct {
	Enabled                 bool      `json:"enabled"`
	IMAPHost                string    `json:"imap_host"`
	IMAPPort                int       `json:"imap_port"`
	IMAPSecurity            string    `json:"imap_security"`
	SMTPHost                string    `json:"smtp_host"`
	SMTPPort                int       `json:"smtp_port"`
	SMTPSecurity            string    `json:"smtp_security"`
	DefaultDomain           string    `json:"default_domain"`
	AllowInsecureTLS        bool      `json:"allow_insecure_tls"`
	MaxAttachmentMB         int       `json:"max_attachment_mb"`
	ProxyType               string    `json:"proxy_type"`
	ProxyHost               string    `json:"proxy_host"`
	ProxyPort               int       `json:"proxy_port"`
	ProxyUsername           string    `json:"proxy_username"`
	ProxyPassword           string    `json:"proxy_password,omitempty"`
	ProxyPasswordEncrypted  string    `json:"-"`
	ProxyPasswordConfigured bool      `json:"proxy_password_configured"`
	Configured              bool      `json:"configured"`
	UpdatedAt               time.Time `json:"updated_at"`
}

type MailAccount struct {
	ID                     int64      `json:"id"`
	UserID                 int64      `json:"user_id"`
	Username               string     `json:"username"`
	UserEmail              string     `json:"user_email"`
	Provider               string     `json:"provider"`
	ProviderLabel          string     `json:"provider_label"`
	EmailAddress           string     `json:"email_address"`
	DisplayName            string     `json:"display_name"`
	LoginUsername          string     `json:"login_username"`
	PasswordEncrypted      string     `json:"-"`
	PasswordConfigured     bool       `json:"password_configured"`
	APIBaseURL             string     `json:"api_base_url,omitempty"`
	ClientID               string     `json:"client_id,omitempty"`
	ClientSecretEncrypted  string     `json:"-"`
	ClientSecretConfigured bool       `json:"client_secret_configured"`
	IsDefault              bool       `json:"is_default"`
	SignatureHTML          string     `json:"signature_html"`
	ProxyMode              string     `json:"proxy_mode"`
	Enabled                bool       `json:"enabled"`
	AutoForwardEnabled     bool       `json:"auto_forward_enabled"`
	AutoForwardTo          []string   `json:"auto_forward_to"`
	ForwardAttachments     bool       `json:"forward_attachments"`
	ForwardUIDValidity     uint32     `json:"-"`
	ForwardLastUID         uint32     `json:"-"`
	LastVerifiedAt         *time.Time `json:"last_verified_at,omitempty"`
	LastSyncAt             *time.Time `json:"last_sync_at,omitempty"`
	LastError              string     `json:"last_error,omitempty"`
	CreatedAt              time.Time  `json:"created_at"`
	UpdatedAt              time.Time  `json:"updated_at"`
}

type MailAccountInput struct {
	ID                 int64    `json:"id"`
	Provider           string   `json:"provider"`
	EmailAddress       string   `json:"email_address" binding:"required"`
	DisplayName        string   `json:"display_name"`
	LoginUsername      string   `json:"login_username"`
	Password           string   `json:"password"`
	APIBaseURL         string   `json:"api_base_url"`
	ClientID           string   `json:"client_id"`
	ClientSecret       string   `json:"client_secret"`
	IsDefault          bool     `json:"is_default"`
	SignatureHTML      string   `json:"signature_html"`
	ProxyMode          string   `json:"proxy_mode"`
	Enabled            bool     `json:"enabled"`
	AutoForwardEnabled bool     `json:"auto_forward_enabled"`
	AutoForwardTo      []string `json:"auto_forward_to"`
	ForwardAttachments bool     `json:"forward_attachments"`
}

type MailConnectionTest struct {
	IMAPConnected bool   `json:"imap_connected"`
	SMTPConnected bool   `json:"smtp_connected"`
	APIConnected  bool   `json:"api_connected"`
	Provider      string `json:"provider"`
	Message       string `json:"message"`
}

type MailAccountSummary struct {
	ID            int64  `json:"id"`
	EmailAddress  string `json:"email_address"`
	DisplayName   string `json:"display_name,omitempty"`
	Provider      string `json:"provider"`
	IsDefault     bool   `json:"is_default"`
	Enabled       bool   `json:"enabled"`
	Unread        uint32 `json:"unread"`
	Total         uint32 `json:"total"`
	LatestUID     string `json:"latest_uid,omitempty"`
	LatestFrom    string `json:"latest_from,omitempty"`
	LatestSubject string `json:"latest_subject,omitempty"`
	LatestAt      string `json:"latest_at,omitempty"`
	LastError     string `json:"last_error,omitempty"`
}

type MailSummary struct {
	Configured  bool                 `json:"configured"`
	Enabled     bool                 `json:"enabled"`
	AccountID   int64                `json:"account_id,omitempty"`
	Address     string               `json:"address,omitempty"`
	DisplayName string               `json:"display_name,omitempty"`
	Unread      uint32               `json:"unread"`
	Total       uint32               `json:"total"`
	LastError   string               `json:"last_error,omitempty"`
	Accounts    []MailAccountSummary `json:"accounts,omitempty"`
}

type MailFolder struct {
	Name        string `json:"name"`
	DisplayName string `json:"display_name"`
	Delimiter   string `json:"delimiter,omitempty"`
	Role        string `json:"role"`
	Total       uint32 `json:"total"`
	Unread      uint32 `json:"unread"`
	Selectable  bool   `json:"selectable"`
}

type MailAddress struct {
	Name    string `json:"name,omitempty"`
	Address string `json:"address"`
}

type MailAttachment struct {
	PartID      string `json:"part_id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	Size        int64  `json:"size"`
	Inline      bool   `json:"inline"`
	ContentID   string `json:"content_id,omitempty"`
	// URL is a signed, expiring link that serves the part without the API
	// session (previews, <img> in the mail frame, native downloads).
	URL string `json:"url,omitempty"`
}

type MailMessageSummary struct {
	UID           uint32        `json:"uid"`
	Folder        string        `json:"folder"`
	MessageID     string        `json:"message_id,omitempty"`
	Subject       string        `json:"subject"`
	From          []MailAddress `json:"from"`
	To            []MailAddress `json:"to"`
	Date          time.Time     `json:"date"`
	Size          uint32        `json:"size"`
	Read          bool          `json:"read"`
	Starred       bool          `json:"starred"`
	HasAttachment bool          `json:"has_attachment"`
}

type MailMessagePage struct {
	Folder   string               `json:"folder"`
	Messages []MailMessageSummary `json:"messages"`
	Page     int                  `json:"page"`
	PageSize int                  `json:"page_size"`
	Total    int                  `json:"total"`
	HasMore  bool                 `json:"has_more"`
}

type MailMessageDetail struct {
	MailMessageSummary
	CC           []MailAddress    `json:"cc"`
	BCC          []MailAddress    `json:"bcc,omitempty"`
	ReplyTo      []MailAddress    `json:"reply_to"`
	SenderAvatar string           `json:"sender_avatar,omitempty"`
	TextBody     string           `json:"text_body"`
	HTMLBody     string           `json:"html_body"`
	InReplyTo    string           `json:"in_reply_to,omitempty"`
	References   []string         `json:"references,omitempty"`
	Attachments  []MailAttachment `json:"attachments"`
}

type MailFlagInput struct {
	Folder  string `json:"folder" binding:"required"`
	Read    *bool  `json:"read"`
	Starred *bool  `json:"starred"`
}

type MailMoveInput struct {
	Folder      string `json:"folder" binding:"required"`
	Destination string `json:"destination" binding:"required"`
}

type MailBatchInput struct {
	Folder      string   `json:"folder" binding:"required"`
	Action      string   `json:"action" binding:"required"`
	UIDs        []uint32 `json:"uids" binding:"required,min=1,max=500"`
	Destination string   `json:"destination"`
}

type MailFolderInput struct {
	Name string `json:"name" binding:"required"`
}

type MailFolderRenameInput struct {
	From string `json:"from" binding:"required"`
	To   string `json:"to" binding:"required"`
}

type MailSendInput struct {
	To                 []string `json:"to"`
	CC                 []string `json:"cc"`
	BCC                []string `json:"bcc"`
	Subject            string   `json:"subject"`
	TextBody           string   `json:"text_body"`
	HTMLBody           string   `json:"html_body"`
	InReplyTo          string   `json:"in_reply_to"`
	References         []string `json:"references"`
	SaveToSent         bool     `json:"save_to_sent"`
	Priority           string   `json:"priority"`
	RequestReadReceipt bool     `json:"request_read_receipt"`
	AutoForwardedBy    string   `json:"-"`
	SignatureHTML      *string  `json:"signature_html"`
}

type MailSendResult struct {
	MessageID string             `json:"message_id"`
	SentAt    time.Time          `json:"sent_at"`
	Queued    bool               `json:"queued,omitempty"`
	QueueID   int64              `json:"queue_id,omitempty"`
	Status    string             `json:"status,omitempty"`
	QueueItem *MailSendQueueItem `json:"queue_item,omitempty"`
}

type MailSendQueueItem struct {
	ID              int64      `json:"id"`
	UserID          int64      `json:"user_id"`
	AccountID       int64      `json:"account_id"`
	AccountEmail    string     `json:"account_email"`
	Status          string     `json:"status"`
	Subject         string     `json:"subject"`
	ToSummary       string     `json:"to_summary"`
	AttachmentCount int        `json:"attachment_count"`
	Attempts        int        `json:"attempts"`
	MaxAttempts     int        `json:"max_attempts"`
	NextRetryAt     time.Time  `json:"next_retry_at"`
	MessageID       string     `json:"message_id,omitempty"`
	LastError       string     `json:"last_error,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	StartedAt       *time.Time `json:"started_at,omitempty"`
	SentAt          *time.Time `json:"sent_at,omitempty"`
	UpdatedAt       time.Time  `json:"updated_at"`
}

type MailSendQueueAttachment struct {
	ID          int64  `json:"id"`
	QueueID     int64  `json:"queue_id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	SizeBytes   int    `json:"size_bytes"`
	Data        []byte `json:"-"`
}

type MailBulkSendInput struct {
	Recipients []string      `json:"recipients"`
	Message    MailSendInput `json:"message"`
}

type MailBulkJob struct {
	ID          int64               `json:"id"`
	UserID      int64               `json:"user_id"`
	AccountID   int64               `json:"account_id"`
	Status      string              `json:"status"`
	Subject     string              `json:"subject"`
	TotalCount  int                 `json:"total_count"`
	SentCount   int                 `json:"sent_count"`
	FailedCount int                 `json:"failed_count"`
	LastError   string              `json:"last_error,omitempty"`
	CreatedAt   time.Time           `json:"created_at"`
	StartedAt   *time.Time          `json:"started_at,omitempty"`
	FinishedAt  *time.Time          `json:"finished_at,omitempty"`
	UpdatedAt   time.Time           `json:"updated_at"`
	Recipients  []MailBulkRecipient `json:"recipients,omitempty"`
}

type MailBulkRecipient struct {
	ID           int64      `json:"id"`
	JobID        int64      `json:"job_id"`
	Name         string     `json:"name,omitempty"`
	Email        string     `json:"email"`
	Status       string     `json:"status"`
	MessageID    string     `json:"message_id,omitempty"`
	ErrorMessage string     `json:"error_message,omitempty"`
	SentAt       *time.Time `json:"sent_at,omitempty"`
}

type MailBulkAttachment struct {
	ID          int64  `json:"id"`
	JobID       int64  `json:"job_id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	Data        []byte `json:"-"`
}

type MailContact struct {
	ID              int64     `json:"id"`
	UserID          int64     `json:"user_id"`
	TradeCustomerID *int64    `json:"trade_customer_id,omitempty"`
	Name            string    `json:"name"`
	Company         string    `json:"company"`
	Email           string    `json:"email"`
	Phone           string    `json:"phone,omitempty"`
	Notes           string    `json:"notes,omitempty"`
	Source          string    `json:"source"`
	Sources         []string  `json:"sources,omitempty"`
	SourceAccountID *int64    `json:"source_account_id,omitempty"`
	ExternalID      string    `json:"external_id,omitempty"`
	CreatedAt       time.Time `json:"created_at"`
	UpdatedAt       time.Time `json:"updated_at"`
}

type MailContactInput struct {
	TradeCustomerID *int64 `json:"trade_customer_id"`
	Name            string `json:"name"`
	Company         string `json:"company"`
	Email           string `json:"email" binding:"required"`
	Phone           string `json:"phone"`
	Notes           string `json:"notes"`
}

type MailSignature struct {
	ID           int64     `json:"id"`
	UserID       int64     `json:"user_id"`
	Title        string    `json:"title"`
	HTMLContent  string    `json:"html_content"`
	ApplyToNew   bool      `json:"apply_to_new"`
	ApplyToReply bool      `json:"apply_to_reply"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type MailSignatureInput struct {
	Title        string `json:"title" binding:"required"`
	HTMLContent  string `json:"html_content"`
	ApplyToNew   bool   `json:"apply_to_new"`
	ApplyToReply bool   `json:"apply_to_reply"`
}

type MailTranslateInput struct {
	SourceText     string `json:"source_text" binding:"required"`
	TargetLanguage string `json:"target_language"`
	AssistantID    int64  `json:"assistant_id"`
	Aligned        bool   `json:"aligned"`
}
