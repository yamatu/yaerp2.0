package model

import "time"

type Channel struct {
	ID                  int64      `json:"id" db:"id"`
	Name                string     `json:"name" db:"name"`
	Description         *string    `json:"description,omitempty" db:"description"`
	OwnerID             int64      `json:"owner_id" db:"owner_id"`
	OwnerName           string     `json:"owner_name,omitempty" db:"owner_name"`
	AvatarAttachmentID  *int64     `json:"avatar_attachment_id,omitempty" db:"avatar_attachment_id"`
	AvatarContentHash   string     `json:"-" db:"-"`
	AvatarURL           string     `json:"avatar_url,omitempty"`
	ChannelType         string     `json:"channel_type" db:"channel_type"`
	AIAssistantID       *int64     `json:"ai_assistant_id,omitempty" db:"ai_assistant_id"`
	AIAssistantName     string     `json:"ai_assistant_name,omitempty" db:"ai_assistant_name"`
	AIAssistantCount    int        `json:"ai_assistant_count" db:"ai_assistant_count"`
	MemberCount         int        `json:"member_count" db:"member_count"`
	IsPinned              bool       `json:"is_pinned" db:"is_pinned"`
	PinSortOrder          int        `json:"pin_sort_order" db:"pin_sort_order"`
	CustomName            string     `json:"custom_name,omitempty" db:"custom_name"`
	Remark                string     `json:"remark,omitempty" db:"remark"`
	IsMuted               bool       `json:"is_muted" db:"is_muted"`
	IsArchived            bool       `json:"is_archived" db:"is_archived"`
	ManualUnread          bool       `json:"manual_unread" db:"manual_unread"`
	UnreadCount           int        `json:"unread_count" db:"unread_count"`
	LastMessageID         *int64     `json:"last_message_id,omitempty" db:"last_message_id"`
	LastMessageSenderID   *int64     `json:"last_message_sender_id,omitempty" db:"last_message_sender_id"`
	LastMessageAt         *time.Time `json:"last_message_at,omitempty" db:"last_message_at"`
	LastMessagePreview    string     `json:"last_message_preview,omitempty" db:"last_message_preview"`
	LastMessageSenderName string     `json:"last_message_sender_name,omitempty" db:"last_message_sender_name"`
	WhatsAppChatID        string     `json:"whatsapp_chat_id,omitempty" db:"whatsapp_chat_id"`
	LinkedCustomerID      *int64     `json:"linked_customer_id,omitempty" db:"linked_customer_id"`
	SearchText            string     `json:"search_text,omitempty" db:"-"`
	CanManage           bool       `json:"can_manage" db:"-"`
	CreatedAt           time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt           time.Time  `json:"updated_at" db:"updated_at"`
}

