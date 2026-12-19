package service

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"regexp"
	"strings"
	"sync"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

const (
	mailSendQueueWorkers           = 8
	mailSendQueueReconcileInterval = 5 * time.Second
	mailSendQueueStaleCheckEvery   = 30 * time.Second
	mailSendQueueHeartbeatInterval = 45 * time.Second
	mailSendQueueStaleAfter        = 5 * time.Minute
	mailSendQueueDefaultMaxMB      = 25
)

var smtpPermanentCodeRe = regexp.MustCompile(`(?:^|[^0-9])5(?:30|35|50|51|52|53|54)(?:[\s\-.:]|$)`)

// SetSendQueueHook registers a callback triggered whenever an outbox item changes
// state (queued / sending / sent / failed) so the owning user gets live WS updates.
func (s *MailService) SetSendQueueHook(fn func(userID int64, item *model.MailSendQueueItem)) {
	s.sendQueueHookMu.Lock()
	s.sendQueueHook = fn
	s.sendQueueHookMu.Unlock()
}

func (s *MailService) notifySendQueueUpdate(userID int64, item *model.MailSendQueueItem) {
	if item == nil || userID <= 0 {
		return
	}
	s.sendQueueHookMu.RLock()
	hook := s.sendQueueHook
	s.sendQueueHookMu.RUnlock()
	if hook != nil {
		copied := *item
		go hook(userID, &copied)
	}
}

func (s *MailService) ensureSendQueueChan() chan int64 {
	s.sendQueueInitOnce.Do(func() {
		s.sendQueueCh = make(chan int64, 512)
		s.accountSendLocks = make(map[int64]*sync.Mutex)
	})
	return s.sendQueueCh
}

func (s *MailService) accountSendLock(accountID int64) *sync.Mutex {
	s.ensureSendQueueChan()
	s.accountSendLocksMu.Lock()
	defer s.accountSendLocksMu.Unlock()
	mu, ok := s.accountSendLocks[accountID]
	if !ok {
		mu = &sync.Mutex{}
		s.accountSendLocks[accountID] = mu
	}
	return mu
}

func (s *MailService) signalSendQueue(id int64) {
	if id <= 0 {
		return
	}
	ch := s.ensureSendQueueChan()
	select {
	case ch <- id:
	default:
		// Reconciler polls PostgreSQL every 5s as durable fallback.
	}
}

// EnqueueMessage validates the outgoing email synchronously (zero SMTP latency),
// persists it durably to PostgreSQL, signals background workers, and returns immediately
// so slow mail servers never block the user from replying to other emails.
func (s *MailService) EnqueueMessage(
	userID int64,
	input *model.MailSendInput,
	attachments []MailOutgoingAttachment,
) (*model.MailSendResult, error) {
	if input == nil {
		return nil, fmt.Errorf("邮件内容不能为空")
	}
	account, err := s.repo.GetAccount(userID)
	if repo.IsMailAccountMissing(err) {
		return nil, ErrMailAccountNotConfigured
	}
	if err != nil {
		return nil, err
	}
	if !account.Enabled {
		return nil, fmt.Errorf("当前邮箱账号已停用")
	}

	// Validate recipients synchronously so malformed emails fail immediately in compose UI.
	to, _, err := parseMailAddresses(input.To)
	if err != nil || len(to) == 0 {
		return nil, fmt.Errorf("请填写有效的收件人邮箱")
	}
	if _, _, err := parseMailAddresses(input.CC); err != nil {
		return nil, fmt.Errorf("抄送地址无效: %w", err)
	}
	if _, _, err := parseMailAddresses(input.BCC); err != nil {
		return nil, fmt.Errorf("密送地址无效: %w", err)
	}

	// Validate attachments against configured limit before persisting.
	maxMB := mailSendQueueDefaultMaxMB
	if account.Provider != "alimail" {
		if settings, sErr := s.repo.GetSettings(); sErr == nil && settings != nil && settings.MaxAttachmentMB > 0 {
			maxMB = settings.MaxAttachmentMB
		}
	}
	maxBytes := int64(maxMB) << 20
	storedAtts := make([]model.MailSendQueueAttachment, 0, len(attachments))
	var totalBytes int64
	for idx, att := range attachments {
		filename := sanitizeMailFilename(att.Filename)
		if filename == "" {
			filename = fmt.Sprintf("attachment-%d", idx+1)
		}
		contentType := strings.TrimSpace(att.ContentType)
		if contentType == "" {
			contentType = "application/octet-stream"
		}
		size := int64(len(att.Data))
		if size > maxBytes {
			return nil, fmt.Errorf("附件 %s 超过 %dMB 限制", filename, maxMB)
		}
		totalBytes += size
		if totalBytes > maxBytes {
			return nil, fmt.Errorf("附件总大小超过 %dMB 限制", maxMB)
		}
		storedAtts = append(storedAtts, model.MailSendQueueAttachment{
			Filename:    filename,
			ContentType: contentType,
			SizeBytes:   len(att.Data),
			Data:        att.Data,
		})
	}

	copied := *input
	copied.HTMLBody = s.embedMailPartLinks(userID, copied.HTMLBody)
	payloadBytes, err := json.Marshal(&copied)
	if err != nil {
		return nil, err
	}

	toList := make([]string, 0, len(to))
	for _, addr := range to {
		if addr.Name != "" {
			toList = append(toList, fmt.Sprintf("%s <%s>", addr.Name, addr.Address))
		} else {
			toList = append(toList, addr.Address)
		}
	}
	toSummary := strings.Join(toList, ", ")
	if runes := []rune(toSummary); len(runes) > 300 {
		toSummary = string(runes[:297]) + "..."
	}
	subject := strings.TrimSpace(copied.Subject)
	if subject == "" {
		subject = "(无主题)"
	}

	item, err := s.repo.CreateSendQueueItem(
		userID,
		account.ID,
		account.EmailAddress,
		subject,
		toSummary,
		payloadBytes,
		storedAtts,
	)
	if err != nil {
		return nil, err
	}

	s.notifySendQueueUpdate(userID, item)
	s.signalSendQueue(item.ID)

	return &model.MailSendResult{
		SentAt:    item.CreatedAt,
		Queued:    true,
		QueueID:   item.ID,
		Status:    item.Status,
		QueueItem: item,
	}, nil
}

