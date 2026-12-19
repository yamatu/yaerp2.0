package handler

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"yaerp/internal/model"
	"yaerp/internal/service"
	"yaerp/pkg/response"
)

const maxMailSendRequestBytes = 60 << 20

type MailHandler struct{ service *service.MailService }

func NewMailHandler(mailService *service.MailService) *MailHandler {
	return &MailHandler{service: mailService}
}

func (h *MailHandler) GetSettings(c *gin.Context) {
	settings, err := h.service.GetSettings(c.GetInt64("user_id"))
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, settings)
}

func (h *MailHandler) UpdateSettings(c *gin.Context) {
	var input model.MailServerSettings
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	settings, err := h.service.UpdateSettings(c.GetInt64("user_id"), &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, settings)
}

func (h *MailHandler) ListAccounts(c *gin.Context) {
	accounts, err := h.service.ListAccounts(c.GetInt64("user_id"))
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, accounts)
}

func (h *MailHandler) GetOwnAccount(c *gin.Context) {
	account, err := h.service.GetOwnAccount(c.GetInt64("user_id"))
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, account)
}

func (h *MailHandler) ListOwnAccounts(c *gin.Context) {
	accounts, err := h.service.ListOwnAccounts(c.GetInt64("user_id"))
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, accounts)
}

func (h *MailHandler) CreateOwnAccount(c *gin.Context) {
	var input model.MailAccountInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	account, err := h.service.CreateOwnAccount(c.GetInt64("user_id"), &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, account)
}

func (h *MailHandler) UpdateOwnAccount(c *gin.Context) {
	accountID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || accountID <= 0 {
		response.BadRequest(c, "invalid mail account")
		return
	}
	var input model.MailAccountInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	account, err := h.service.UpdateOwnAccount(c.GetInt64("user_id"), accountID, &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, account)
}

func (h *MailHandler) ActivateOwnAccount(c *gin.Context) {
	accountID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || accountID <= 0 {
		response.BadRequest(c, "invalid mail account")
		return
	}
	account, err := h.service.ActivateOwnAccount(c.GetInt64("user_id"), accountID)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, account)
}

func (h *MailHandler) DeleteOwnAccountByID(c *gin.Context) {
	accountID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || accountID <= 0 {
		response.BadRequest(c, "invalid mail account")
		return
	}
	if err := h.service.DeleteOwnAccountByID(c.GetInt64("user_id"), accountID); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "mail account removed")
}

func (h *MailHandler) SaveOwnAccount(c *gin.Context) {
	var input model.MailAccountInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	account, err := h.service.SaveOwnAccount(c.GetInt64("user_id"), &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, account)
}

func (h *MailHandler) TestOwnAccount(c *gin.Context) {
	var input model.MailAccountInput
	if err := c.ShouldBindJSON(&input); err != nil && !errors.Is(err, io.EOF) {
		response.BadRequest(c, "invalid request body")
		return
	}
	result, err := h.service.TestOwnAccount(c.GetInt64("user_id"), &input)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	response.OK(c, result)
}

func (h *MailHandler) DeleteOwnAccount(c *gin.Context) {
	if err := h.service.DeleteOwnAccount(c.GetInt64("user_id")); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "mail account removed")
}

func (h *MailHandler) Summary(c *gin.Context) {
	refresh := strings.EqualFold(strings.TrimSpace(c.Query("refresh")), "1") ||
		strings.EqualFold(strings.TrimSpace(c.Query("refresh")), "true")
	summary, err := h.service.SummaryWithRefresh(c.GetInt64("user_id"), refresh)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, summary)
}

func (h *MailHandler) ListFolders(c *gin.Context) {
	refresh := strings.EqualFold(strings.TrimSpace(c.Query("refresh")), "1") ||
		strings.EqualFold(strings.TrimSpace(c.Query("refresh")), "true")
	folders, err := h.service.ListFoldersWithRefresh(c.GetInt64("user_id"), refresh)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, folders)
}

