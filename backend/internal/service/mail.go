package service

import (
	"bytes"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"html"
	"net"
	"net/http"
	stdmail "net/mail"
	"net/smtp"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/emersion/go-imap"
	imapclient "github.com/emersion/go-imap/client"
	gomail "github.com/emersion/go-message/mail"
	"github.com/microcosm-cc/bluemonday"
	"github.com/redis/go-redis/v9"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

const (
	mailConnectionTimeout = 20 * time.Second
	mailMaxRawMessageSize = 64 << 20
)

// MailAttachmentStore persists attachment bytes in object storage so the
// browser can load them from a signed URL (with range support) instead of
// buffering the whole file through the JSON API.
type MailAttachmentStore interface {
	StoreOrReuseFile(filename, contentType string, data []byte, userID int64) (*model.Attachment, string, error)
}

var (
	ErrMailAttachmentStoreUnavailable = errors.New("附件存储尚未配置，无法生成预览链接")
	ErrMailNotConfigured              = errors.New("邮件服务器尚未配置")
	ErrMailDisabled                   = errors.New("邮件服务尚未启用")
	ErrMailAccountNotConfigured       = errors.New("当前员工尚未绑定邮箱")
	ErrMailAccessDenied               = errors.New("没有权限管理邮件配置")
	ErrMailContactAccessDenied        = errors.New("只有管理员可以查看 ERP 客户通讯录")
	ErrMailMessageNotFound            = errors.New("邮件不存在或已被移动")
)

type MailOutgoingAttachment struct {
	Filename    string
	ContentType string
	Data        []byte
}

type MailService struct {
	repo          *repo.MailRepo
	permSvc       *PermissionService
	aiSvc         *AIService
	tradeSvc      *TradeService
	encryptionKey [32]byte
	htmlPolicy    *bluemonday.Policy
	aliTokenMu    sync.Mutex
	aliTokens     map[int64]aliMailToken
	aliTokenCalls map[int64]*aliMailTokenCall
	aliContactMu  sync.Mutex
	aliContacts   map[int64]aliMailContactCache
	aliFolderMu   sync.Mutex
	aliFolders    map[int64]aliMailFolderCache
	aliFolderGen  map[int64]uint64
	imapPoolMu    sync.Mutex
	imapPool      map[int64][]*pooledIMAPConn
	imapPoolGen   map[int64]uint64
	imapLeases    map[int64]chan struct{}
	imapFolderMu  sync.Mutex
	imapFolders   map[int64]imapFolderCacheEntry
	imapFolderGen map[int64]uint64
	detailCacheMu sync.Mutex
	detailCache   map[mailDetailCacheKey]mailDetailCacheEntry
	summaryMu     sync.Mutex
	summaryCache  map[int64]mailSummaryCacheEntry
	summaryCalls  map[int64]*mailSummaryCall
	summaryGen    map[int64]uint64
	statusWriteMu sync.Mutex
	statusWriteAt map[int64]time.Time
	harvestMu     sync.Mutex
	harvestSeen   map[string]time.Time
	aliHTTPMu     sync.Mutex
	aliHTTPClient map[string]*http.Client
	aliRateMu     sync.Mutex
	aliRateNext   time.Time
	rdb           *redis.Client
	// proxyOverrideProvider returns the XTLS core entry point for mail traffic;
	// see resolveMailRoute for how it combines with the mailbox proxy mode.
	proxyOverrideProvider func(forced bool) *model.MailServerSettings
	bulkSendSem           chan struct{}
	saveToSentSem         chan struct{}
	forwardLocksMu        sync.Mutex
	forwardLocks          map[int64]*sync.Mutex

	attachmentCacheOnce sync.Once
	attachmentCache     *mailAttachmentCache
	partIndexOnce       sync.Once
	partIndex           *mailPartIndex
	messageLocksMu      sync.Mutex
	messageLocks        map[mailAttachmentCacheKey]*mailMessageLock

	attachmentStore MailAttachmentStore

	sendQueueInitOnce  sync.Once
	sendQueueCh        chan int64
	accountSendLocksMu sync.Mutex
	accountSendLocks   map[int64]*sync.Mutex
	sendQueueHookMu    sync.RWMutex
	sendQueueHook      func(userID int64, item *model.MailSendQueueItem)
}

// SetAttachmentStore wires the object storage used to hand mail attachments to
// the browser as signed URLs. Without it the download endpoint still works.
func (s *MailService) SetAttachmentStore(store MailAttachmentStore) { s.attachmentStore = store }

type mailSession struct {
	settings *model.MailServerSettings
	account  *model.MailAccount
	password string
}

func (s *MailService) SetAIService(aiSvc *AIService) { s.aiSvc = aiSvc }

func (s *MailService) SetTradeService(tradeSvc *TradeService) { s.tradeSvc = tradeSvc }

type imapFolderCacheEntry struct {
	Folders    []model.MailFolder
	SentFolder string
	ExpiresAt  time.Time
}

type mailDetailCacheKey struct {
	accountID int64
	folder    string
	uid       uint32
}

type mailDetailCacheEntry struct {
	Detail    *model.MailMessageDetail
	ExpiresAt time.Time
}

func (s *MailService) markAccountHealthy(accountID int64, force bool) {
	if accountID <= 0 || s.repo == nil {
		return
	}
	now := time.Now()
	if !force {
		s.statusWriteMu.Lock()
		if s.statusWriteAt == nil {
			s.statusWriteAt = make(map[int64]time.Time)
		}
		if last, ok := s.statusWriteAt[accountID]; ok && now.Sub(last) < 60*time.Second {
			s.statusWriteMu.Unlock()
			return
		}
		s.statusWriteAt[accountID] = now
		s.statusWriteMu.Unlock()
	} else {
		s.statusWriteMu.Lock()
		if s.statusWriteAt == nil {
			s.statusWriteAt = make(map[int64]time.Time)
		}
		s.statusWriteAt[accountID] = now
		s.statusWriteMu.Unlock()
	}
	_ = s.repo.UpdateAccountStatus(accountID, false, true, "")
}

func normalizeMailCacheFolder(folder string) string {
	trimmed := strings.TrimSpace(folder)
	if strings.EqualFold(trimmed, imap.InboxName) {
		return imap.InboxName
	}
	return trimmed
}

func (s *MailService) invalidateIMAPFolders(accountID int64) {
	s.imapFolderMu.Lock()
	if s.imapFolderGen == nil {
		s.imapFolderGen = make(map[int64]uint64)
	}
	s.imapFolderGen[accountID]++
	delete(s.imapFolders, accountID)
	s.imapFolderMu.Unlock()
}

func (s *MailService) cachedSentFolder(accountID int64) string {
	s.imapFolderMu.Lock()
	defer s.imapFolderMu.Unlock()
	if entry, ok := s.imapFolders[accountID]; ok && entry.SentFolder != "" {
		return entry.SentFolder
	}
	return ""
}

func (s *MailService) cacheIMAPFolders(accountID int64, folders []model.MailFolder) {
	s.cacheIMAPFoldersIfGen(accountID, folders, 0, false)
}

func (s *MailService) cacheIMAPFoldersIfGen(accountID int64, folders []model.MailFolder, expectedGen uint64, checkGen bool) {
	sentFolder := folderForRole(folders, "sent")
	s.imapFolderMu.Lock()
	if checkGen && s.imapFolderGen != nil && s.imapFolderGen[accountID] != expectedGen {
		s.imapFolderMu.Unlock()
		return
	}
	if s.imapFolders == nil {
		s.imapFolders = make(map[int64]imapFolderCacheEntry)
	}
	s.imapFolders[accountID] = imapFolderCacheEntry{
		Folders:    append([]model.MailFolder(nil), folders...),
		SentFolder: sentFolder,
		ExpiresAt:  time.Now().Add(30 * time.Second),
	}
	s.imapFolderMu.Unlock()
}

func (s *MailService) getCachedMessageDetail(accountID int64, folder string, uid uint32) (*model.MailMessageDetail, bool) {
	s.detailCacheMu.Lock()
	defer s.detailCacheMu.Unlock()
	if s.detailCache == nil {
		return nil, false
	}
	key := mailDetailCacheKey{accountID: accountID, folder: normalizeMailCacheFolder(folder), uid: uid}
	entry, ok := s.detailCache[key]
	if !ok || time.Now().After(entry.ExpiresAt) || entry.Detail == nil {
		delete(s.detailCache, key)
		return nil, false
	}
	cloned := *entry.Detail
	return &cloned, true
}

func (s *MailService) putCachedMessageDetail(accountID int64, folder string, uid uint32, detail *model.MailMessageDetail) {
	if detail == nil || accountID <= 0 || uid == 0 {
		return
	}
	now := time.Now()
	cloned := *detail
	s.detailCacheMu.Lock()
	defer s.detailCacheMu.Unlock()
	if s.detailCache == nil {
		s.detailCache = make(map[mailDetailCacheKey]mailDetailCacheEntry)
	}
	if len(s.detailCache) >= 120 {
		for k, v := range s.detailCache {
			if now.After(v.ExpiresAt) {
				delete(s.detailCache, k)
			}
		}
		if len(s.detailCache) >= 120 {
			for k := range s.detailCache {
				delete(s.detailCache, k)
				if len(s.detailCache) < 96 {
					break
				}
			}
		}
	}
	s.detailCache[mailDetailCacheKey{accountID: accountID, folder: normalizeMailCacheFolder(folder), uid: uid}] = mailDetailCacheEntry{
		Detail:    &cloned,
		ExpiresAt: now.Add(5 * time.Minute),
	}
}

func (s *MailService) invalidateCachedMessageDetail(accountID int64, folder string, uid uint32) {
	s.detailCacheMu.Lock()
	defer s.detailCacheMu.Unlock()
	if s.detailCache == nil {
		return
	}
	normalized := normalizeMailCacheFolder(folder)
	if normalized == "" || uid == 0 {
		for k := range s.detailCache {
			if k.accountID == accountID && (normalized == "" || k.folder == normalized) && (uid == 0 || k.uid == uid) {
				delete(s.detailCache, k)
			}
		}
		return
	}
	delete(s.detailCache, mailDetailCacheKey{accountID: accountID, folder: normalized, uid: uid})
}

// invalidateMailboxState invalidates folder unread caches, summary caches and
// optionally message-detail caches for the given account AND any sibling ERP
// bindings pointing at the same mailbox address (e.g. shared team inboxes).
func (s *MailService) invalidateMailboxState(account *model.MailAccount, invalidateDetail bool, folder string, uids ...uint32) {
	if account == nil {
		return
	}
	targets := []model.MailAccount{*account}
	if s.repo != nil && strings.TrimSpace(account.EmailAddress) != "" {
		if siblings, err := s.repo.ListAccountsByProviderEmail(account.Provider, account.EmailAddress); err == nil {
			seen := map[int64]struct{}{account.ID: {}}
			for _, sibling := range siblings {
				if _, ok := seen[sibling.ID]; !ok {
					seen[sibling.ID] = struct{}{}
					targets = append(targets, sibling)
				}
			}
		}
	}
	seenUsers := make(map[int64]struct{}, len(targets))
	for _, target := range targets {
		if target.Provider == "alimail" {
			s.invalidateAliMailFolders(target.ID)
		} else {
			s.invalidateIMAPFolders(target.ID)
		}
		if invalidateDetail {
			if len(uids) == 0 {
				s.invalidateCachedMessageDetail(target.ID, folder, 0)
			} else {
				for _, uid := range uids {
					s.invalidateCachedMessageDetail(target.ID, folder, uid)
				}
			}
		}
		if target.UserID > 0 {
			if _, ok := seenUsers[target.UserID]; !ok {
				seenUsers[target.UserID] = struct{}{}
				s.invalidateSummaryCache(target.UserID)
			}
		}
	}
}

func (s *MailService) harvestCorrespondentsAsync(userID int64, ownAddress string, entries []model.MailAddress) {
	if userID <= 0 || len(entries) == 0 || s.repo == nil {
		return
	}
	ownLower := strings.ToLower(strings.TrimSpace(ownAddress))
	now := time.Now()
	filtered := make([]model.MailAddress, 0, len(entries))
	s.harvestMu.Lock()
	if s.harvestSeen == nil {
		s.harvestSeen = make(map[string]time.Time)
	}
	if len(s.harvestSeen) > 4000 {
		for k, t := range s.harvestSeen {
			if now.Sub(t) > 30*time.Minute {
				delete(s.harvestSeen, k)
			}
		}
	}
	for _, entry := range entries {
		addr := strings.ToLower(strings.TrimSpace(entry.Address))
		if addr == "" || !strings.Contains(addr, "@") || addr == ownLower {
			continue
		}
		if strings.HasPrefix(addr, "noreply@") || strings.HasPrefix(addr, "no-reply@") || strings.HasPrefix(addr, "mailer-daemon@") || strings.HasPrefix(addr, "postmaster@") {
			continue
		}
		seenKey := fmt.Sprintf("%d:%s", userID, addr)
		if last, ok := s.harvestSeen[seenKey]; ok && now.Sub(last) < 30*time.Minute {
			continue
		}
		s.harvestSeen[seenKey] = now
		filtered = append(filtered, model.MailAddress{Name: strings.TrimSpace(entry.Name), Address: addr})
	}
	s.harvestMu.Unlock()
	if len(filtered) == 0 {
		return
	}
	go func() {
		_ = s.repo.EnsureContactsIfMissing(userID, filtered)
	}()
}

func NewMailService(mailRepo *repo.MailRepo, permSvc *PermissionService, encryptionSecret string) *MailService {
	return &MailService{
		repo:          mailRepo,
		permSvc:       permSvc,
		encryptionKey: sha256.Sum256([]byte(encryptionSecret + ":mail-account")),
		htmlPolicy:    newMailHTMLPolicy(),
		aliTokens:     make(map[int64]aliMailToken),
		aliTokenCalls: make(map[int64]*aliMailTokenCall),
		aliContacts:   make(map[int64]aliMailContactCache),
		aliFolders:    make(map[int64]aliMailFolderCache),
		aliFolderGen:  make(map[int64]uint64),
		imapFolders:   make(map[int64]imapFolderCacheEntry),
		imapFolderGen: make(map[int64]uint64),
		detailCache:   make(map[mailDetailCacheKey]mailDetailCacheEntry),
		summaryGen:    make(map[int64]uint64),
		statusWriteAt: make(map[int64]time.Time),
		harvestSeen:   make(map[string]time.Time),
		aliHTTPClient: make(map[string]*http.Client),
		bulkSendSem:   make(chan struct{}, 4),
		saveToSentSem: make(chan struct{}, 2),
	}
}

func (s *MailService) SetRedisClient(rdb *redis.Client) { s.rdb = rdb }

func newMailHTMLPolicy() *bluemonday.Policy {
	policy := bluemonday.UGCPolicy()
	policy.AllowDataURIImages()

	// Color keywords include system colors such as Excel's "windowtext".
	colorValue := regexp.MustCompile(`(?i)^(?:#[0-9a-f]{3,8}|rgba?\(\s*[0-9.]+%?(?:\s*,\s*[0-9.]+%?){2}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|[a-z]{3,24})$`)
	fontFamily := regexp.MustCompile(`^[\p{L}\p{N}\s,'"_-]{1,120}$`)
	fontSize := regexp.MustCompile(`(?i)^(?:xx-small|x-small|small|medium|large|x-large|xx-large|smaller|larger|(?:[0-9]{1,3}(?:\.[0-9]{1,2})?|\.[0-9]{1,2})(?:px|pt|em|rem|%))$`)
	number := `(?:[0-9]{1,4}(?:\.[0-9]{1,3})?|\.[0-9]{1,3})`
	unit := `(?:px|pt|em|rem|%|cm|mm|in)`
	lengthValue := regexp.MustCompile(`(?i)^(?:0|auto|` + number + unit + `)$`)
	spacingPart := `(?:0|auto|-?` + number + unit + `)`
	spacingValue := regexp.MustCompile(`(?i)^` + spacingPart + `(?:\s+` + spacingPart + `){0,3}$`)
	lineHeight := regexp.MustCompile(`(?i)^(?:normal|[0-9](?:\.[0-9]{1,2})?|[0-9]{1,3}(?:\.[0-9]{1,2})?(?:px|pt|em|rem|%))$`)
	// Width, style and color in any order: "1px solid #ccc", Excel's
	// ".5pt solid windowtext", Outlook's "solid windowtext 1.0pt".
	borderWidth := `(?:0|thin|medium|thick|(?:[0-9]{1,2}(?:\.[0-9]{1,3})?|\.[0-9]{1,3})(?:px|pt|em))`
	borderStyle := `(?:none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)`
	borderColor := `(?:#[0-9a-f]{3,8}|rgba?\([0-9.,%\s]+\)|[a-z]{3,24})`
	borderPart := `(?:` + borderWidth + `|` + borderStyle + `|` + borderColor + `)`
	borderValue := regexp.MustCompile(`(?i)^` + borderPart + `(?:\s+` + borderPart + `){0,2}$`)
	borderWidths := regexp.MustCompile(`(?i)^` + borderWidth + `(?:\s+` + borderWidth + `){0,3}$`)
	borderStyles := regexp.MustCompile(`(?i)^` + borderStyle + `(?:\s+` + borderStyle + `){0,3}$`)

	policy.AllowStyles("color", "background-color", "background", "border-color", "border-top-color", "border-right-color", "border-bottom-color", "border-left-color").Matching(colorValue).Globally()
	policy.AllowStyles("font-family").Matching(fontFamily).Globally()
	policy.AllowStyles("font-size").Matching(fontSize).Globally()
	policy.AllowStyles("font-weight").MatchingEnum("normal", "bold", "bolder", "lighter", "100", "200", "300", "400", "500", "600", "700", "800", "900").Globally()
	policy.AllowStyles("font-style").MatchingEnum("normal", "italic").Globally()
	policy.AllowStyles("text-decoration").Matching(regexp.MustCompile(`(?i)^(?:none|underline|line-through|underline line-through)$`)).Globally()
	policy.AllowStyles("text-align").MatchingEnum("left", "center", "right", "justify").Globally()
	policy.AllowStyles("vertical-align").MatchingEnum("top", "middle", "bottom", "baseline").Globally()
	policy.AllowStyles("line-height").Matching(lineHeight).Globally()
	policy.AllowStyles("letter-spacing").Matching(lengthValue).Globally()
	policy.AllowStyles("width", "min-width", "max-width", "height", "min-height", "max-height").Matching(lengthValue).Globally()
	policy.AllowStyles("margin", "margin-top", "margin-right", "margin-bottom", "margin-left", "padding", "padding-top", "padding-right", "padding-bottom", "padding-left").Matching(spacingValue).Globally()
	policy.AllowStyles("border", "border-top", "border-right", "border-bottom", "border-left").Matching(borderValue).Globally()
	policy.AllowStyles("border-width", "border-top-width", "border-right-width", "border-bottom-width", "border-left-width").Matching(borderWidths).Globally()
	policy.AllowStyles("border-style", "border-top-style", "border-right-style", "border-bottom-style", "border-left-style").Matching(borderStyles).Globally()
	policy.AllowStyles("border-radius", "border-spacing", "text-indent").Matching(spacingValue).Globally()
	policy.AllowStyles("border-collapse").MatchingEnum("collapse", "separate").OnElements("table")
	policy.AllowStyles("table-layout").MatchingEnum("auto", "fixed").OnElements("table")
	policy.AllowStyles("text-transform").MatchingEnum("none", "uppercase", "lowercase", "capitalize").Globally()
	policy.AllowStyles("overflow").MatchingEnum("visible", "hidden", "auto").Globally()
	policy.AllowStyles("overflow-wrap", "word-wrap").MatchingEnum("normal", "break-word", "anywhere").Globally()
	policy.AllowStyles("display").MatchingEnum("block", "inline", "inline-block", "table", "table-row", "table-cell").Globally()
	policy.AllowStyles("white-space").MatchingEnum("normal", "nowrap", "pre", "pre-wrap", "pre-line").Globally()
	policy.AllowStyles("word-break").MatchingEnum("normal", "break-all", "keep-all", "break-word").Globally()
	policy.AllowStyles("float").MatchingEnum("none", "left", "right").Globally()
	policy.AllowStyles("clear").MatchingEnum("none", "left", "right", "both").Globally()
	policy.AllowStyles("object-fit").MatchingEnum("contain", "cover", "fill", "none", "scale-down").OnElements("img")

	policy.AllowElements("font")
	policy.AllowAttrs("color").Matching(colorValue).OnElements("font")
	policy.AllowAttrs("face").Matching(fontFamily).OnElements("font")
	policy.AllowAttrs("size").Matching(regexp.MustCompile(`^[1-7]$`)).OnElements("font")
	policy.AllowAttrs("role").Matching(regexp.MustCompile(`(?i)^presentation$`)).OnElements("table")
	policy.AllowAttrs("cellpadding", "cellspacing", "border").Matching(regexp.MustCompile(`^[0-9]{1,3}$`)).OnElements("table")
	// Table layouts of newsletters and Excel/Outlook mail rely on these.
	policy.AllowAttrs("bgcolor", "bordercolor").Matching(colorValue).OnElements("table", "thead", "tbody", "tfoot", "tr", "td", "th")
	policy.AllowAttrs("align").Matching(regexp.MustCompile(`(?i)^(?:left|center|right)$`)).OnElements("table", "div", "p", "h1", "h2", "h3", "h4", "h5", "h6")
	policy.AllowAttrs("align").Matching(regexp.MustCompile(`(?i)^(?:left|right|top|middle|bottom)$`)).OnElements("img")
	policy.AllowAttrs("width", "height").Matching(regexp.MustCompile(`^[0-9]{1,4}(?:\.[0-9]+)?%?$`)).OnElements("table", "tr", "td", "th", "col", "colgroup", "img")
	policy.AllowAttrs("span").Matching(regexp.MustCompile(`^[0-9]{1,3}$`)).OnElements("col", "colgroup")
	policy.AllowAttrs("target").Matching(regexp.MustCompile(`(?i)^_(?:blank|self)$`)).OnElements("a")

	return policy
}

func (s *MailService) GetSettings(userID int64) (*model.MailServerSettings, error) {
	if err := s.requireAdmin(userID); err != nil {
		return nil, err
	}
	return s.repo.GetSettings()
}

func (s *MailService) UpdateSettings(userID int64, input *model.MailServerSettings) (*model.MailServerSettings, error) {
	if err := s.requireAdmin(userID); err != nil {
		return nil, err
	}
	if input == nil {
		return nil, fmt.Errorf("邮件服务器配置不能为空")
	}
	current, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	settings := *input
	settings.IMAPHost = normalizeMailHost(settings.IMAPHost)
	settings.SMTPHost = normalizeMailHost(settings.SMTPHost)
	settings.DefaultDomain = strings.TrimSpace(strings.ToLower(settings.DefaultDomain))
	settings.IMAPSecurity = normalizeMailSecurity(settings.IMAPSecurity)
	settings.SMTPSecurity = normalizeMailSecurity(settings.SMTPSecurity)
	settings.ProxyType = normalizeMailProxyType(settings.ProxyType)
	settings.ProxyHost = normalizeMailHost(settings.ProxyHost)
	settings.ProxyUsername = strings.TrimSpace(settings.ProxyUsername)
	if settings.IMAPPort == 0 {
		settings.IMAPPort = 993
	}
	if settings.SMTPPort == 0 {
		settings.SMTPPort = 465
	}
	if settings.MaxAttachmentMB == 0 {
		settings.MaxAttachmentMB = 25
	}
	settings.ProxyPasswordEncrypted = current.ProxyPasswordEncrypted
	if settings.ProxyType == "none" {
		settings.ProxyHost = ""
		settings.ProxyPort = 0
		settings.ProxyUsername = ""
		settings.ProxyPasswordEncrypted = ""
	} else if settings.ProxyPassword != "" {
		settings.ProxyPasswordEncrypted, err = s.encryptSecret(settings.ProxyPassword)
		if err != nil {
			return nil, err
		}
	} else if !settings.ProxyPasswordConfigured {
		settings.ProxyPasswordEncrypted = ""
	}
	if err := validateMailSettings(&settings); err != nil {
		return nil, err
	}
	if err := s.repo.UpdateSettings(userID, &settings); err != nil {
		return nil, err
	}
	s.resetAliMailHTTPClients()
	s.invalidateAllIMAPPools()
	return s.repo.GetSettings()
}

func (s *MailService) ListAccounts(userID int64) ([]model.MailAccount, error) {
	if err := s.requireAdmin(userID); err != nil {
		return nil, err
	}
	return s.repo.ListAccounts()
}

func (s *MailService) GetOwnAccount(userID int64) (*model.MailAccount, error) {
	account, err := s.repo.GetAccount(userID)
	if repo.IsMailAccountMissing(err) {
		return nil, nil
	}
	return account, err
}

func (s *MailService) ListOwnAccounts(userID int64) ([]model.MailAccount, error) {
	return s.repo.ListOwnAccounts(userID)
}

func (s *MailService) SaveOwnAccount(userID int64, input *model.MailAccountInput) (*model.MailAccount, error) {
	accountID := int64(0)
	if current, err := s.repo.GetAccount(userID); err == nil {
		accountID = current.ID
	} else if !repo.IsMailAccountMissing(err) {
		return nil, err
	}
	return s.saveOwnAccount(userID, accountID, input)
}

func (s *MailService) CreateOwnAccount(userID int64, input *model.MailAccountInput) (*model.MailAccount, error) {
	return s.saveOwnAccount(userID, 0, input)
}

func (s *MailService) UpdateOwnAccount(userID, accountID int64, input *model.MailAccountInput) (*model.MailAccount, error) {
	if accountID <= 0 {
		return nil, fmt.Errorf("邮箱账号不存在")
	}
	return s.saveOwnAccount(userID, accountID, input)
}

func (s *MailService) saveOwnAccount(userID, accountID int64, input *model.MailAccountInput) (*model.MailAccount, error) {
	defer s.invalidateMailUserParts(userID)
	account, secret, err := s.accountFromInput(userID, accountID, input)
	if err != nil {
		return nil, err
	}
	if err := s.verifyMailAccount(account, secret); err != nil {
		return nil, err
	}
	now := time.Now()
	account.LastVerifiedAt = &now
	account.LastError = ""
	if account.Provider == "alimail" {
		encrypted, encryptErr := s.encryptSecret(secret)
		if encryptErr != nil {
			return nil, encryptErr
		}
		account.ClientSecretEncrypted = encrypted
		account.ClientSecretConfigured = true
		account.PasswordEncrypted = ""
		account.PasswordConfigured = false
	} else {
		encrypted, encryptErr := s.encryptSecret(secret)
		if encryptErr != nil {
			return nil, encryptErr
		}
		account.PasswordEncrypted = encrypted
		account.PasswordConfigured = true
		account.ClientSecretEncrypted = ""
		account.ClientSecretConfigured = false
		settings, settingsErr := s.activeSettings()
		if settingsErr != nil {
			return nil, settingsErr
		}
		if account.AutoForwardEnabled && account.ForwardUIDValidity == 0 {
			uidValidity, lastUID, cursorErr := s.currentInboxCursor(settings, account, secret)
			if cursorErr != nil {
				return nil, fmt.Errorf("自动转发初始化失败: %w", cursorErr)
			}
			account.ForwardUIDValidity = uidValidity
			account.ForwardLastUID = lastUID
		}
	}
	if err := s.repo.SaveAccount(account); err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "idx_mail_accounts_user_provider_address") {
			return nil, fmt.Errorf("该邮箱已经绑定，无需重复添加")
		}
		return nil, err
	}
	s.invalidateAliMailToken(account.ID)
	return s.repo.GetAccountByID(userID, account.ID)
}