type ChannelMember struct {
	ChannelID int64     `json:"channel_id" db:"channel_id"`
	UserID    int64     `json:"user_id" db:"user_id"`
	Username  string    `json:"username" db:"username"`
	Email     string    `json:"email" db:"email"`
	Avatar    *string   `json:"avatar,omitempty" db:"avatar"`
	Role      string    `json:"role" db:"role"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
}

type ChannelAIMember struct {
	ChannelID      int64     `json:"channel_id" db:"channel_id"`
	AssistantID    int64     `json:"assistant_id" db:"assistant_id"`
	Name           string    `json:"name" db:"name"`
	Description    string    `json:"description" db:"description"`
	Model          string    `json:"model" db:"model"`
	IsDefault      bool      `json:"is_default" db:"is_default"`
	Enabled        bool      `json:"enabled" db:"enabled"`
	SupportsVision bool      `json:"supports_vision" db:"supports_vision"`
	SupportsFiles  bool      `json:"supports_files" db:"supports_files"`
	CreatedAt      time.Time `json:"created_at" db:"created_at"`
}

type ChannelMessage struct {
	ID                     int64      `json:"id" db:"id"`
	ChannelID              int64      `json:"channel_id" db:"channel_id"`
	SenderID               int64      `json:"sender_id" db:"sender_id"`
	SenderName             string     `json:"sender_name,omitempty" db:"sender_name"`
	SenderAvatar           *string    `json:"sender_avatar,omitempty" db:"sender_avatar"`
	SenderType             string     `json:"sender_type" db:"sender_type"`
	ExternalSource         *string    `json:"external_source,omitempty" db:"external_source"`
	ExternalAccountID      *int64     `json:"external_account_id,omitempty" db:"external_account_id"`
	ExternalMessageID      *string    `json:"external_message_id,omitempty" db:"external_message_id"`
	ExternalSenderName     *string    `json:"external_sender_name,omitempty" db:"external_sender_name"`
	ExternalSenderAddress  *string    `json:"external_sender_address,omitempty" db:"external_sender_address"`
	ExternalSenderAvatar   *string    `json:"external_sender_avatar,omitempty" db:"external_sender_avatar"`
	AssistantID            *int64     `json:"assistant_id,omitempty" db:"assistant_id"`
	AssistantName          string     `json:"assistant_name,omitempty" db:"assistant_name"`
	Content                string     `json:"content" db:"content"`
	AttachmentID           *int64     `json:"attachment_id,omitempty" db:"attachment_id"`
	AttachmentContentHash  string     `json:"-" db:"-"`
	AttachmentURL          string     `json:"attachment_url,omitempty"`
	AttachmentFilename     *string    `json:"attachment_filename,omitempty" db:"attachment_filename"`
	AttachmentMimeType     *string    `json:"attachment_mime_type,omitempty" db:"attachment_mime_type"`
	AttachmentSize         *int64     `json:"attachment_size,omitempty" db:"attachment_size"`
	LinkedWorkbookID       *int64     `json:"linked_workbook_id,omitempty" db:"linked_workbook_id"`
	LinkedWorkbookName     *string    `json:"linked_workbook_name,omitempty" db:"linked_workbook_name"`
	LinkedSheetID          *int64     `json:"linked_sheet_id,omitempty" db:"linked_sheet_id"`
	LinkedSheetName        *string    `json:"linked_sheet_name,omitempty" db:"linked_sheet_name"`
	LinkedSummaryID        *int64     `json:"linked_summary_id,omitempty" db:"linked_summary_id"`
	LinkedSummaryTitle     *string    `json:"linked_summary_title,omitempty" db:"linked_summary_title"`
	ForwardedFromMessageID *int64     `json:"forwarded_from_message_id,omitempty" db:"forwarded_from_message_id"`
	ReplyToMessageID       *int64     `json:"reply_to_message_id,omitempty" db:"reply_to_message_id"`
	ReplySenderID          *int64     `json:"reply_sender_id,omitempty" db:"reply_sender_id"`
	ReplySenderName        *string    `json:"reply_sender_name,omitempty" db:"reply_sender_name"`
	ReplyContent           *string    `json:"reply_content,omitempty" db:"reply_content"`
	ReplyAttachmentName    *string    `json:"reply_attachment_filename,omitempty" db:"reply_attachment_filename"`
	ReplyRecalledAt        *time.Time `json:"reply_recalled_at,omitempty" db:"reply_recalled_at"`
	ReplyExternalMessageID *string    `json:"reply_external_message_id,omitempty" db:"reply_external_message_id"`
	ReplySnapshotSender    *string    `json:"reply_snapshot_sender,omitempty" db:"reply_snapshot_sender"`
	ReplySnapshotContent   *string    `json:"reply_snapshot_content,omitempty" db:"reply_snapshot_content"`
	RecalledAt             *time.Time `json:"recalled_at,omitempty" db:"recalled_at"`
	RecalledBy             *int64     `json:"recalled_by,omitempty" db:"recalled_by"`
	EditedAt               *time.Time `json:"edited_at,omitempty" db:"edited_at"`
	TranslatedContent      string     `json:"translated_content,omitempty" db:"translated_content"`
	TranslationLanguage    string     `json:"translation_language,omitempty" db:"translation_language"`
	TranslatedAt           *time.Time `json:"translated_at,omitempty" db:"translated_at"`
	StaffReadCount         int        `json:"staff_read_count" db:"staff_read_count"`
	StaffReadNames         string     `json:"staff_read_names,omitempty" db:"staff_read_names"`
	WhatsAppAck            *int                            `json:"whatsapp_ack,omitempty" db:"whatsapp_ack"`
	WhatsAppDirection      string                          `json:"whatsapp_direction,omitempty" db:"whatsapp_direction"`
	WhatsAppReceiptAt      *time.Time                      `json:"whatsapp_receipt_at,omitempty" db:"whatsapp_receipt_at"`
	Reactions              []ChannelMessageReactionSummary `json:"reactions,omitempty" db:"-"`
	CreatedAt              time.Time                       `json:"created_at" db:"created_at"`
}

type ChannelMessageReactionSummary struct {
	Emoji       string   `json:"emoji"`
	Count       int      `json:"count"`
	ReactedByMe bool     `json:"reacted_by_me"`
	Users       []string `json:"users,omitempty"`
}

type ChannelReactionRequest struct {
	Emoji string `json:"emoji" binding:"required"`
}

type ChannelBatchForwardRequest struct {
	MessageIDs       []int64 `json:"message_ids" binding:"required"`
	TargetChannelIDs []int64 `json:"target_channel_ids" binding:"required"`
	Note             string  `json:"note"`
}

// ChannelAccessSummary is a lightweight PK lookup result for authorization checks
// so endpoints do not pay for the full 7-subquery GetChannel DTO just to verify access.
type ChannelAccessSummary struct {
	ID            int64
	Name          string
	Description   *string
	OwnerID       int64
	ChannelType   string
	AIAssistantID *int64
	IsMember      bool
	CanManage     bool
	HasWhatsApp   bool
}

type ChannelUnreadSummary struct {
	TotalUnread  int `json:"total_unread"`
	MutedUnread  int `json:"muted_unread"`
	ChannelCount int `json:"channel_count"`
}

type ChannelBackup struct {
	ID                int64      `json:"id"`
	SourceChannelID   *int64     `json:"source_channel_id,omitempty"`
	SourceChannelName string     `json:"source_channel_name"`
	CreatedBy         *int64     `json:"created_by,omitempty"`
	CreatedByName     string     `json:"created_by_name"`
	Filename          string     `json:"filename"`
	AttachmentID      int64      `json:"attachment_id"`
	DownloadURL       string     `json:"download_url"`
	MessageCount      int        `json:"message_count"`
	Size              int64      `json:"size"`
	Checksum          string     `json:"checksum,omitempty"`
	SnapshotVersion   int        `json:"snapshot_version"`
	VerifiedAt        *time.Time `json:"verified_at,omitempty"`
	RestoreCount      int        `json:"restore_count"`
	LastRestoredAt    *time.Time `json:"last_restored_at,omitempty"`
	CreatedAt         time.Time  `json:"created_at"`
}

type ChannelRestoreMessage struct {
	OriginalID                 int64
	OriginalReplyToMessageID   *int64
	OriginalForwardedMessageID *int64
	Message                    ChannelMessage
}

type ChannelBackupRestore struct {
	ID              int64     `json:"id"`
	BackupID        int64     `json:"backup_id"`
	TargetChannelID *int64    `json:"target_channel_id,omitempty"`
	TargetName      string    `json:"target_channel_name"`
	RestoredBy      *int64    `json:"restored_by,omitempty"`
	RestoredByName  string    `json:"restored_by_name"`
	MessageCount    int       `json:"message_count"`
	CreatedAt       time.Time `json:"created_at"`
}

type ChannelMessageSearchResult struct {
	ChannelMessage
	ChannelName string `json:"channel_name" db:"channel_name"`
}

type ChannelMessageSearchFilter struct {
	ChannelID   *int64
	Keyword     string
	MatchMode   string
	SenderID    *int64
	MessageType string
	From        *time.Time
	To          *time.Time
	Page        int
	Size        int
}

type ChannelMessageTranslationRequest struct {
	TargetLanguage string `json:"target_language"`
	AssistantID    int64  `json:"assistant_id"`
}

type GalleryDirectory struct {
	ID         int64     `json:"id" db:"id"`
	Name       string    `json:"name" db:"name"`
	OwnerID    int64     `json:"owner_id" db:"owner_id"`
	OwnerName  string    `json:"owner_name,omitempty" db:"owner_name"`
	ChannelID  *int64    `json:"channel_id,omitempty" db:"channel_id"`
	Visibility string    `json:"visibility" db:"visibility"`
	CanManage  bool      `json:"can_manage" db:"-"`
	CanEdit    bool      `json:"can_edit" db:"-"`
	CreatedAt  time.Time `json:"created_at" db:"created_at"`
	UpdatedAt  time.Time `json:"updated_at" db:"updated_at"`
}

type ChannelCreateRequest struct {
	Name        string  `json:"name" binding:"required"`
	Description *string `json:"description"`
}

type ChannelUpdateRequest struct {
	Name        *string `json:"name"`
	Description *string `json:"description"`
}

type ChannelMembersRequest struct {
	UserIDs []int64 `json:"user_ids" binding:"required"`
}

type ChannelAIMembersRequest struct {
	AssistantIDs []int64 `json:"assistant_ids" binding:"required"`
}

type ChannelAIPrivateRequest struct {
	AssistantID int64 `json:"assistant_id" binding:"required"`
}

type ChannelAIAskRequest struct {
	AssistantID      int64   `json:"assistant_id"`
	Content          string  `json:"content" binding:"required"`
	ReplyToMessageID *int64  `json:"reply_to_message_id"`
	AttachmentID     *int64  `json:"attachment_id"`
	WorkbookID       *int64  `json:"workbook_id"`
	SheetIDs         []int64 `json:"sheet_ids"`
}

type ChannelPinRequest struct {
	Pinned bool `json:"pinned"`
}

type ChannelPreferencesRequest struct {
	CustomName *string `json:"custom_name"`
	Remark     *string `json:"remark"`
	IsPinned   *bool   `json:"is_pinned"`
	IsMuted    *bool   `json:"is_muted"`
	IsArchived *bool   `json:"is_archived"`
}

type ChannelPinOrderRequest struct {
	ChannelIDs []int64 `json:"channel_ids" binding:"required"`
}

type AttachmentAvatarRequest struct {
	AttachmentID int64 `json:"attachment_id" binding:"required"`
}

type ChannelForwardRequest struct {
	TargetChannelID int64  `json:"target_channel_id" binding:"required"`
	Content         string `json:"content"`
}

type ChannelMessageEditRequest struct {
	Content string `json:"content" binding:"required"`
}

type ChannelWorkbookImportRequest struct {
	WorkbookName string `json:"workbook_name"`
	FolderID     *int64 `json:"folder_id"`
}

type ChannelImageSaveRequest struct {
	GalleryDirectoryID *int64 `json:"gallery_directory_id"`
}

type GalleryDirectoryRequest struct {
	Name       string  `json:"name" binding:"required"`
	ChannelID  *int64  `json:"channel_id"`
	Visibility *string `json:"visibility"`
}

type GalleryDirectoryAccess struct {
	DirectoryID int64   `json:"directory_id"`
	Visibility  string  `json:"visibility"`
	ViewUserIDs []int64 `json:"view_user_ids"`
	EditUserIDs []int64 `json:"edit_user_ids"`
}

type GalleryDirectoryAccessRequest struct {
	Visibility  string  `json:"visibility" binding:"required"`
	ViewUserIDs []int64 `json:"view_user_ids"`
	EditUserIDs []int64 `json:"edit_user_ids"`
}

type GalleryImageRenameRequest struct {
	Filename string `json:"filename" binding:"required"`
}

type GalleryImagesMoveRequest struct {
	AttachmentIDs []int64 `json:"attachment_ids" binding:"required,min=1"`
	DirectoryID   int64   `json:"directory_id" binding:"required"`
}

type GalleryImagesMoveResult struct {
	DirectoryID       int64 `json:"directory_id"`
	MovedCount        int64 `json:"moved_count"`
	DuplicatesRemoved int64 `json:"duplicates_removed"`
}

type WhatsAppSettings struct {
	Enabled                 bool   `json:"enabled"`
	AutoStart               bool   `json:"auto_start"`
	ProxyType               string `json:"proxy_type"`
	ProxyHost               string `json:"proxy_host"`
	ProxyPort               int    `json:"proxy_port"`
	ProxyUsername           string `json:"proxy_username"`
	ProxyPassword           string `json:"proxy_password,omitempty"`
	ProxyPasswordConfigured bool   `json:"proxy_password_configured"`
}

type WhatsAppStatus struct {
	Status         string                 `json:"status"`
	QRDataURL      string                 `json:"qrDataUrl,omitempty"`
	LoadingPercent int                    `json:"loadingPercent"`
	LoadingMessage string                 `json:"loadingMessage,omitempty"`
	Account        map[string]interface{} `json:"account,omitempty"`
	LastError      string                 `json:"lastError,omitempty"`
	UpdatedAt      string                 `json:"updatedAt,omitempty"`
}

type WhatsAppAccount struct {
	ID              int64      `json:"id"`
	UserID          int64      `json:"user_id"`
	Username        string     `json:"username"`
	Email           string     `json:"email"`
	Enabled         bool       `json:"enabled"`
	AutoStart       bool       `json:"auto_start"`
	Status          string     `json:"status"`
	WhatsAppID      string     `json:"whatsapp_id"`
	DisplayName     string     `json:"display_name"`
	PhoneNumber     string     `json:"phone_number"`
	ProfilePicURL   string     `json:"profile_pic_url"`
	About           string     `json:"about"`
	Platform        string     `json:"platform"`
	LastError       string     `json:"last_error"`
	LastConnectedAt *time.Time `json:"last_connected_at,omitempty"`
	CreatedAt       time.Time  `json:"created_at"`
	UpdatedAt       time.Time  `json:"updated_at"`
	QRDataURL       string     `json:"qr_data_url,omitempty"`
	LoadingPercent  int        `json:"loading_percent"`
	LoadingMessage  string     `json:"loading_message,omitempty"`
}

type WhatsAppChat struct {
	ID               string   `json:"id"`
	Name             string   `json:"name"`
	IsGroup          bool     `json:"isGroup"`
	UnreadCount      int      `json:"unreadCount"`
	Timestamp        int64    `json:"timestamp"`
	Pinned           bool     `json:"pinned"`
	Archived         bool     `json:"archived"`
	IsMuted          bool     `json:"isMuted"`
	ProfilePicURL    string   `json:"profilePicUrl"`
	About            string   `json:"about"`
	Description      string   `json:"description"`
	ParticipantCount int      `json:"participantCount"`
	LastMessage      string   `json:"lastMessage"`
	SearchAliases    []string `json:"searchAliases,omitempty"`
}

type WhatsAppContact struct {
	ID            string `json:"id"`
	Number        string `json:"number"`
	Name          string `json:"name"`
	IsBusiness    bool   `json:"isBusiness"`
	IsMyContact   bool   `json:"isMyContact"`
	ProfilePicURL string `json:"profilePicUrl"`
}

type WhatsAppDirectMessage struct {
	ID                string `json:"id"`
	ChatID            string `json:"chatId"`
	FromMe            bool   `json:"fromMe"`
	Body              string `json:"body"`
	Type              string `json:"type"`
	Timestamp         int64  `json:"timestamp"`
	HasMedia          bool   `json:"hasMedia"`
	Ack               *int   `json:"ack,omitempty"`
	SenderName        string `json:"senderName,omitempty"`
	SenderNumber      string `json:"senderNumber,omitempty"`
	QuotedMessageID   string `json:"quotedMessageId,omitempty"`
	QuotedMessageBody string `json:"quotedMessageBody,omitempty"`
	QuotedSenderName  string `json:"quotedMessageSenderName,omitempty"`
	MediaURL          string `json:"mediaUrl,omitempty"`
	MediaDataURL      string `json:"mediaDataUrl,omitempty"`
	MediaFilename     string `json:"mediaFilename,omitempty"`
	MediaMimetype     string `json:"mediaMimetype,omitempty"`
}

type WhatsAppResolvedChat struct {
	Exists        bool   `json:"exists"`
	ChatID        string `json:"chatId"`
	Number        string `json:"number"`
	Name          string `json:"name"`
	ProfilePicURL string `json:"profilePicUrl"`
}

type WhatsAppChatParticipant struct {
	ID            string `json:"id"`
	Number        string `json:"number"`
	Name          string `json:"name"`
	IsAdmin       bool   `json:"isAdmin"`
	IsSuperAdmin  bool   `json:"isSuperAdmin"`
	ProfilePicURL string `json:"profilePicUrl,omitempty"`
}

type WhatsAppChatInfo struct {
	WhatsAppChat
	Phone        string                    `json:"phone,omitempty"`
	Participants []WhatsAppChatParticipant `json:"participants,omitempty"`
}

type WhatsAppChatActionRequest struct {
	Action string `json:"action" binding:"required"`
	Until  int64  `json:"until,omitempty"`
}

type WhatsAppReactionRequest struct {
	Reaction string `json:"reaction"`
}

type WhatsAppEditMessageRequest struct {
	Content string `json:"content" binding:"required"`
}

type WhatsAppForwardToChatRequest struct {
	TargetChatID string `json:"target_chat_id" binding:"required"`
}

type WhatsAppDirectSendRequest struct {
	Content         string `json:"content"`
	QuotedMessageID string `json:"quoted_message_id"`
	AttachmentID    *int64 `json:"attachment_id"`
}

type WhatsAppForwardRecordItem struct {
	ID         string `json:"id"`
	SenderName string `json:"sender_name"`
	FromMe     bool   `json:"from_me"`
	Body       string `json:"body"`
	Timestamp  int64  `json:"timestamp"`
}

type WhatsAppForwardToChannelRequest struct {
	ChannelID int64                       `json:"channel_id" binding:"required"`
	ChatName  string                      `json:"chat_name"`
	Note      string                      `json:"note"`
	Messages  []WhatsAppForwardRecordItem `json:"messages" binding:"required"`
}

type WhatsAppChannelLink struct {
	ChannelID                int64     `json:"channel_id"`
	WhatsAppAccountID        int64     `json:"whatsapp_account_id"`
	WhatsAppUserID           int64     `json:"whatsapp_user_id"`
	WhatsAppUsername         string    `json:"whatsapp_username"`
	WhatsAppDisplayName      string    `json:"whatsapp_display_name"`
	WhatsAppChatID           string    `json:"whatsapp_chat_id"`
	WhatsAppChatName         string    `json:"whatsapp_chat_name"`
	WhatsAppChatAvatarURL    string    `json:"whatsapp_chat_avatar_url"`
	WhatsAppChatAbout        string    `json:"whatsapp_chat_about"`
	WhatsAppIsGroup          bool      `json:"whatsapp_is_group"`
	WhatsAppParticipantCount int       `json:"whatsapp_participant_count"`
	SyncInbound              bool      `json:"sync_inbound"`
	SyncOutbound             bool      `json:"sync_outbound"`
	CreatedBy                int64     `json:"created_by"`
	CreatedAt                time.Time `json:"created_at"`
	UpdatedAt                time.Time `json:"updated_at"`
}

type WhatsAppChannelLinkRequest struct {
	WhatsAppAccountID        int64  `json:"whatsapp_account_id"`
	WhatsAppChatID           string `json:"whatsapp_chat_id" binding:"required"`
	WhatsAppChatName         string `json:"whatsapp_chat_name"`
	WhatsAppChatAvatarURL    string `json:"whatsapp_chat_avatar_url"`
	WhatsAppChatAbout        string `json:"whatsapp_chat_about"`
	WhatsAppIsGroup          bool   `json:"whatsapp_is_group"`
	WhatsAppParticipantCount int    `json:"whatsapp_participant_count"`
	SyncInbound              *bool  `json:"sync_inbound"`
	SyncOutbound             *bool  `json:"sync_outbound"`
}

type WhatsAppSendRequest struct {
	WhatsAppAccountID int64  `json:"whatsapp_account_id"`
	ChannelID         int64  `json:"channel_id"`
	MessageID         int64  `json:"message_id"`
	ChatID            string `json:"chat_id"`
	Content           string `json:"content"`
	AttachmentID      *int64 `json:"attachment_id"`
	WorkbookID        *int64 `json:"workbook_id"`
	SheetID           *int64 `json:"sheet_id"`
}

type WhatsAppHistorySyncRequest struct {
	Limit int `json:"limit"`
}

type WhatsAppHistorySyncResult struct {
	Imported int `json:"imported"`
	Skipped  int `json:"skipped"`
	Total    int `json:"total"`
}

type WhatsAppContactSyncRequest struct {
	WhatsAppAccountID int64 `json:"whatsapp_account_id"`
	Limit             int   `json:"limit"`
}

type WhatsAppContactSyncResult struct {
	Created  int      `json:"created"`
	Skipped  int      `json:"skipped"`
	Failed   int      `json:"failed"`
	Total    int      `json:"total"`
	Channels []int64  `json:"channel_ids"`
	Errors   []string `json:"errors,omitempty"`
}