func (s *MailService) ListSendQueue(userID int64) ([]model.MailSendQueueItem, error) {
	return s.repo.ListSendQueueItems(userID, 40)
}

func (s *MailService) RetrySendQueueItem(userID, queueID int64) (*model.MailSendQueueItem, error) {
	if queueID <= 0 {
		return nil, fmt.Errorf("发件队列记录不存在")
	}
	item, err := s.repo.RetrySendQueueItem(userID, queueID)
	if err != nil {
		return nil, err
	}
	s.notifySendQueueUpdate(userID, item)
	s.signalSendQueue(item.ID)
	return item, nil
}

func (s *MailService) DeleteSendQueueItem(userID, queueID int64) error {
	if queueID <= 0 {
		return fmt.Errorf("发件队列记录不存在")
	}
	return s.repo.DeleteSendQueueItem(userID, queueID)
}

func (s *MailService) StartSendQueueWorkers(ctx context.Context) {
	if ctx == nil {
		ctx = context.Background()
	}
	ch := s.ensureSendQueueChan()
	// Immediately recover any rows left over from a restart.
	s.reconcileSendQueue(true)

	for i := 0; i < mailSendQueueWorkers; i++ {
		workerID := i + 1
		go func() {
			for {
				select {
				case <-ctx.Done():
					return
				case id := <-ch:
					s.processSendQueueItem(id, workerID)
				}
			}
		}()
	}

	go func() {
		ticker := time.NewTicker(mailSendQueueReconcileInterval)
		staleTicker := time.NewTicker(mailSendQueueStaleCheckEvery)
		cleanupTicker := time.NewTicker(6 * time.Hour)
		defer ticker.Stop()
		defer staleTicker.Stop()
		defer cleanupTicker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-staleTicker.C:
				s.reconcileSendQueue(true)
			case <-ticker.C:
				s.reconcileSendQueue(false)
			case <-cleanupTicker.C:
				s.repo.CleanupOldSendQueueItems()
			}
		}
	}()
}

func (s *MailService) reconcileSendQueue(recoverStale bool) {
	if s.repo == nil {
		return
	}
	if recoverStale {
		if _, err := s.repo.RecoverStaleSendQueueItems(time.Now().Add(-mailSendQueueStaleAfter)); err != nil {
			log.Printf("mail send queue recover stale: %v", err)
		}
	}
	ids, err := s.repo.ListDueSendQueueIDs(50)
	if err != nil {
		log.Printf("mail send queue list due: %v", err)
		return
	}
	for _, id := range ids {
		s.signalSendQueue(id)
	}
}