func (s *MailService) TestOwnAccount(userID int64, input *model.MailAccountInput) (*model.MailConnectionTest, error) {
	accountID := int64(0)
	if input != nil {
		accountID = input.ID
	}
	if accountID == 0 && mailAccountInputIsEmpty(input) {
		if current, err := s.repo.GetAccount(userID); err == nil {
			accountID = current.ID
		}
	}
	account, secret, err := s.accountFromInput(userID, accountID, input)
	if err != nil {
		return nil, err
	}
	if account.Provider == "alimail" {
		if err := s.verifyAliMailAccount(account, secret); err != nil {
			return &model.MailConnectionTest{Provider: "alimail", Message: cleanMailError(err)}, err
		}
		return &model.MailConnectionTest{APIConnected: true, Provider: "alimail", Message: "阿里邮箱 OpenAPI 认证与邮箱访问均正常"}, nil
	}
	settings, err := s.activeSettings()
	if err != nil {
		return nil, err
	}
	result := &model.MailConnectionTest{Provider: "imap"}
	// The probe connection is deliberately not pooled: it authenticates
	// credentials that may be about to change.
	imapConn, err := s.connectIMAP(settings, account, account.LoginUsername, secret)
	if err != nil {
		result.Message = "IMAP 连接失败: " + cleanMailError(err)
		return result, fmt.Errorf("%s", result.Message)
	}
	result.IMAPConnected = true
	_ = imapConn.Logout()
	smtpConn, err := s.connectSMTP(settings, account, account.LoginUsername, secret)
	if err != nil {
		result.Message = "SMTP 连接失败: " + cleanMailError(err)
		return result, fmt.Errorf("%s", result.Message)
	}
	result.SMTPConnected = true
	result.Message = "IMAP 收件与 SMTP 发件连接均正常"
	_ = smtpConn.Quit()
	return result, nil
}