func (h *MailHandler) CreateFolder(c *gin.Context) {
	var input model.MailFolderInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	if err := h.service.CreateFolder(c.GetInt64("user_id"), input.Name); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "folder created")
}

func (h *MailHandler) RenameFolder(c *gin.Context) {
	var input model.MailFolderRenameInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	if err := h.service.RenameFolder(c.GetInt64("user_id"), input.From, input.To); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "folder renamed")
}

func (h *MailHandler) DeleteFolder(c *gin.Context) {
	if err := h.service.DeleteFolder(c.GetInt64("user_id"), c.Query("name")); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "folder deleted")
}

func (h *MailHandler) ListMessages(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "30"))
	unread, _ := strconv.ParseBool(c.DefaultQuery("unread", "false"))
	startDate, err := parseMailDateQuery(c.Query("start_date"))
	if err != nil {
		response.BadRequest(c, "开始日期格式无效")
		return
	}
	endDate, err := parseMailDateQuery(c.Query("end_date"))
	if err != nil {
		response.BadRequest(c, "结束日期格式无效")
		return
	}
	if !startDate.IsZero() && !endDate.IsZero() && endDate.Before(startDate) {
		response.BadRequest(c, "结束日期不能早于开始日期")
		return
	}
	readOnly := c.GetBool("impersonating") && !c.GetBool("impersonation_can_edit")
	options := service.MailMessageListOptions{
		Query: c.Query("query"), UnreadOnly: unread, Participant: c.Query("participant"),
		Filter: c.DefaultQuery("filter", "all"), StartDate: startDate, EndDate: endDate,
		SortBy: c.DefaultQuery("sort_by", "date"), SortOrder: c.DefaultQuery("sort_order", "desc"),
		ReadOnly: readOnly,
	}
	var result *model.MailMessagePage
	if c.Query("scope") == "all" && strings.TrimSpace(options.Query) != "" {
		result, err = h.service.SearchAllMessages(c.GetInt64("user_id"), page, pageSize, options)
	} else {
		result, err = h.service.ListMessages(c.GetInt64("user_id"), c.DefaultQuery("folder", "INBOX"), page, pageSize, options)
	}
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, result)
}

func (h *MailHandler) ListCorrespondence(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "30"))
	result, err := h.service.ListCorrespondence(c.GetInt64("user_id"), c.Query("email"), page, pageSize)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, result)
}

func (h *MailHandler) GetMessage(c *gin.Context) {
	uid, ok := mailUID(c)
	if !ok {
		return
	}
	readOnly := c.GetBool("impersonating") && !c.GetBool("impersonation_can_edit")
	forceMarkRead := !readOnly && (strings.EqualFold(strings.TrimSpace(c.Query("unread")), "1") ||
		strings.EqualFold(strings.TrimSpace(c.Query("unread")), "true") ||
		strings.EqualFold(strings.TrimSpace(c.Query("mark_read")), "1"))
	message, err := h.service.GetMessageWithMode(c.GetInt64("user_id"), c.DefaultQuery("folder", "INBOX"), uid, forceMarkRead, readOnly)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, message)
}

func (h *MailHandler) DownloadAttachment(c *gin.Context) {
	uid, ok := mailUID(c)
	if !ok {
		return
	}
	filename, contentType, data, err := h.service.DownloadAttachment(
		c.GetInt64("user_id"), c.DefaultQuery("folder", "INBOX"), uid, c.Param("partId"),
	)
	if err != nil {
		handleMailError(c, err)
		return
	}
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	disposition := "attachment"
	if (c.Query("inline") == "1" || c.Query("inline") == "true" || c.Query("disposition") == "inline") && service.MailInlineServable(contentType) {
		disposition = "inline"
	}
	c.Header("Content-Type", contentType)
	c.Header("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": filename}))
	c.Header("X-Content-Type-Options", "nosniff")
	c.Header("Cache-Control", "private, no-store")
	// ServeContent handles HEAD, range requests and Content-Length; the bytes are
	// already in memory (and memoized in the mail service), so a PDF viewer can
	// seek without pulling the whole attachment again.
	http.ServeContent(c.Writer, c.Request, filename, time.Time{}, bytes.NewReader(data))
}