func (s *MailService) processSendQueueItem(queueID int64, workerID int) {
	item, payloadBytes, claimed, err := s.repo.ClaimSendQueueItem(queueID)
	if err != nil {
		log.Printf("mail send worker %d claim %d: %v", workerID, queueID, err)
		return
	}
	if !claimed || item == nil {
		return
	}
	s.notifySendQueueUpdate(item.UserID, item)

	var input model.MailSendInput
	if err := json.Unmarshal(payloadBytes, &input); err != nil {
		if updated, uErr := s.repo.MarkSendQueueFailure(item.ID, "邮件数据损坏，请重新发送", 0, true); uErr == nil {
			s.notifySendQueueUpdate(item.UserID, updated)
		}
		return
	}

	account, err := s.repo.GetAccountByID(item.UserID, item.AccountID)
	if err != nil {
		if updated, uErr := s.repo.MarkSendQueueFailure(item.ID, "发件邮箱账号不存在或已被删除", 0, true); uErr == nil {
			s.notifySendQueueUpdate(item.UserID, updated)
		}
		return
	}

	storedAtts, err := s.repo.ListSendQueueAttachments(item.ID)
	if err != nil {
		if updated, uErr := s.repo.MarkSendQueueFailure(item.ID, "读取队列附件失败: "+cleanMailError(err), 10*time.Second, false); uErr == nil {
			s.notifySendQueueUpdate(item.UserID, updated)
		}
		return
	}
	attachments := make([]MailOutgoingAttachment, 0, len(storedAtts))
	for _, att := range storedAtts {
		attachments = append(attachments, MailOutgoingAttachment{
			Filename:    att.Filename,
			ContentType: att.ContentType,
			Data:        att.Data,
		})
	}

	// ClaimSendQueueItem already enforces at-most-one active 'sending' row per
	// account in PostgreSQL; keep a lightweight heartbeat alive while delivering
	// large attachments and immediately chain-signal the next queued item for this
	// account once done.
	defer func(accID int64) {
		if nextID, nextErr := s.repo.NextDueSendQueueIDForAccount(accID); nextErr == nil && nextID > 0 {
			s.signalSendQueue(nextID)
		}
	}(item.AccountID)

	stopHeartbeat := make(chan struct{})
	go func(qID int64) {
		tk := time.NewTicker(mailSendQueueHeartbeatInterval)
		defer tk.Stop()
		for {
			select {
			case <-stopHeartbeat:
				return
			case <-tk.C:
				_ = s.repo.TouchSendQueueHeartbeat(qID)
			}
		}
	}(item.ID)

	result, sendErr := s.sendMessageForAccount(account, &input, attachments)
	close(stopHeartbeat)

	if sendErr != nil {
		msg := cleanMailError(sendErr)
		permanent := isPermanentMailSendError(sendErr)
		retryDelay := time.Duration(item.Attempts*item.Attempts*5) * time.Second
		if retryDelay < 5*time.Second {
			retryDelay = 5 * time.Second
		}
		if retryDelay > 30*time.Second {
			retryDelay = 30 * time.Second
		}
		updated, uErr := s.repo.MarkSendQueueFailure(item.ID, msg, retryDelay, permanent)
		if uErr == nil {
			s.notifySendQueueUpdate(item.UserID, updated)
		}
		log.Printf("mail send worker %d queue %d attempt %d/%d failed (permanent=%v): %s",
			workerID, item.ID, item.Attempts, item.MaxAttempts, permanent, msg)
		return
	}

	msgID := ""
	sentAt := time.Now()
	if result != nil {
		msgID = result.MessageID
		if !result.SentAt.IsZero() {
			sentAt = result.SentAt
		}
	}
	updated, uErr := s.repo.MarkSendQueueSent(item.ID, msgID, sentAt)
	if uErr != nil {
		log.Printf("mail send worker %d mark sent %d: %v", workerID, item.ID, uErr)
		return
	}
	s.notifySendQueueUpdate(item.UserID, updated)
}

func isPermanentMailSendError(err error) bool {
	if err == nil {
		return false
	}
	raw := err.Error()
	if smtpPermanentCodeRe.MatchString(raw) {
		return true
	}
	lower := strings.ToLower(raw)
	permanentSignals := []string{
		"authentication failed", "invalid login", "invalid credentials",
		"已停用", "无效", "请填写有效", "超过", "未配置", "未启用",
		"recipient address rejected", "user unknown", "mailbox unavailable",
	}
	for _, sig := range permanentSignals {
		if strings.Contains(lower, sig) {
			return true
		}
	}
	return false
}