func mailAccountInputIsEmpty(input *model.MailAccountInput) bool {
	if input == nil {
		return true
	}
	return strings.TrimSpace(input.Provider) == "" &&
		strings.TrimSpace(input.EmailAddress) == "" &&
		strings.TrimSpace(input.LoginUsername) == "" &&
		strings.TrimSpace(input.Password) == "" &&
		strings.TrimSpace(input.ClientID) == "" &&
		strings.TrimSpace(input.ClientSecret) == ""
}

func (s *MailService) DeleteOwnAccount(userID int64) error {
	defer s.invalidateMailUserParts(userID)
	account, _ := s.repo.GetAccount(userID)
	err := s.repo.DeleteAccount(userID, 0)
	if account != nil {
		s.invalidateAliMailToken(account.ID)
	}
	if repo.IsMailAccountMissing(err) {
		return nil
	}
	return err
}

func (s *MailService) DeleteOwnAccountByID(userID, accountID int64) error {
	if accountID <= 0 {
		return fmt.Errorf("邮箱账号不存在")
	}
	err := s.repo.DeleteAccount(userID, accountID)
	s.invalidateAliMailToken(accountID)
	s.invalidateMailUserParts(userID)
	if repo.IsMailAccountMissing(err) {
		return nil
	}
	return err
}

func (s *MailService) ActivateOwnAccount(userID, accountID int64) (*model.MailAccount, error) {
	defer s.invalidateMailUserParts(userID)
	if err := s.repo.SetDefaultAccount(userID, accountID); err != nil {
		if repo.IsMailAccountMissing(err) {
			return nil, fmt.Errorf("邮箱账号不存在或已停用")
		}
		return nil, err
	}
	return s.repo.GetAccount(userID)
}

func formatMailSenderBrief(addrs []model.MailAddress) string {
	if len(addrs) == 0 {
		return ""
	}
	name := strings.TrimSpace(addrs[0].Name)
	addr := strings.TrimSpace(addrs[0].Address)
	if name != "" {
		return name
	}
	return addr
}