// AttachmentLink returns a signed, range capable URL for one attachment. The
// browser can then render it directly (progressive images, seekable PDFs)
// instead of downloading every byte through the JSON API.
func (h *MailHandler) AttachmentLink(c *gin.Context) {
	if c.GetBool("impersonating") && !c.GetBool("impersonation_can_edit") {
		response.Forbidden(c, "当前附着模式为只读查看权限，不能生成持久化附件链接，请直接使用附件预览或下载")
		return
	}
	uid, ok := mailUID(c)
	if !ok {
		return
	}
	attachment, url, err := h.service.EnsureAttachmentFile(
		c.GetInt64("user_id"), c.DefaultQuery("folder", "INBOX"), uid, c.Param("partId"),
	)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, gin.H{
		"url":           url,
		"filename":      attachment.Filename,
		"content_type":  attachment.MimeType,
		"size":          attachment.Size,
		"attachment_id": attachment.ID,
	})
}

func (h *MailHandler) UpdateFlags(c *gin.Context) {
	uid, ok := mailUID(c)
	if !ok {
		return
	}
	var input model.MailFlagInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	if err := h.service.UpdateFlags(c.GetInt64("user_id"), uid, &input); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "mail flags updated")
}

func (h *MailHandler) MoveMessage(c *gin.Context) {
	uid, ok := mailUID(c)
	if !ok {
		return
	}
	var input model.MailMoveInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid request body")
		return
	}
	if err := h.service.MoveMessage(c.GetInt64("user_id"), uid, &input); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "message moved")
}

func (h *MailHandler) DeleteMessage(c *gin.Context) {
	uid, ok := mailUID(c)
	if !ok {
		return
	}
	if err := h.service.DeleteMessage(c.GetInt64("user_id"), uid, c.DefaultQuery("folder", "INBOX")); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "message deleted")
}

func (h *MailHandler) BatchMessages(c *gin.Context) {
	var input model.MailBatchInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid batch mail request")
		return
	}
	if err := h.service.BatchMessages(c.GetInt64("user_id"), &input); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "batch mail operation completed")
}

func (h *MailHandler) ListContacts(c *gin.Context) {
	includeCustomers := strings.EqualFold(strings.TrimSpace(c.Query("include_customers")), "1") ||
		strings.EqualFold(strings.TrimSpace(c.Query("include_customers")), "true")
	contacts, err := h.service.ListContacts(c.GetInt64("user_id"), c.Query("query"), includeCustomers)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, contacts)
}

func (h *MailHandler) SaveContact(c *gin.Context) {
	var input model.MailContactInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid mail contact")
		return
	}
	contact, err := h.service.SaveContact(c.GetInt64("user_id"), &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, contact)
}

func (h *MailHandler) UpdateContact(c *gin.Context) {
	contactID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || contactID <= 0 {
		response.BadRequest(c, "invalid mail contact")
		return
	}
	var input model.MailContactInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid mail contact")
		return
	}
	contact, err := h.service.UpdateContact(c.GetInt64("user_id"), contactID, &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, contact)
}

func (h *MailHandler) DeleteContact(c *gin.Context) {
	contactID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || contactID <= 0 {
		response.BadRequest(c, "invalid mail contact")
		return
	}
	if err := h.service.DeleteContact(c.GetInt64("user_id"), contactID); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "mail contact deleted")
}

func (h *MailHandler) ListSignatures(c *gin.Context) {
	signatures, err := h.service.ListSignatures(c.GetInt64("user_id"))
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, signatures)
}

func (h *MailHandler) SaveSignature(c *gin.Context) {
	var input model.MailSignatureInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid mail signature")
		return
	}
	signature, err := h.service.SaveSignature(c.GetInt64("user_id"), &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, signature)
}