func (s *MailService) summarizeSingleAccount(settings *model.MailServerSettings, account *model.MailAccount) model.MailAccountSummary {
	item := model.MailAccountSummary{
		ID:           account.ID,
		EmailAddress: account.EmailAddress,
		DisplayName:  account.DisplayName,
		Provider:     account.Provider,
		IsDefault:    account.IsDefault,
		Enabled:      account.Enabled,
		LastError:    account.LastError,
	}
	if !account.Enabled {
		return item
	}
	if account.Provider == "alimail" {
		sub, err := s.aliMailSummary(account)
		if err != nil {
			item.LastError = cleanMailError(err)
			return item
		}
		item.Unread = sub.Unread
		item.Total = sub.Total
		item.LastError = sub.LastError
		if item.Unread > 0 && item.LastError == "" {
			if page, listErr := s.aliMailListMessages(account, "INBOX", 1, 1, MailMessageListOptions{UnreadOnly: true}); listErr == nil && page != nil && len(page.Messages) > 0 {
				latest := page.Messages[0]
				item.LatestUID = fmt.Sprintf("%d", latest.UID)
				item.LatestFrom = formatMailSenderBrief(latest.From)
				item.LatestSubject = strings.TrimSpace(latest.Subject)
				if !latest.Date.IsZero() {
					item.LatestAt = latest.Date.Format(time.RFC3339)
				}
			}
		}
		return item
	}

	if settings == nil || !settings.Enabled || !settings.Configured {
		item.Enabled = false
		return item
	}
	password, err := s.decryptSecret(account.PasswordEncrypted)
	if err != nil {
		item.LastError = cleanMailError(err)
		return item
	}
	conn, releaseIMAP, err := s.acquireIMAP(&mailSession{settings: settings, account: account, password: password})
	if err != nil {
		_ = s.repo.UpdateAccountStatus(account.ID, false, false, cleanMailError(err))
		item.LastError = cleanMailError(err)
		return item
	}
	var opErr error
	defer func() { releaseIMAP(opErr) }()
	if conn.State() == imap.SelectedState {
		_ = conn.Noop()
	}
	status, statusErr := conn.Status(imap.InboxName, []imap.StatusItem{imap.StatusMessages, imap.StatusUnseen})
	if statusErr != nil {
		opErr = statusErr
		_ = s.repo.UpdateAccountStatus(account.ID, false, false, cleanMailError(statusErr))
		item.LastError = cleanMailError(statusErr)
		return item
	}
	item.Total = status.Messages
	item.Unread = status.Unseen
	item.LastError = ""
	s.markAccountHealthy(account.ID, account.LastError != "")

	if status.Unseen > 0 && status.Messages > 0 {
		mbox, selErr := conn.Select(imap.InboxName, true)
		if selErr != nil {
			opErr = selErr
		} else if mbox.Messages > 0 {
			criteria := imap.NewSearchCriteria()
			criteria.WithoutFlags = []string{imap.SeenFlag}
			unseenUIDs, searchErr := conn.UidSearch(criteria)
			if searchErr != nil {
				opErr = searchErr
			} else {
				item.Unread = uint32(len(unseenUIDs))
				if len(unseenUIDs) > 0 {
					maxUID := unseenUIDs[0]
					for _, u := range unseenUIDs[1:] {
						if u > maxUID {
							maxUID = u
						}
					}
					seqSet := new(imap.SeqSet)
					seqSet.AddNum(maxUID)
					msgs := make(chan *imap.Message, 2)
					done := make(chan error, 1)
					go func() {
						done <- conn.UidFetch(seqSet, []imap.FetchItem{imap.FetchUid, imap.FetchFlags, imap.FetchEnvelope}, msgs)
					}()
					var picked *imap.Message
					for m := range msgs {
						if m != nil && m.Envelope != nil {
							picked = m
						}
					}
					if fetchErr := <-done; fetchErr != nil {
						opErr = fetchErr
					} else if picked != nil && picked.Envelope != nil {
						item.LatestUID = fmt.Sprintf("%d", picked.Uid)
						item.LatestFrom = formatMailSenderBrief(convertIMAPAddresses(picked.Envelope.From))
						item.LatestSubject = decodeMailHeaderValue(picked.Envelope.Subject)
						if !picked.Envelope.Date.IsZero() {
							item.LatestAt = picked.Envelope.Date.Format(time.RFC3339)
						}
					}
				}
			}
		}
	}
	return item
}

type mailSummaryCacheEntry struct {
	summary   *model.MailSummary
	expiresAt time.Time
}

type mailSummaryCall struct {
	done    chan struct{}
	summary *model.MailSummary
	err     error
}

const mailSummaryCacheTTL = 45 * time.Second

func (s *MailService) invalidateSummaryCache(userID int64) {
	s.summaryMu.Lock()
	if s.summaryGen == nil {
		s.summaryGen = make(map[int64]uint64)
	}
	s.summaryGen[userID]++
	if s.summaryCache != nil {
		delete(s.summaryCache, userID)
	}
	if s.summaryCalls != nil {
		delete(s.summaryCalls, userID)
	}
	s.summaryMu.Unlock()
}

func (s *MailService) Summary(userID int64) (*model.MailSummary, error) {
	return s.SummaryWithRefresh(userID, false)
}

func (s *MailService) SummaryWithRefresh(userID int64, forceRefresh bool) (*model.MailSummary, error) {
	if forceRefresh {
		s.invalidateSummaryCache(userID)
		if s.repo != nil {
			if accounts, err := s.repo.ListOwnAccounts(userID); err == nil {
				for _, acc := range accounts {
					if acc.Provider == "alimail" {
						s.invalidateAliMailFolders(acc.ID)
					} else {
						s.invalidateIMAPFolders(acc.ID)
					}
				}
			}
		}
	}
	now := time.Now()
	s.summaryMu.Lock()
	if s.summaryCache != nil {
		if entry, ok := s.summaryCache[userID]; ok && now.Before(entry.expiresAt) && entry.summary != nil {
			s.summaryMu.Unlock()
			return entry.summary, nil
		}
	}
	if s.summaryCalls != nil {
		if inflight, ok := s.summaryCalls[userID]; ok {
			s.summaryMu.Unlock()
			<-inflight.done
			return inflight.summary, inflight.err
		}
	}
	if s.summaryGen == nil {
		s.summaryGen = make(map[int64]uint64)
	}
	startGen := s.summaryGen[userID]
	call := &mailSummaryCall{done: make(chan struct{})}
	if s.summaryCalls == nil {
		s.summaryCalls = make(map[int64]*mailSummaryCall)
	}
	s.summaryCalls[userID] = call
	s.summaryMu.Unlock()

	result, err := s.computeSummary(userID)

	s.summaryMu.Lock()
	call.summary = result
	call.err = err
	close(call.done)
	if s.summaryCalls[userID] == call {
		delete(s.summaryCalls, userID)
	}
	if err == nil && result != nil && s.summaryGen[userID] == startGen {
		if s.summaryCache == nil {
			s.summaryCache = make(map[int64]mailSummaryCacheEntry)
		}
		if len(s.summaryCache) > 512 {
			for k, v := range s.summaryCache {
				if time.Now().After(v.expiresAt) {
					delete(s.summaryCache, k)
				}
			}
		}
		s.summaryCache[userID] = mailSummaryCacheEntry{
			summary:   result,
			expiresAt: time.Now().Add(mailSummaryCacheTTL),
		}
	}
	s.summaryMu.Unlock()
	return result, err
}

func (s *MailService) computeSummary(userID int64) (*model.MailSummary, error) {
	settings, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	accounts, err := s.repo.ListOwnAccounts(userID)
	if err != nil {
		return nil, err
	}
	if len(accounts) == 0 {
		return &model.MailSummary{Configured: false, Enabled: settings.Enabled}, nil
	}

	summaries := make([]model.MailAccountSummary, len(accounts))
	var wg sync.WaitGroup
	for i := range accounts {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			acc := accounts[idx]
			summaries[idx] = s.summarizeSingleAccount(settings, &acc)
		}(i)
	}
	wg.Wait()

	primaryIdx := 0
	for i, acc := range accounts {
		if acc.IsDefault {
			primaryIdx = i
			break
		}
	}
	primary := summaries[primaryIdx]
	var totalUnread, totalMessages uint32
	anyEnabled := false
	for _, item := range summaries {
		if item.Enabled {
			anyEnabled = true
			totalUnread += item.Unread
			totalMessages += item.Total
		}
	}

	return &model.MailSummary{
		Configured:  true,
		Enabled:     anyEnabled,
		AccountID:   primary.ID,
		Address:     primary.EmailAddress,
		DisplayName: primary.DisplayName,
		Unread:      totalUnread,
		Total:       totalMessages,
		LastError:   primary.LastError,
		Accounts:    summaries,
	}, nil
}

func (s *MailService) ListFolders(userID int64) ([]model.MailFolder, error) {
	return s.ListFoldersWithRefresh(userID, false)
}

func (s *MailService) ListFoldersWithRefresh(userID int64, forceRefresh bool) ([]model.MailFolder, error) {
	account, err := s.repo.GetAccount(userID)
	if repo.IsMailAccountMissing(err) {
		return nil, ErrMailAccountNotConfigured
	}
	if err != nil {
		return nil, err
	}
	if account.Provider == "alimail" {
		if forceRefresh {
			s.invalidateAliMailFolders(account.ID)
		}
		return s.aliMailFolders(account)
	}
	if forceRefresh {
		s.invalidateIMAPFolders(account.ID)
	}
	s.imapFolderMu.Lock()
	if cached, ok := s.imapFolders[account.ID]; ok && time.Now().Before(cached.ExpiresAt) && len(cached.Folders) > 0 {
		folders := append([]model.MailFolder(nil), cached.Folders...)
		s.imapFolderMu.Unlock()
		return folders, nil
	}
	if s.imapFolderGen == nil {
		s.imapFolderGen = make(map[int64]uint64)
	}
	startGen := s.imapFolderGen[account.ID]
	s.imapFolderMu.Unlock()
	session, err := s.sessionForAccount(account)
	if err != nil {
		return nil, err
	}
	conn, releaseIMAP, err := s.acquireIMAP(session)
	if err != nil {
		s.recordFailure(userID, err)
		return nil, err
	}
	var opErr error
	defer func() { releaseIMAP(opErr) }()
	folders, listErr := listMailFolders(conn)
	if listErr != nil {
		opErr = listErr
		s.recordFailure(userID, listErr)
		return nil, listErr
	}
	s.cacheIMAPFoldersIfGen(account.ID, folders, startGen, true)
	s.markAccountHealthy(session.account.ID, account.LastError != "")
	return folders, nil
}

func (s *MailService) CreateFolder(userID int64, name string) error {
	account, err := s.repo.GetAccount(userID)
	if err != nil {
		return err
	}
	if account.Provider == "alimail" {
		return s.aliMailCreateFolder(account, name)
	}
	name, err = validateMailFolderName(name)
	if err != nil {
		return err
	}
	if err := s.withIMAP(userID, func(conn *imapclient.Client) error { return conn.Create(name) }); err != nil {
		return err
	}
	s.invalidateIMAPFolders(account.ID)
	return nil
}

func (s *MailService) RenameFolder(userID int64, from, to string) error {
	account, accountErr := s.repo.GetAccount(userID)
	if accountErr != nil {
		return accountErr
	}
	if account.Provider == "alimail" {
		return s.aliMailRenameFolder(account, from, to)
	}
	from, err := validateMailFolderName(from)
	if err != nil {
		return err
	}
	to, err = validateMailFolderName(to)
	if err != nil {
		return err
	}
	if protectedMailFolder(from) {
		return fmt.Errorf("系统邮件文件夹不能重命名")
	}
	if err := s.withIMAP(userID, func(conn *imapclient.Client) error { return conn.Rename(from, to) }); err != nil {
		return err
	}
	s.invalidateIMAPFolders(account.ID)
	s.invalidateCachedMessageDetail(account.ID, from, 0)
	return nil
}

func (s *MailService) DeleteFolder(userID int64, name string) error {
	account, accountErr := s.repo.GetAccount(userID)
	if accountErr != nil {
		return accountErr
	}
	if account.Provider == "alimail" {
		return s.aliMailDeleteFolder(account, name)
	}
	name, err := validateMailFolderName(name)
	if err != nil {
		return err
	}
	if protectedMailFolder(name) {
		return fmt.Errorf("系统邮件文件夹不能删除")
	}
	if err := s.withIMAP(userID, func(conn *imapclient.Client) error { return conn.Delete(name) }); err != nil {
		return err
	}
	s.invalidateMailboxState(account, true, name)
	return nil
}