func (h *MailHandler) UpdateSignature(c *gin.Context) {
	signatureID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || signatureID <= 0 {
		response.BadRequest(c, "invalid mail signature")
		return
	}
	var input model.MailSignatureInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid mail signature")
		return
	}
	signature, err := h.service.UpdateSignature(c.GetInt64("user_id"), signatureID, &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, signature)
}

func (h *MailHandler) DeleteSignature(c *gin.Context) {
	signatureID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || signatureID <= 0 {
		response.BadRequest(c, "invalid mail signature")
		return
	}
	if err := h.service.DeleteSignature(c.GetInt64("user_id"), signatureID); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "mail signature deleted")
}

func (h *MailHandler) Translate(c *gin.Context) {
	var input model.MailTranslateInput
	if err := c.ShouldBindJSON(&input); err != nil {
		response.BadRequest(c, "invalid mail translation request")
		return
	}
	result, err := h.service.TranslateText(c.GetInt64("user_id"), &input)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, result)
}

func (h *MailHandler) RunForwarding(c *gin.Context) {
	if err := h.service.RunForwardingNow(c.GetInt64("user_id")); err != nil {
		handleMailError(c, err)
		return
	}
	response.OKMsg(c, "mail forwarding check completed")
}

func (h *MailHandler) SendMessage(c *gin.Context) {
	payload, attachments, err := readMailSendRequest(c)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	var input model.MailSendInput
	if err := json.Unmarshal(payload, &input); err != nil {
		response.BadRequest(c, "invalid mail payload")
		return
	}
	userID := c.GetInt64("user_id")
	if strings.EqualFold(strings.TrimSpace(c.Query("sync")), "true") {
		result, err := h.service.SendMessage(userID, &input, attachments)
		if err != nil {
			handleMailError(c, err)
			return
		}
		response.OK(c, result)
		return
	}
	result, err := h.service.EnqueueMessage(userID, &input, attachments)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, result)
}

func (h *MailHandler) ListOutbox(c *gin.Context) {
	items, err := h.service.ListSendQueue(c.GetInt64("user_id"))
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, items)
}

func (h *MailHandler) RetryOutboxItem(c *gin.Context) {
	queueID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || queueID <= 0 {
		response.BadRequest(c, "invalid outbox queue id")
		return
	}
	item, err := h.service.RetrySendQueueItem(c.GetInt64("user_id"), queueID)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, item)
}

func (h *MailHandler) DeleteOutboxItem(c *gin.Context) {
	queueID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || queueID <= 0 {
		response.BadRequest(c, "invalid outbox queue id")
		return
	}
	if err := h.service.DeleteSendQueueItem(c.GetInt64("user_id"), queueID); err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, gin.H{"deleted": true})
}

func (h *MailHandler) SendBulkMessage(c *gin.Context) {
	payload, attachments, err := readMailSendRequest(c)
	if err != nil {
		response.BadRequest(c, err.Error())
		return
	}
	var input model.MailBulkSendInput
	if err := json.Unmarshal(payload, &input); err != nil {
		response.BadRequest(c, "invalid bulk mail payload")
		return
	}
	job, err := h.service.CreateBulkJob(c.GetInt64("user_id"), &input, attachments)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, job)
}

func (h *MailHandler) ListBulkJobs(c *gin.Context) {
	jobs, err := h.service.ListBulkJobs(c.GetInt64("user_id"))
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, jobs)
}

func (h *MailHandler) GetBulkJob(c *gin.Context) {
	jobID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || jobID <= 0 {
		response.BadRequest(c, "invalid bulk mail job id")
		return
	}
	job, err := h.service.GetBulkJob(c.GetInt64("user_id"), jobID)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, job)
}

func (h *MailHandler) CancelBulkJob(c *gin.Context) {
	jobID, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || jobID <= 0 {
		response.BadRequest(c, "invalid bulk mail job id")
		return
	}
	job, err := h.service.CancelBulkJob(c.GetInt64("user_id"), jobID)
	if err != nil {
		handleMailError(c, err)
		return
	}
	response.OK(c, job)
}