func (s *MailService) UpdateFlags(userID int64, uid uint32, input *model.MailFlagInput) error {
	if uid == 0 || input == nil {
		return fmt.Errorf("无效的邮件标识")
	}
	account, err := s.repo.GetAccount(userID)
	if err != nil {
		return err
	}
	if account.Provider == "alimail" {
		if input.Read != nil {
			action := "unread"
			if *input.Read {
				action = "read"
			}
			if err := s.aliMailBatch(account, []uint32{uid}, action, ""); err != nil {
				return err
			}
		}
		if input.Starred != nil {
			action := "unstar"
			if *input.Starred {
				action = "star"
			}
			return s.aliMailBatch(account, []uint32{uid}, action, "")
		}
		return nil
	}
	folder, err := validateMailFolderName(input.Folder)
	if err != nil {
		return err
	}
	if err := s.withSelectedMailbox(userID, folder, false, func(conn *imapclient.Client) error {
		seqset := new(imap.SeqSet)
		seqset.AddNum(uid)
		if input.Read != nil {
			if err := updateMailFlag(conn, seqset, imap.SeenFlag, *input.Read); err != nil {
				return err
			}
		}
		if input.Starred != nil {
			if err := updateMailFlag(conn, seqset, imap.FlaggedFlag, *input.Starred); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return err
	}
	if input.Read != nil {
		s.invalidateMailboxState(account, true, "", uid)
	} else {
		s.invalidateCachedMessageDetail(account.ID, folder, uid)
	}
	return nil
}

func (s *MailService) MoveMessage(userID int64, uid uint32, input *model.MailMoveInput) error {
	if uid == 0 || input == nil {
		return fmt.Errorf("无效的邮件标识")
	}
	account, err := s.repo.GetAccount(userID)
	if err != nil {
		return err
	}
	if account.Provider == "alimail" {
		return s.aliMailBatch(account, []uint32{uid}, "move", input.Destination)
	}
	folder, err := validateMailFolderName(input.Folder)
	if err != nil {
		return err
	}
	destination, err := validateMailFolderName(input.Destination)
	if err != nil {
		return err
	}
	if err := s.withSelectedMailbox(userID, folder, false, func(conn *imapclient.Client) error {
		seqset := new(imap.SeqSet)
		seqset.AddNum(uid)
		return conn.UidMove(seqset, destination)
	}); err != nil {
		return err
	}
	// The message left this folder, so drop any memoized body of it.
	s.mailAttachmentCache().invalidate(userID, folder, uid)
	s.invalidateMailboxState(account, true, "", uid)
	return nil
}

func (s *MailService) DeleteMessage(userID int64, uid uint32, folder string) error {
	return s.BatchMessages(userID, &model.MailBatchInput{Folder: folder, Action: "delete", UIDs: []uint32{uid}})
}

func (s *MailService) BatchMessages(userID int64, input *model.MailBatchInput) error {
	if input == nil || len(input.UIDs) == 0 || len(input.UIDs) > 500 {
		return fmt.Errorf("请选择 1 到 500 封邮件")
	}
	account, err := s.repo.GetAccount(userID)
	if err != nil {
		return err
	}
	if account.Provider == "alimail" {
		return s.aliMailBatch(account, input.UIDs, input.Action, input.Destination)
	}
	folder, err := validateMailFolderName(input.Folder)
	if err != nil {
		return err
	}
	seqset := new(imap.SeqSet)
	for _, uid := range input.UIDs {
		if uid == 0 {
			return fmt.Errorf("邮件标识无效")
		}
		seqset.AddNum(uid)
	}
	action := strings.ToLower(strings.TrimSpace(input.Action))
	err = s.withSelectedMailbox(userID, folder, false, func(conn *imapclient.Client) error {
		switch action {
		case "read":
			return updateMailFlag(conn, seqset, imap.SeenFlag, true)
		case "unread":
			return updateMailFlag(conn, seqset, imap.SeenFlag, false)
		case "star":
			return updateMailFlag(conn, seqset, imap.FlaggedFlag, true)
		case "unstar":
			return updateMailFlag(conn, seqset, imap.FlaggedFlag, false)
		case "move":
			destination, validateErr := validateMailFolderName(input.Destination)
			if validateErr != nil {
				return validateErr
			}
			if strings.EqualFold(folder, destination) {
				return nil
			}
			return conn.UidMove(seqset, destination)
		case "delete":
			folders, _ := listMailFolders(conn)
			trash := folderForRole(folders, "trash")
			if trash != "" && !strings.EqualFold(folder, trash) {
				return conn.UidMove(seqset, trash)
			}
			if flagErr := updateMailFlag(conn, seqset, imap.DeletedFlag, true); flagErr != nil {
				return flagErr
			}
			return conn.Expunge(nil)
		default:
			return fmt.Errorf("不支持的批量邮件操作")
		}
	})
	if err != nil {
		return err
	}
	// Attachments of moved or expunged messages must not survive in memory.
	if action == "move" {
		for _, uid := range input.UIDs {
			s.mailAttachmentCache().invalidate(userID, folder, uid)
		}
	}
	if action == "delete" {
		for _, uid := range input.UIDs {
			s.mailAttachmentCache().invalidate(userID, "", uid)
		}
	}
	s.invalidateMailboxState(account, true, "", input.UIDs...)
	return nil
}

func (s *MailService) SendMessage(userID int64, input *model.MailSendInput, attachments []MailOutgoingAttachment) (*model.MailSendResult, error) {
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
	input.HTMLBody = s.embedMailPartLinks(userID, input.HTMLBody)
	return s.sendMessageForAccount(account, input, attachments)
}

func (s *MailService) sendMessageForAccount(account *model.MailAccount, input *model.MailSendInput, attachments []MailOutgoingAttachment) (*model.MailSendResult, error) {
	if account == nil || input == nil {
		return nil, fmt.Errorf("邮件内容不能为空")
	}
	if !account.Enabled {
		return nil, fmt.Errorf("当前邮箱账号已停用")
	}
	// Bulk workers share attachment bytes between recipients. Clone the slice so
	// filename normalization never mutates another sender goroutine's view.
	attachments = append([]MailOutgoingAttachment(nil), attachments...)
	if account.Provider == "alimail" {
		return s.aliMailSendMessage(account, input, attachments)
	}
	session, err := s.sessionForAccount(account)
	if err != nil {
		return nil, err
	}
	to, toEnvelope, err := parseMailAddresses(input.To)
	if err != nil || len(to) == 0 {
		return nil, fmt.Errorf("请填写有效的收件人邮箱")
	}
	cc, ccEnvelope, err := parseMailAddresses(input.CC)
	if err != nil {
		return nil, fmt.Errorf("抄送地址无效: %w", err)
	}
	bcc, bccEnvelope, err := parseMailAddresses(input.BCC)
	if err != nil {
		return nil, fmt.Errorf("密送地址无效: %w", err)
	}
	maxBytes := int64(session.settings.MaxAttachmentMB) << 20
	var total int64
	for index := range attachments {
		attachments[index].Filename = sanitizeMailFilename(attachments[index].Filename)
		if attachments[index].Filename == "" {
			attachments[index].Filename = fmt.Sprintf("attachment-%d", index+1)
		}
		total += int64(len(attachments[index].Data))
		if int64(len(attachments[index].Data)) > maxBytes {
			return nil, fmt.Errorf("附件 %s 超过 %dMB 限制", attachments[index].Filename, session.settings.MaxAttachmentMB)
		}
	}
	if total > maxBytes {
		return nil, fmt.Errorf("附件总大小超过 %dMB 限制", session.settings.MaxAttachmentMB)
	}
	from := []*gomail.Address{{Name: session.account.DisplayName, Address: session.account.EmailAddress}}
	raw, messageID, sentAt, err := s.buildOutgoingMessage(session, input, from, to, cc, bcc, attachments)
	if err != nil {
		return nil, err
	}
	smtpConn, rawConn, err := s.connectSMTPWithConn(session.settings, session.account, session.account.LoginUsername, session.password)
	if err != nil {
		s.recordFailure(account.UserID, err)
		return nil, err
	}
	recipients := append(append(toEnvelope, ccEnvelope...), bccEnvelope...)
	if err := sendSMTPMessageWithDeadline(smtpConn, rawConn, session.account.EmailAddress, recipients, raw); err != nil {
		_ = smtpConn.Close()
		s.recordFailure(account.UserID, err)
		return nil, err
	}
	if rawConn != nil {
		_ = rawConn.SetDeadline(time.Now().Add(5 * time.Second))
	}
	_ = smtpConn.Quit()
	s.markAccountHealthy(session.account.ID, true)
	// Harvest sent recipients asynchronously so the user's address book fills naturally.
	harvested := make([]model.MailAddress, 0, len(to)+len(cc))
	for _, addr := range to {
		harvested = append(harvested, model.MailAddress{Name: addr.Name, Address: addr.Address})
	}
	for _, addr := range cc {
		harvested = append(harvested, model.MailAddress{Name: addr.Name, Address: addr.Address})
	}
	s.harvestCorrespondentsAsync(account.UserID, account.EmailAddress, harvested)
	if input.SaveToSent {
		// Append to IMAP Sent folder asynchronously with bounded concurrency so bulk
		// campaigns cannot spawn hundreds of large MIME goroutines or starve interactive IMAP.
		sessionCopy := *session
		rawCopy := append([]byte(nil), raw...)
		go func() {
			sem := s.saveToSentSem
			if sem != nil {
				sem <- struct{}{}
				defer func() { <-sem }()
			}
			if appendErr := s.appendSentMessage(&sessionCopy, rawCopy, sentAt); appendErr != nil {
				_ = s.repo.UpdateAccountStatus(sessionCopy.account.ID, false, true, "邮件已发送，但未能保存到已发送文件夹: "+cleanMailError(appendErr))
				return
			}
			s.invalidateIMAPFolders(sessionCopy.account.ID)
		}()
	}
	return &model.MailSendResult{MessageID: messageID, SentAt: sentAt}, nil
}

func (s *MailService) buildOutgoingMessage(session *mailSession, input *model.MailSendInput, from, to, cc, _ []*gomail.Address, attachments []MailOutgoingAttachment) ([]byte, string, time.Time, error) {
	var buffer bytes.Buffer
	var header gomail.Header
	sentAt := time.Now()
	header.SetDate(sentAt)
	header.SetAddressList("From", from)
	header.SetAddressList("To", to)
	header.SetAddressList("Cc", cc)
	header.SetSubject(strings.TrimSpace(input.Subject))
	header.Set("X-Mailer", "YAERP Mail")
	if strings.TrimSpace(input.AutoForwardedBy) != "" {
		header.Set("X-YAERP-Auto-Forwarded", strings.TrimSpace(input.AutoForwardedBy))
	}
	switch strings.ToLower(strings.TrimSpace(input.Priority)) {
	case "high":
		header.Set("X-Priority", "1")
		header.Set("Importance", "high")
	case "low":
		header.Set("X-Priority", "5")
		header.Set("Importance", "low")
	}
	if input.RequestReadReceipt {
		header.Set("Disposition-Notification-To", session.account.EmailAddress)
	}
	hostname := session.settings.DefaultDomain
	if hostname == "" {
		parts := strings.Split(session.account.EmailAddress, "@")
		if len(parts) == 2 {
			hostname = parts[1]
		}
	}
	if hostname == "" {
		hostname = "localhost"
	}
	if err := header.GenerateMessageIDWithHostname(hostname); err != nil {
		return nil, "", time.Time{}, err
	}
	messageID, _ := header.MessageID()
	if strings.TrimSpace(input.InReplyTo) != "" {
		header.SetMsgIDList("In-Reply-To", []string{trimMessageID(input.InReplyTo)})
	}
	refs := make([]string, 0, len(input.References))
	for _, ref := range input.References {
		if value := trimMessageID(ref); value != "" {
			refs = append(refs, value)
		}
	}
	if len(refs) > 0 {
		header.SetMsgIDList("References", refs)
	}
	textBody := strings.TrimSpace(input.TextBody)
	htmlBody := strings.TrimSpace(input.HTMLBody)
	signatureHTML := session.account.SignatureHTML
	if input.SignatureHTML != nil {
		signatureHTML = s.htmlPolicy.Sanitize(*input.SignatureHTML)
	}
	if signature := strings.TrimSpace(signatureHTML); signature != "" {
		if htmlBody == "" && textBody != "" {
			htmlBody = strings.ReplaceAll(html.EscapeString(textBody), "\n", "<br>")
		}
		htmlBody += "<br><br>" + signature
		if textBody != "" {
			textBody += "\n\n" + bluemonday.StrictPolicy().Sanitize(signature)
		}
	}
	if textBody == "" && htmlBody != "" {
		textBody = bluemonday.StrictPolicy().Sanitize(htmlBody)
	}
	if textBody == "" {
		textBody = " "
	}
	var images []mailInlineImage
	if htmlBody != "" {
		// Sanitise first: the policy only allows http(s)/mailto/data URLs, and
		// the cid: references are produced by the extraction below.
		htmlBody, images = extractMailInlineImages(s.htmlPolicy.Sanitize(htmlBody), hostname)
	}
	if err := writeMailBody(&buffer, header, textBody, htmlBody, images, attachments); err != nil {
		return nil, "", time.Time{}, err
	}
	return buffer.Bytes(), messageID, sentAt, nil
}

func (s *MailService) sessionForUser(userID int64) (*mailSession, error) {
	account, err := s.repo.GetAccount(userID)
	if repo.IsMailAccountMissing(err) {
		return nil, ErrMailAccountNotConfigured
	}
	if err != nil {
		return nil, err
	}
	return s.sessionForAccount(account)
}

func (s *MailService) sessionForAccount(account *model.MailAccount) (*mailSession, error) {
	if account == nil {
		return nil, ErrMailAccountNotConfigured
	}
	if !account.Enabled {
		return nil, fmt.Errorf("当前邮箱账号已停用")
	}
	if account.Provider != "imap" {
		return nil, fmt.Errorf("当前邮箱不使用 IMAP/SMTP")
	}
	settings, err := s.activeSettings()
	if err != nil {
		return nil, err
	}
	password, err := s.decryptSecret(account.PasswordEncrypted)
	if err != nil {
		return nil, err
	}
	return &mailSession{settings: settings, account: account, password: password}, nil
}

func (s *MailService) activeSettings() (*model.MailServerSettings, error) {
	settings, err := s.repo.GetSettings()
	if err != nil {
		return nil, err
	}
	if !settings.Configured {
		return nil, ErrMailNotConfigured
	}
	if !settings.Enabled {
		return nil, ErrMailDisabled
	}
	return settings, nil
}

func (s *MailService) accountFromInput(userID, accountID int64, input *model.MailAccountInput) (*model.MailAccount, string, error) {
	if input == nil {
		input = &model.MailAccountInput{}
	}
	var existing *model.MailAccount
	var err error
	if accountID > 0 {
		existing, err = s.repo.GetAccountByID(userID, accountID)
		if err != nil {
			if repo.IsMailAccountMissing(err) {
				return nil, "", fmt.Errorf("邮箱账号不存在")
			}
			return nil, "", err
		}
	}
	provider := normalizeMailProvider(input.Provider)
	if strings.TrimSpace(input.Provider) == "" && existing != nil {
		provider = existing.Provider
	}
	emailAddress := strings.TrimSpace(strings.ToLower(input.EmailAddress))
	if emailAddress == "" && existing != nil {
		emailAddress = existing.EmailAddress
	}
	parsed, err := stdmail.ParseAddress(emailAddress)
	if err != nil || !strings.Contains(parsed.Address, "@") {
		return nil, "", fmt.Errorf("请输入有效的邮箱地址")
	}
	emailAddress = strings.ToLower(parsed.Address)
	enabled := input.Enabled
	if existing == nil && !input.Enabled {
		enabled = true
	}
	isDefault := input.IsDefault
	if existing != nil && !input.IsDefault {
		isDefault = existing.IsDefault
	}
	account := &model.MailAccount{
		ID: accountID, UserID: userID, Provider: provider,
		EmailAddress: emailAddress, DisplayName: strings.TrimSpace(input.DisplayName),
		SignatureHTML: s.htmlPolicy.Sanitize(input.SignatureHTML), Enabled: enabled,
		IsDefault: isDefault,
		ProxyMode: normalizeMailAccountProxyMode(input.ProxyMode, existing),
	}
	if account.DisplayName == "" && existing != nil {
		account.DisplayName = existing.DisplayName
	}
	if account.SignatureHTML == "" && existing != nil && strings.TrimSpace(input.SignatureHTML) == "" {
		account.SignatureHTML = existing.SignatureHTML
	}
	if provider == "alimail" {
		account.APIBaseURL, err = normalizeAliMailBaseURL(firstNonEmptyMail(input.APIBaseURL, valueOrEmpty(existing, func(value *model.MailAccount) string { return value.APIBaseURL })))
		if err != nil {
			return nil, "", err
		}
		account.ClientID = strings.TrimSpace(input.ClientID)
		if account.ClientID == "" && existing != nil {
			account.ClientID = existing.ClientID
		}
		if account.ClientID == "" {
			return nil, "", fmt.Errorf("请输入阿里邮箱应用 Client ID")
		}
		secret := input.ClientSecret
		if secret == "" && existing != nil && strings.TrimSpace(existing.ClientSecretEncrypted) != "" {
			secret, err = s.decryptSecret(existing.ClientSecretEncrypted)
			if err != nil {
				return nil, "", err
			}
		}
		if secret == "" {
			return nil, "", fmt.Errorf("请输入阿里邮箱应用 Client Secret")
		}
		account.LoginUsername = ""
		account.ForwardAttachments = true
		return account, secret, nil
	}

	loginUsername := strings.TrimSpace(input.LoginUsername)
	if loginUsername == "" {
		loginUsername = emailAddress
	}
	password := input.Password
	if password == "" && existing != nil {
		password, err = s.decryptSecret(existing.PasswordEncrypted)
		if err != nil {
			return nil, "", err
		}
	}
	if password == "" {
		return nil, "", fmt.Errorf("请输入邮箱密码")
	}
	account.LoginUsername = loginUsername
	account.AutoForwardEnabled = input.AutoForwardEnabled
	account.ForwardAttachments = input.ForwardAttachments
	if existing != nil {
		account.ForwardUIDValidity = existing.ForwardUIDValidity
		account.ForwardLastUID = existing.ForwardLastUID
	}
	account.AutoForwardTo, err = normalizeMailForwardAddresses(emailAddress, input.AutoForwardTo)
	if err != nil {
		return nil, "", err
	}
	if account.AutoForwardEnabled && len(account.AutoForwardTo) == 0 {
		return nil, "", fmt.Errorf("启用自动转发后，请至少填写一个转发邮箱")
	}
	if !account.AutoForwardEnabled {
		account.ForwardUIDValidity = 0
		account.ForwardLastUID = 0
	}
	return account, password, nil
}

func normalizeMailProvider(value string) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "alimail", "aliyun", "aliyunmail":
		return "alimail"
	default:
		return "imap"
	}
}

func valueOrEmpty(account *model.MailAccount, getter func(*model.MailAccount) string) string {
	if account == nil {
		return ""
	}
	return getter(account)
}

func (s *MailService) verifyMailAccount(account *model.MailAccount, secret string) error {
	if account.Provider == "alimail" {
		return s.verifyAliMailAccount(account, secret)
	}
	settings, err := s.activeSettings()
	if err != nil {
		return err
	}
	return s.verifyConnections(settings, account, secret)
}

func (s *MailService) verifyConnections(settings *model.MailServerSettings, account *model.MailAccount, password string) error {
	imapConn, err := s.connectIMAP(settings, account, account.LoginUsername, password)
	if err != nil {
		return fmt.Errorf("IMAP 登录失败: %w", err)
	}
	_ = imapConn.Logout()
	smtpConn, err := s.connectSMTP(settings, account, account.LoginUsername, password)
	if err != nil {
		return fmt.Errorf("SMTP 登录失败: %w", err)
	}
	return smtpConn.Quit()
}

func (s *MailService) requireAdmin(userID int64) error {
	isAdmin, err := s.permSvc.IsAdmin(userID)
	if err != nil {
		return err
	}
	if !isAdmin {
		return ErrMailAccessDenied
	}
	return nil
}

func (s *MailService) withIMAP(userID int64, fn func(*imapclient.Client) error) error {
	session, err := s.sessionForUser(userID)
	if err != nil {
		return err
	}
	conn, releaseIMAP, err := s.acquireIMAP(session)
	if err != nil {
		s.recordFailure(userID, err)
		return err
	}
	opErr := fn(conn)
	releaseIMAP(opErr)
	if opErr != nil {
		s.recordFailure(userID, opErr)
		return opErr
	}
	_ = s.repo.UpdateAccountStatus(session.account.ID, false, true, "")
	return nil
}

func (s *MailService) withSelectedMailbox(userID int64, folder string, readOnly bool, fn func(*imapclient.Client) error) error {
	return s.withIMAP(userID, func(conn *imapclient.Client) error {
		if _, err := conn.Select(folder, readOnly); err != nil {
			return err
		}
		return fn(conn)
	})
}

func (s *MailService) recordFailure(userID int64, err error) {
	if account, accountErr := s.repo.GetAccount(userID); accountErr == nil {
		_ = s.repo.UpdateAccountStatus(account.ID, false, false, cleanMailError(err))
	}
}

func (s *MailService) connectIMAP(settings *model.MailServerSettings, account *model.MailAccount, username, password string) (*imapclient.Client, error) {
	address := net.JoinHostPort(settings.IMAPHost, fmt.Sprintf("%d", settings.IMAPPort))
	tlsConfig := &tls.Config{ServerName: settings.IMAPHost, MinVersion: tls.VersionTLS12, InsecureSkipVerify: settings.AllowInsecureTLS} // #nosec G402 -- explicit administrator option for private poste.io deployments.
	dialer, err := s.mailDialer(settings, account)
	if err != nil {
		return nil, err
	}
	var conn *imapclient.Client
	if settings.IMAPSecurity == "tls" {
		conn, err = imapclient.DialWithDialerTLS(dialer, address, tlsConfig)
	} else {
		conn, err = imapclient.DialWithDialer(dialer, address)
		if err == nil {
			conn.Timeout = mailConnectionTimeout
			err = conn.StartTLS(tlsConfig)
		}
	}
	if err != nil {
		if conn != nil {
			_ = conn.Terminate()
		}
		return nil, err
	}
	conn.Timeout = mailConnectionTimeout
	if err := conn.Login(username, password); err != nil {
		_ = conn.Terminate()
		return nil, err
	}
	return conn, nil
}

type smtpLoginAuth struct {
	username, password string
}

func (a *smtpLoginAuth) Start(_ *smtp.ServerInfo) (string, []byte, error) {
	return "LOGIN", []byte{}, nil
}

func (a *smtpLoginAuth) Next(fromServer []byte, more bool) ([]byte, error) {
	if !more {
		return nil, nil
	}
	prompt := strings.ToLower(strings.TrimSpace(string(fromServer)))
	if strings.Contains(prompt, "username") || strings.Contains(prompt, "user") {
		return []byte(a.username), nil
	}
	if strings.Contains(prompt, "password") || strings.Contains(prompt, "pass") {
		return []byte(a.password), nil
	}
	return nil, fmt.Errorf("unexpected SMTP LOGIN prompt: %s", string(fromServer))
}

func (s *MailService) connectSMTP(settings *model.MailServerSettings, account *model.MailAccount, username, password string) (*smtp.Client, error) {
	client, _, err := s.connectSMTPWithConn(settings, account, username, password)
	return client, err
}

func (s *MailService) connectSMTPWithConn(settings *model.MailServerSettings, account *model.MailAccount, username, password string) (*smtp.Client, net.Conn, error) {
	address := net.JoinHostPort(settings.SMTPHost, fmt.Sprintf("%d", settings.SMTPPort))
	tlsConfig := &tls.Config{ServerName: settings.SMTPHost, MinVersion: tls.VersionTLS12, InsecureSkipVerify: settings.AllowInsecureTLS} // #nosec G402 -- explicit administrator option for private poste.io deployments.
	dialer, err := s.mailDialer(settings, account)
	if err != nil {
		return nil, nil, err
	}
	var conn net.Conn
	if settings.SMTPSecurity == "tls" {
		plainConn, dialErr := dialer.Dial("tcp", address)
		if dialErr != nil {
			return nil, nil, dialErr
		}
		_ = plainConn.SetDeadline(time.Now().Add(mailConnectionTimeout))
		tlsConn := tls.Client(plainConn, tlsConfig)
		if handshakeErr := tlsConn.Handshake(); handshakeErr != nil {
			_ = plainConn.Close()
			return nil, nil, handshakeErr
		}
		conn = tlsConn
	} else {
		conn, err = dialer.Dial("tcp", address)
		if err == nil {
			_ = conn.SetDeadline(time.Now().Add(mailConnectionTimeout))
		}
	}
	if err != nil {
		return nil, nil, err
	}
	client, err := smtp.NewClient(conn, settings.SMTPHost)
	if err != nil {
		_ = conn.Close()
		return nil, nil, err
	}
	if settings.SMTPSecurity == "starttls" {
		_ = conn.SetDeadline(time.Now().Add(mailConnectionTimeout))
		if ok, _ := client.Extension("STARTTLS"); !ok {
			_ = client.Close()
			return nil, nil, fmt.Errorf("服务器不支持 STARTTLS")
		}
		if err := client.StartTLS(tlsConfig); err != nil {
			_ = client.Close()
			return nil, nil, err
		}
	}
	_ = conn.SetDeadline(time.Now().Add(mailConnectionTimeout))
	ok, authMechs := client.Extension("AUTH")
	if !ok {
		_ = client.Close()
		return nil, nil, fmt.Errorf("SMTP 服务器未提供身份验证")
	}
	upperMechs := strings.ToUpper(authMechs)
	if strings.Contains(upperMechs, "PLAIN") || !strings.Contains(upperMechs, "LOGIN") {
		if err := client.Auth(smtp.PlainAuth("", username, password, settings.SMTPHost)); err != nil {
			if strings.Contains(upperMechs, "LOGIN") {
				if loginErr := client.Auth(&smtpLoginAuth{username: username, password: password}); loginErr != nil {
					_ = client.Close()
					return nil, nil, err
				}
			} else {
				_ = client.Close()
				return nil, nil, err
			}
		}
	} else {
		if err := client.Auth(&smtpLoginAuth{username: username, password: password}); err != nil {
			_ = client.Close()
			return nil, nil, err
		}
	}
	return client, conn, nil
}

func sendSMTPMessage(client *smtp.Client, from string, recipients []string, raw []byte) error {
	return sendSMTPMessageWithDeadline(client, nil, from, recipients, raw)
}

func sendSMTPMessageWithDeadline(client *smtp.Client, conn net.Conn, from string, recipients []string, raw []byte) error {
	if conn != nil {
		_ = conn.SetDeadline(time.Now().Add(mailConnectionTimeout))
	}
	if err := client.Mail(from); err != nil {
		return err
	}
	for _, recipient := range recipients {
		if err := client.Rcpt(recipient); err != nil {
			return err
		}
	}
	writer, err := client.Data()
	if err != nil {
		return err
	}
	if conn != nil {
		// Scale write deadline to payload size (30s base + 1s per 32KB, capped at 5m).
		writeTimeout := 30*time.Second + time.Duration(len(raw)/32768)*time.Second
		if writeTimeout > 5*time.Minute {
			writeTimeout = 5 * time.Minute
		}
		_ = conn.SetDeadline(time.Now().Add(writeTimeout))
	}
	if _, err := writer.Write(raw); err != nil {
		_ = writer.Close()
		return err
	}
	return writer.Close()
}

func (s *MailService) appendSentMessage(session *mailSession, raw []byte, sentAt time.Time) error {
	conn, releaseIMAP, err := s.acquireIMAP(session)
	if err != nil {
		return err
	}
	var opErr error
	defer func() { releaseIMAP(opErr) }()
	sentFolder := s.cachedSentFolder(session.account.ID)
	if sentFolder == "" {
		folders, listErr := listMailFolders(conn)
		if listErr != nil {
			opErr = listErr
			return listErr
		}
		s.cacheIMAPFolders(session.account.ID, folders)
		sentFolder = folderForRole(folders, "sent")
	}
	if sentFolder == "" {
		sentFolder = "Sent"
		if err := conn.Create(sentFolder); err != nil && !strings.Contains(strings.ToLower(err.Error()), "exist") {
			opErr = err
			return err
		}
	}
	if err := conn.Append(sentFolder, []string{imap.SeenFlag}, sentAt, bytes.NewReader(raw)); err != nil {
		opErr = err
		return err
	}
	return nil
}

func (s *MailService) currentInboxCursor(settings *model.MailServerSettings, account *model.MailAccount, password string) (uint32, uint32, error) {
	conn, err := s.connectIMAP(settings, account, account.LoginUsername, password)
	if err != nil {
		return 0, 0, err
	}
	defer conn.Logout()
	status, err := conn.Select(imap.InboxName, true)
	if err != nil {
		return 0, 0, err
	}
	lastUID := uint32(0)
	if status.UidNext > 0 {
		lastUID = status.UidNext - 1
	}
	return status.UidValidity, lastUID, nil
}

func listMailFolders(conn *imapclient.Client) ([]model.MailFolder, error) {
	mailboxes := make(chan *imap.MailboxInfo, 32)
	done := make(chan error, 1)
	go func() { done <- conn.List("", "*", mailboxes) }()
	infos := make([]*imap.MailboxInfo, 0)
	for info := range mailboxes {
		infos = append(infos, info)
	}
	if err := <-done; err != nil {
		return nil, err
	}
	folders := make([]model.MailFolder, 0, len(infos))
	for _, info := range infos {
		folder := model.MailFolder{
			Name: info.Name, DisplayName: mailFolderDisplayName(info.Name, info.Attributes), Delimiter: info.Delimiter,
			Role: mailFolderRole(info.Name, info.Attributes), Selectable: !mailAttributePresent(info.Attributes, imap.NoSelectAttr),
		}
		if folder.Selectable && folder.Role == "inbox" {
			if conn.State() == imap.SelectedState {
				_ = conn.Noop()
			}
			status, err := conn.Status(info.Name, []imap.StatusItem{imap.StatusMessages, imap.StatusUnseen})
			if err == nil {
				folder.Total = status.Messages
				folder.Unread = status.Unseen
				if status.Unseen > 0 {
					// Cross-check against live UID SEARCH UNSEEN so folder badge
					// always matches the Unread filter view 1:1.
					if _, selErr := conn.Select(info.Name, true); selErr == nil {
						criteria := imap.NewSearchCriteria()
						criteria.WithoutFlags = []string{imap.SeenFlag}
						if unseenUIDs, searchErr := conn.UidSearch(criteria); searchErr == nil {
							folder.Unread = uint32(len(unseenUIDs))
						}
					}
				}
			}
		}
		folders = append(folders, folder)
	}
	sort.SliceStable(folders, func(i, j int) bool {
		left, right := mailFolderOrder(folders[i].Role), mailFolderOrder(folders[j].Role)
		if left != right {
			return left < right
		}
		return strings.ToLower(folders[i].DisplayName) < strings.ToLower(folders[j].DisplayName)
	})
	return folders, nil
}