func readMailSendRequest(c *gin.Context) ([]byte, []service.MailOutgoingAttachment, error) {
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxMailSendRequestBytes)
	// Non-file fields may use this plus 10MB; the payload carries the photos
	// placed in the body as data: URIs.
	if err := c.Request.ParseMultipartForm(32 << 20); err != nil {
		return nil, nil, fmt.Errorf("邮件或附件过大")
	}
	if c.Request.MultipartForm != nil {
		defer c.Request.MultipartForm.RemoveAll()
	}
	payload := []byte(c.PostForm("payload"))
	if len(payload) == 0 {
		return nil, nil, fmt.Errorf("invalid mail payload")
	}
	attachments := make([]service.MailOutgoingAttachment, 0)
	if c.Request.MultipartForm != nil {
		for _, header := range c.Request.MultipartForm.File["attachments"] {
			file, err := header.Open()
			if err != nil {
				return nil, nil, fmt.Errorf("附件读取失败")
			}
			data, readErr := io.ReadAll(io.LimitReader(file, maxMailSendRequestBytes+1))
			_ = file.Close()
			if readErr != nil || len(data) > maxMailSendRequestBytes {
				return nil, nil, fmt.Errorf("附件读取失败或文件过大")
			}
			contentType := header.Header.Get("Content-Type")
			if contentType == "" {
				contentType = http.DetectContentType(data)
			}
			attachments = append(attachments, service.MailOutgoingAttachment{Filename: header.Filename, ContentType: contentType, Data: data})
		}
	}
	return payload, attachments, nil
}

func mailUID(c *gin.Context) (uint32, bool) {
	value, err := strconv.ParseUint(c.Param("uid"), 10, 32)
	if err != nil || value == 0 {
		response.BadRequest(c, "invalid mail uid")
		return 0, false
	}
	return uint32(value), true
}

func parseMailDateQuery(value string) (time.Time, error) {
	value = strings.TrimSpace(value)
	if value == "" {
		return time.Time{}, nil
	}
	return time.ParseInLocation("2006-01-02", value, time.Local)
}

func handleMailError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, service.ErrMailContactAccessDenied):
		response.Forbidden(c, err.Error())
	case errors.Is(err, service.ErrMailAccessDenied):
		response.Forbidden(c, err.Error())
	case errors.Is(err, service.ErrMailMessageNotFound):
		response.NotFound(c, err.Error())
	case errors.Is(err, service.ErrMailNotConfigured), errors.Is(err, service.ErrMailDisabled), errors.Is(err, service.ErrMailAccountNotConfigured):
		response.BadRequest(c, err.Error())
	default:
		message := strings.TrimSpace(err.Error())
		if message == "" {
			message = "mail operation failed"
		}
		response.BadRequest(c, message)
	}
}

// ServeMailPart serves an attachment or body image from a signed link (no
// session needed, so <img> tags, PDF tabs and native downloads work). Types
// that could run script on this origin are always sent as downloads.
func (h *MailHandler) ServeMailPart(c *gin.Context) {
	filename, contentType, data, err := h.service.OpenMailPartLink(c.Query("t"))
	if err != nil {
		if errors.Is(err, service.ErrMailPartLinkInvalid) {
			response.Forbidden(c, err.Error())
			return
		}
		handleMailError(c, err)
		return
	}
	contentType = service.MailServedContentType(contentType, data)
	if contentType == "" {
		contentType = "application/octet-stream"
	}
	disposition := "attachment"
	if c.Query("download") != "1" && service.MailInlineServable(contentType) {
		disposition = "inline"
	}
	c.Header("Content-Type", contentType)
	c.Header("Content-Disposition", mime.FormatMediaType(disposition, map[string]string{"filename": filename}))
	c.Header("X-Content-Type-Options", "nosniff")
	// A link always names the same bytes, so the frame can redraw from cache.
	c.Header("Cache-Control", "private, max-age=3600")
	http.ServeContent(c.Writer, c.Request, filename, time.Time{}, bytes.NewReader(data))
}