func parseMailAddresses(values []string) ([]*gomail.Address, []string, error) {
	parsed := make([]*gomail.Address, 0)
	envelope := make([]string, 0)
	seen := make(map[string]struct{})
	for _, value := range values {
		value = strings.TrimSpace(value)
		if value == "" {
			continue
		}
		addresses, err := stdmail.ParseAddressList(value)
		if err != nil {
			return nil, nil, err
		}
		for _, address := range addresses {
			key := strings.ToLower(address.Address)
			if _, exists := seen[key]; exists {
				continue
			}
			seen[key] = struct{}{}
			parsed = append(parsed, &gomail.Address{Name: address.Name, Address: address.Address})
			envelope = append(envelope, address.Address)
		}
	}
	return parsed, envelope, nil
}

func updateMailFlag(conn *imapclient.Client, seqset *imap.SeqSet, flag string, enabled bool) error {
	op := imap.FlagsOp(imap.RemoveFlags)
	if enabled {
		op = imap.AddFlags
	}
	return conn.UidStore(seqset, imap.FormatFlagsOp(op, true), []interface{}{flag}, nil)
}

func validateMailSettings(settings *model.MailServerSettings) error {
	if settings.IMAPHost == "" || settings.SMTPHost == "" {
		return fmt.Errorf("IMAP 和 SMTP 服务器地址不能为空")
	}
	if strings.ContainsAny(settings.IMAPHost+settings.SMTPHost, "/\r\n\t ") {
		return fmt.Errorf("邮件服务器地址格式不正确")
	}
	if settings.IMAPPort < 1 || settings.IMAPPort > 65535 || settings.SMTPPort < 1 || settings.SMTPPort > 65535 {
		return fmt.Errorf("邮件服务器端口必须在 1 到 65535 之间")
	}
	if settings.IMAPSecurity != "tls" && settings.IMAPSecurity != "starttls" {
		return fmt.Errorf("IMAP 加密方式仅支持 TLS 或 STARTTLS")
	}
	if settings.SMTPSecurity != "tls" && settings.SMTPSecurity != "starttls" {
		return fmt.Errorf("SMTP 加密方式仅支持 TLS 或 STARTTLS")
	}
	if settings.MaxAttachmentMB < 1 || settings.MaxAttachmentMB > 50 {
		return fmt.Errorf("附件上限必须在 1 到 50MB 之间")
	}
	if normalizeMailProxyType(settings.ProxyType) == "socks5" {
		if strings.TrimSpace(settings.ProxyHost) == "" {
			return fmt.Errorf("请填写 SOCKS5 代理主机")
		}
		if settings.ProxyPort < 1 || settings.ProxyPort > 65535 {
			return fmt.Errorf("SOCKS5 代理端口必须在 1 到 65535 之间")
		}
	}
	return nil
}

func validateMailFolderName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if name == "" || len(name) > 255 || strings.ContainsAny(name, "\r\n\x00") {
		return "", fmt.Errorf("邮件文件夹名称无效")
	}
	return name, nil
}

func protectedMailFolder(name string) bool {
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "inbox", "sent", "sent items", "trash", "deleted items", "drafts", "junk", "spam":
		return true
	default:
		return false
	}
}

func normalizeMailHost(value string) string {
	value = strings.TrimSpace(strings.ToLower(value))
	for _, prefix := range []string{"imaps://", "imap://", "smtps://", "smtp://", "https://", "http://"} {
		value = strings.TrimPrefix(value, prefix)
	}
	return strings.TrimSuffix(value, "/")
}

func normalizeMailSecurity(value string) string {
	value = strings.ToLower(strings.TrimSpace(value))
	if value == "starttls" {
		return value
	}
	return "tls"
}

func normalizeMailProxyType(value string) string {
	if strings.EqualFold(strings.TrimSpace(value), "socks5") {
		return "socks5"
	}
	return "none"
}

// Mailbox proxy modes. "global" follows the XTLS core's 邮箱流量 switch, "on"
// and "off" let a single mailbox opt in or out of the proxy regardless of it.
const (
	mailProxyModeGlobal = "global"
	mailProxyModeOn     = "on"
	mailProxyModeOff    = "off"
)

// normalizeMailAccountProxyMode resolves the mode saved from the settings form.
// An empty value keeps whatever the account already had, so a partial update
// (for example renaming a mailbox) does not silently reset the choice.
func normalizeMailAccountProxyMode(value string, existing *model.MailAccount) string {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case mailProxyModeOn:
		return mailProxyModeOn
	case mailProxyModeOff:
		return mailProxyModeOff
	case mailProxyModeGlobal:
		return mailProxyModeGlobal
	}
	if existing != nil {
		return normalizeMailAccountProxyMode(existing.ProxyMode, nil)
	}
	return mailProxyModeGlobal
}

func normalizeMailForwardAddresses(ownAddress string, values []string) ([]string, error) {
	ownAddress = strings.ToLower(strings.TrimSpace(ownAddress))
	seen := make(map[string]struct{}, len(values))
	result := make([]string, 0, len(values))
	for _, raw := range values {
		for _, part := range strings.FieldsFunc(raw, func(r rune) bool {
			return r == ';' || r == ',' || r == '\n'
		}) {
			parsed, err := stdmail.ParseAddress(strings.TrimSpace(part))
			if err != nil || !strings.Contains(parsed.Address, "@") {
				return nil, fmt.Errorf("自动转发邮箱无效: %s", strings.TrimSpace(part))
			}
			address := strings.ToLower(strings.TrimSpace(parsed.Address))
			if address == ownAddress {
				return nil, fmt.Errorf("自动转发地址不能与当前邮箱相同")
			}
			if _, exists := seen[address]; exists {
				continue
			}
			seen[address] = struct{}{}
			result = append(result, address)
		}
	}
	return result, nil
}

func mailFolderRole(name string, attributes []string) string {
	if strings.EqualFold(name, imap.InboxName) {
		return "inbox"
	}
	attributeRoles := map[string]string{
		imap.SentAttr: "sent", imap.DraftsAttr: "drafts", imap.TrashAttr: "trash",
		imap.JunkAttr: "junk", imap.ArchiveAttr: "archive", imap.AllAttr: "all", imap.FlaggedAttr: "flagged",
	}
	for attribute, role := range attributeRoles {
		if mailAttributePresent(attributes, attribute) {
			return role
		}
	}
	lower := strings.ToLower(name)
	switch {
	case strings.Contains(lower, "sent"):
		return "sent"
	case strings.Contains(lower, "draft"):
		return "drafts"
	case strings.Contains(lower, "trash") || strings.Contains(lower, "deleted"):
		return "trash"
	case strings.Contains(lower, "junk") || strings.Contains(lower, "spam"):
		return "junk"
	case strings.Contains(lower, "archive"):
		return "archive"
	default:
		return "folder"
	}
}

func mailFolderDisplayName(name string, attributes []string) string {
	return mailFolderDisplayNameByRole(mailFolderRole(name, attributes), name)
}

func mailFolderDisplayNameByRole(role, fallback string) string {
	switch role {
	case "inbox":
		return "收件箱"
	case "sent":
		return "已发送"
	case "drafts":
		return "草稿箱"
	case "trash":
		return "已删除"
	case "junk":
		return "垃圾邮件"
	case "archive":
		return "归档"
	case "all":
		return "全部邮件"
	case "flagged":
		return "已加星标"
	default:
		return fallback
	}
}

func mailFolderOrder(role string) int {
	switch role {
	case "inbox":
		return 0
	case "flagged":
		return 1
	case "sent":
		return 2
	case "drafts":
		return 3
	case "archive":
		return 4
	case "junk":
		return 5
	case "trash":
		return 6
	default:
		return 10
	}
}

func mailAttributePresent(attributes []string, target string) bool {
	for _, attribute := range attributes {
		if strings.EqualFold(attribute, target) {
			return true
		}
	}
	return false
}

func folderForRole(folders []model.MailFolder, role string) string {
	for _, folder := range folders {
		if folder.Role == role && folder.Selectable {
			return folder.Name
		}
	}
	return ""
}

func truncateUTF8Runes(s string, maxRunes int) string {
	if maxRunes <= 0 || len(s) <= maxRunes {
		return s
	}
	runes := []rune(s)
	if len(runes) <= maxRunes {
		return s
	}
	return string(runes[:maxRunes])
}

func sanitizeMailFilename(value string) string {
	value = strings.TrimSpace(strings.ReplaceAll(strings.ReplaceAll(value, "\\", "_"), "/", "_"))
	value = strings.ReplaceAll(strings.ReplaceAll(value, "\r", ""), "\n", "")
	return truncateUTF8Runes(value, 180)
}

func trimMessageID(value string) string {
	return strings.Trim(strings.TrimSpace(value), "<>")
}

func cleanMailError(err error) string {
	if err == nil {
		return ""
	}
	message := strings.TrimSpace(err.Error())
	message = strings.ReplaceAll(message, "\r", " ")
	message = strings.ReplaceAll(message, "\n", " ")
	return truncateUTF8Runes(message, 500)
}

func (s *MailService) encryptSecret(value string) (string, error) {
	block, err := aes.NewCipher(s.encryptionKey[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(gcm.Seal(nonce, nonce, []byte(value), nil)), nil
}

func (s *MailService) decryptSecret(value string) (string, error) {
	data, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return "", fmt.Errorf("邮箱密码配置损坏")
	}
	block, err := aes.NewCipher(s.encryptionKey[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(data) < gcm.NonceSize() {
		return "", fmt.Errorf("邮箱密码配置损坏")
	}
	plain, err := gcm.Open(nil, data[:gcm.NonceSize()], data[gcm.NonceSize():], nil)
	if err != nil {
		return "", fmt.Errorf("邮箱密码无法解密")
	}
	return string(plain), nil
}
