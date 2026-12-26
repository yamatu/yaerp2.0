package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/gin-gonic/gin"
	_ "github.com/lib/pq"
	"github.com/redis/go-redis/v9"
	"golang.org/x/crypto/bcrypt"

	"yaerp/config"
	"yaerp/internal/diagnostics"
	"yaerp/internal/handler"
	"yaerp/internal/middleware"
	"yaerp/internal/model"
	"yaerp/internal/repo"
	"yaerp/internal/service"
	"yaerp/internal/ws"
	"yaerp/migrations"
	jwtpkg "yaerp/pkg/jwt"
	miniopkg "yaerp/pkg/minio"
)

func main() {
	cfg := config.Load()
	warnSecurityConfiguration(cfg)

	// Database (tuned for 200+ concurrent ERP & collaborative spreadsheet users)
	dsn := fmt.Sprintf("host=%s port=%d user=%s password=%s dbname=%s sslmode=disable connect_timeout=10",
		cfg.Postgres.Host, cfg.Postgres.Port, cfg.Postgres.User, cfg.Postgres.Password, cfg.Postgres.DB)
	db, err := sql.Open("postgres", dsn)
	if err != nil {
		log.Fatalf("Failed to connect to database: %v", err)
	}
	defer db.Close()
	if err := db.Ping(); err != nil {
		log.Fatalf("Failed to ping database: %v", err)
	}
	if err := migrations.Apply(db); err != nil {
		log.Fatalf("Failed to apply migrations: %v", err)
	}
	db.SetMaxOpenConns(80)
	db.SetMaxIdleConns(40)
	db.SetConnMaxIdleTime(3 * time.Minute)
	db.SetConnMaxLifetime(15 * time.Minute)
	log.Println("Database connected and migrations applied")

	// Redis
	rdb := redis.NewClient(&redis.Options{
		Addr:            fmt.Sprintf("%s:%d", cfg.Redis.Host, cfg.Redis.Port),
		Password:        cfg.Redis.Password,
		PoolSize:        cfg.Redis.PoolSize,
		MinIdleConns:    cfg.Redis.MinIdleConns,
		ConnMaxIdleTime: 5 * time.Minute,
		DialTimeout:     5 * time.Second,
		ReadTimeout:     3 * time.Second,
		WriteTimeout:    3 * time.Second,
	})
	defer rdb.Close()
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		log.Fatalf("Failed to connect to Redis: %v", err)
	}
	log.Println("Redis connected")

	// MinIO
	minioClient, err := miniopkg.New(
		cfg.MinIO.Endpoint, cfg.MinIO.AccessKey, cfg.MinIO.SecretKey,
		cfg.MinIO.Bucket, cfg.MinIO.UseSSL, cfg.MinIO.PublicEndpoint,
	)
	if err != nil {
		log.Fatalf("Failed to connect to MinIO: %v", err)
	}
	log.Println("MinIO connected")

	// JWT
	jwtUtil := jwtpkg.New(cfg.JWT.Secret, cfg.JWT.ExpireHours, cfg.JWT.RefreshHours)

	// Repos
	userRepo := repo.NewUserRepo(db)
	warnDefaultAdminPassword(cfg, userRepo)
	sheetRepo := repo.NewSheetRepo(db)
	permRepo := repo.NewPermissionRepo(db)
	historyRepo := repo.NewSheetHistoryRepo(db)
	automationRepo := repo.NewAutomationRepo(db)
	departmentRepo := repo.NewDepartmentRepo(db)
	attachRepo := repo.NewAttachmentRepo(db)
	folderRepo := repo.NewFolderRepo(db)
	recycleBinRepo := repo.NewRecycleBinRepo(db)
	channelRepo := repo.NewChannelRepo(db)
	whatsAppRepo := repo.NewWhatsAppRepo(db)
	scheduleRepo := repo.NewAIScheduleRepo(db)
	tradeRepo := repo.NewTradeRepo(db)
	mailRepo := repo.NewMailRepo(db)
	proxyRepo := repo.NewProxyRepo(db)
	delegationRepo := repo.NewDelegationRepo(db)
	appReleaseRepo := repo.NewAppReleaseRepo(db)

	// Services
	authService := service.NewAuthService(userRepo, jwtUtil, rdb)
	permService := service.NewPermissionService(permRepo, userRepo, sheetRepo, folderRepo, departmentRepo)
	departmentService := service.NewDepartmentService(departmentRepo, userRepo)
	historyService := service.NewSheetHistoryService(historyRepo, sheetRepo, permService)
	go func() {
		compacted, err := historyRepo.CompactOversizedOperationLogs(200, 50*time.Millisecond)
		if err != nil {
			log.Printf("compact operation logs: %v", err)
		}
		if compacted > 0 {
			log.Printf("operation log maintenance completed: compacted=%d", compacted)
		}
	}()
	sheetService := service.NewSheetService(sheetRepo, permService, historyService)
	uploadService := service.NewUploadService(minioClient, attachRepo, channelRepo, cfg.JWT.Secret)
	go func() {
		updated, removed, err := uploadService.BackfillGalleryContentHashes()
		if err != nil {
			log.Printf("backfill gallery content hashes: %v", err)
		}
		if updated > 0 || removed > 0 {
			log.Printf("gallery hash maintenance completed: hashed=%d duplicate_links_removed=%d", updated, removed)
		}
	}()
	channelService := service.NewChannelService(channelRepo, uploadService, sheetService, permService, userRepo)
	automationService := service.NewAutomationService(automationRepo, sheetRepo, sheetService, permService, channelService)
	sheetService.SetCellApprovalInterceptor(automationService.InterceptCellChanges)
	whatsAppService := service.NewWhatsAppService(
		whatsAppRepo, channelRepo, uploadService, sheetService, permService,
		cfg.WhatsApp.ServiceURL, cfg.WhatsApp.InternalSecret, cfg.JWT.Secret,
	)
	tradeService := service.NewTradeService(
		tradeRepo, channelService, whatsAppService, uploadService,
		permService, userRepo, automationRepo,
	)
	tradeService.SetOrdoroSecretKey(cfg.JWT.Secret)
	tradeService.SetSheetService(sheetService)
	sheetService.SetCellChangeHook(func(userID int64, changes []model.CellUpdate, source string) {
		automationService.HandleCellChanges(userID, changes, source)
	})
	importService := service.NewSheetImportService(sheetRepo, sheetService, uploadService)
	channelService.SetImportService(importService)
	folderService := service.NewFolderService(folderRepo, userRepo, sheetRepo, permService)
	recycleBinService := service.NewRecycleBinService(recycleBinRepo, permService, uploadService)
	backupService := service.NewBackupService(cfg, db, minioClient)
	backupService.SetOnRestoredHook(func() {
		tradeService.InvalidateBossCache()
	})
	appReleaseService := service.NewAppReleaseService(appReleaseRepo, minioClient)
	bgCtx, bgCancel := context.WithCancel(context.Background())
	defer bgCancel()
	go recycleBinService.StartCleanup(bgCtx, 6*time.Hour)
	go backupService.StartAutomaticBackups(bgCtx)
	scheduleService := service.NewAIScheduleService(scheduleRepo)
	aiService := service.NewAIService(cfg, db, sheetRepo, sheetService, permService, uploadService, scheduleService, tradeService)
	mailService := service.NewMailService(mailRepo, permService, cfg.JWT.Secret)
	mailService.SetRedisClient(rdb)
	mailService.SetAttachmentStore(uploadService)
	mailService.SetAIService(aiService)
	mailService.SetTradeService(tradeService)
	aiService.SetAutomationService(automationService)
	aiService.SetHistoryService(historyService)
	aiService.SetFolderService(folderService)

	// Gallery OCR indexing engine (auto-indexes uploaded photos + batch Vision AI OCR)
	attachmentOCRRepo := repo.NewAttachmentOCRRepo(db)
	uploadService.SetOCRRepo(attachmentOCRRepo)
	galleryOCRService := service.NewGalleryOCRService(uploadService, aiService, attachmentOCRRepo)
	galleryOCRService.Start(2)
	defer galleryOCRService.Stop()
	uploadService.SetOnGalleryImageSaved(func(attachmentID int64) {
		galleryOCRService.Enqueue(attachmentID)
	})

	// Global XTLS / Mihomo outbound proxy
	proxyService := service.NewProxyService(cfg, proxyRepo)
	aiService.SetAIProxyURLProvider(proxyService.AIProxyURL)
	tradeService.SetTrackingProxyURLProvider(proxyService.AIProxyURL)
	mailService.SetProxyOverrideProvider(proxyService.MailProxySettings)
	whatsAppService.SetExternalProxyProvider(proxyService.WhatsAppProxyURL)
	proxyService.SetWhatsAppHook(func(string) error {
		return whatsAppService.ApplyExternalProxyChange()
	})
	// Push the persisted config into the core in the background so an offline
	// proxy container never delays the API server startup.
	go func() {
		if err := proxyService.Init(); err != nil {
			log.Printf("proxy core init: %v", err)
		}
	}()
	channelService.SetAIService(aiService)
	scheduleService.SetReportGenerator(aiService.GenerateSheetReport)
	if err := scheduleService.Start(); err != nil {
		log.Fatalf("failed to start AI schedule service: %v", err)
	}
	defer scheduleService.Stop()
	go mailService.StartAutoForward(bgCtx, 2*time.Minute)
	mailService.StartIMAPPoolJanitor(bgCtx)
	if err := mailService.StartBulkWorkers(bgCtx); err != nil {
		log.Fatalf("failed to start bulk mail workers: %v", err)
	}
	mailService.StartSendQueueWorkers(bgCtx)

	// WebSocket
	hub := ws.NewHub()
	go hub.Run()
	defer hub.Close()
	broadcastChannelEvent := func(action string, message *model.ChannelMessage) {
		if message == nil {
			return
		}
		memberIDs, channelName := channelService.MemberUserIDsAndName(message.ChannelID)
		preview := strings.TrimSpace(message.Content)
		if preview == "" && message.AttachmentFilename != nil && strings.TrimSpace(*message.AttachmentFilename) != "" {
			preview = "[附件] " + strings.TrimSpace(*message.AttachmentFilename)
		} else if preview == "" && message.LinkedWorkbookName != nil && strings.TrimSpace(*message.LinkedWorkbookName) != "" {
			preview = "[工作表] " + strings.TrimSpace(*message.LinkedWorkbookName)
		}
		if len([]rune(preview)) > 120 {
			preview = string([]rune(preview)[:120]) + "…"
		}
		val, _ := json.Marshal(map[string]any{
			"action":      action,
			"channelId":   message.ChannelID,
			"channelName": channelName,
			"messageId":   message.ID,
			"senderId":    message.SenderID,
			"senderName":  message.SenderName,
			"senderType":  message.SenderType,
			"preview":     preview,
			"message":     message,
		})
		payload, _ := json.Marshal(ws.Message{
			Type:      "channel_message",
			ChannelID: message.ChannelID,
			MessageID: message.ID,
			UserID:    message.SenderID,
			Username:  message.SenderName,
			Value:     val,
		})
		if len(memberIDs) > 0 {
			hub.BroadcastToUsers(memberIDs, payload)
		}
	}
	broadcastChannelCreated := func(message *model.ChannelMessage) {
		broadcastChannelEvent("created", message)
	}
	channelService.SetMessageCreatedHook(func(userID int64, message *model.ChannelMessage) {
		broadcastChannelEvent("created", message)
		if err := whatsAppService.ForwardChannelMessage(userID, message.ChannelID, message.ID); err != nil {
			log.Printf("forward channel message %d to WhatsApp: %v", message.ID, err)
		}
	})
	channelService.SetMessageChangedHook(func(message *model.ChannelMessage) {
		broadcastChannelEvent("updated", message)
	})
	channelService.SetChannelReadBroadcastHook(func(userID, channelID, lastReadMessageID int64) {
		memberIDs, _ := channelService.MemberUserIDsAndName(channelID)
		if len(memberIDs) == 0 {
			return
		}
		readerName := ""
		if u, err := userRepo.GetByID(userID); err == nil && u != nil {
			readerName = u.Username
		}
		val, _ := json.Marshal(map[string]any{
			"channelId":         channelID,
			"userId":            userID,
			"username":          readerName,
			"lastReadMessageId": lastReadMessageID,
			"lastReadAt":        time.Now().UTC().Format(time.RFC3339Nano),
		})
		payload, _ := json.Marshal(ws.Message{
			Type:      "channel_read",
			ChannelID: channelID,
			UserID:    userID,
			Username:  readerName,
			Value:     val,
		})
		hub.BroadcastToUsers(memberIDs, payload)
	})
	channelService.SetMessageEditedHook(func(userID int64, message *model.ChannelMessage) {
		if err := whatsAppService.EditForwardedChannelMessage(userID, message.ChannelID, message.ID, message.Content); err != nil {
			log.Printf("edit channel message %d on WhatsApp: %v", message.ID, err)
		}
	})
	whatsAppService.SetInboundHook(broadcastChannelCreated)
	whatsAppService.SetDirectEventHook(func(userID int64, event service.WhatsAppDirectEvent) {
		val, _ := json.Marshal(event)
		payload, err := json.Marshal(ws.Message{Type: "whatsapp_event", UserID: userID, Value: val})
		if err == nil {
			hub.BroadcastToUsers([]int64{userID}, payload)
		}
	})
	channelService.SetChannelReadHook(func(userID, channelID int64) {
		if err := whatsAppService.MarkChannelSeen(userID, channelID); err != nil {
			log.Printf("mark WhatsApp channel %d seen: %v", channelID, err)
		}
	})
	pushTaskNotifications := func(userIDs []int64) {
		validIDs := make([]int64, 0, len(userIDs))
		seen := make(map[int64]struct{}, len(userIDs))
		for _, uid := range userIDs {
			if uid <= 0 {
				continue
			}
			if _, ok := seen[uid]; ok {
				continue
			}
			seen[uid] = struct{}{}
			validIDs = append(validIDs, uid)
		}
		if len(validIDs) == 0 {
			return
		}
		latestByUser, _ := automationRepo.LatestUnreadNotificationsByUsers(validIDs)
		for _, uid := range validIDs {
			var val json.RawMessage
			if latest := latestByUser[uid]; latest != nil {
				val, _ = json.Marshal(latest)
			}
			payload, err := json.Marshal(ws.Message{Type: "task_notification", UserID: uid, Value: val})
			if err == nil {
				hub.BroadcastToUsers([]int64{uid}, payload)
			}
		}
	}
	automationService.SetNotificationHook(pushTaskNotifications)
	tradeService.SetNotificationHook(pushTaskNotifications)
	broadcastTradeOrderUpdate := func(orderID int64) {
		detail, recipients := tradeService.BuildOrderWSEvent(orderID)
		var val json.RawMessage
		if detail != nil {
			val, _ = json.Marshal(detail)
		}
		payload, err := json.Marshal(ws.Message{Type: "trade_order_updated", OrderID: orderID, Value: val})
		if err != nil {
			return
		}
		if len(recipients) > 0 {
			hub.BroadcastToUsers(recipients, payload)
		}
	}
	tradeService.SetOrderUpdatedHook(broadcastTradeOrderUpdate)
	ordoroScheduler := service.NewOrdoroScheduler(tradeService, tradeRepo, userRepo, automationRepo, rdb)
	ordoroScheduler.SetNotificationHook(pushTaskNotifications)
	go ordoroScheduler.Start(bgCtx)
	mailService.SetSendQueueHook(func(userID int64, item *model.MailSendQueueItem) {
		if userID <= 0 || item == nil {
			return
		}
		rawVal, err := json.Marshal(item)
		if err != nil {
			return
		}
		payload, err := json.Marshal(ws.Message{Type: "mail_send_queue_updated", UserID: userID, Value: rawVal})
		if err == nil {
			hub.BroadcastToUsers([]int64{userID}, payload)
		}
	})
	recycleBinService.SetTradeOrderChangedHook(func(orderID int64) {
		tradeService.SyncCustomerCooperationStageForOrder(orderID)
		tradeService.InvalidateBossCache()
		broadcastTradeOrderUpdate(orderID)
	})
	appReleaseService.SetPublishedHook(func(rel *model.AppRelease) {
		if rel == nil {
			return
		}
		// Omit sha256 in the broadcast WS envelope so legacy Android v2.14.0-v2.14.2
		// clients don't hit their Isolate.run CancelToken crash on realtime push;
		// v2.14.3+ clients automatically verify SHA-256 via /api/app/releases/latest
		// and the X-APK-SHA256 download response header.
		wsRel := *rel
		wsRel.SHA256 = ""
		rawVal, err := json.Marshal(&wsRel)
		if err != nil {
			return
		}
		payload, err := json.Marshal(ws.Message{Type: "app_update_available", Value: rawVal})
		if err == nil {
			hub.BroadcastAll(payload)
		}
	})
	automationService.SetCellBroadcastHook(func(actorID int64, changes []model.CellUpdate) {
		broadcastAutomationCellChanges(hub, sheetService, actorID, changes)
	})
	automationService.SetApprovalStateHook(func(sheetIDs []int64) {
		for _, sheetID := range sheetIDs {
			payload, err := json.Marshal(ws.Message{Type: "approval_updated", SheetID: sheetID})
			if err == nil {
				hub.BroadcastToSheetExceptClientID(sheetID, payload, "")
			}
		}
	})
	if err := automationService.Start(); err != nil {
		log.Fatalf("failed to start automation service: %v", err)
	}
	defer automationService.Stop()
	wsHandler := ws.NewWSHandler(hub, authService, permService, sheetService, cfg.Server.AllowedOrigins)

	// Handlers
	authHandler := handler.NewAuthHandler(authService)
	sheetHandler := handler.NewSheetHandler(sheetService, hub)
	sheetHistoryHandler := handler.NewSheetHistoryHandler(historyService, hub)
	cellHandler := handler.NewCellHandler(sheetService, permService)
	uploadHandler := handler.NewUploadHandler(uploadService, tradeService)
	uploadHandler.SetGalleryOCRService(galleryOCRService)
	channelHandler := handler.NewChannelHandler(channelService, uploadService, hub)
	whatsAppHandler := handler.NewWhatsAppHandler(whatsAppService)
	importHandler := handler.NewImportHandler(importService)
	userHandler := handler.NewUserHandler(userRepo, authService, uploadService)
	userHandler.SetHub(hub)
	roleHandler := handler.NewRoleHandler(db)
	permHandler := handler.NewPermissionHandler(permService, hub)
	departmentHandler := handler.NewDepartmentHandler(departmentService)
	folderHandler := handler.NewFolderHandler(folderService)
	recycleBinHandler := handler.NewRecycleBinHandler(recycleBinService)
	backupHandler := handler.NewBackupHandler(backupService)
	aiHandler := handler.NewAIHandler(aiService, hub)
	conversationService, err := service.NewAIConversationService(db, aiService)
	if err != nil {
		log.Fatalf("failed to initialize AI conversations: %v", err)
	}
	broadcastSheetSync := func(userID int64, sheetIDs []int64) {
		for _, sheetID := range sheetIDs {
			payload, _ := json.Marshal(ws.Message{Type: "sheet_sync", SheetID: sheetID, UserID: userID})
			hub.BroadcastToSheetExceptClientID(sheetID, payload, "")
		}
	}
	conversationService.SetFinishedCallback(func(userID int64, result *service.ChatResponse) {
		broadcastSheetSync(userID, result.ChangedSheetIDs)
	})
	conversationService.SetSheetsChangedCallback(broadcastSheetSync)
	aiHandler.SetConversations(conversationService)
	automationHandler := handler.NewAutomationHandler(automationService)
	tradeHandler := handler.NewTradeHandler(tradeService)
	ordoroSyncHandler := handler.NewOrdoroSyncHandler(ordoroScheduler)
	mailHandler := handler.NewMailHandler(mailService)
	proxyHandler := handler.NewProxyHandler(proxyService)
	delegationHandler := handler.NewDelegationHandler(delegationRepo, userRepo)
	delegationHandler.SetHub(hub)
	appReleaseHandler := handler.NewAppReleaseHandler(appReleaseService)

	// Router
	gin.SetMode(cfg.Server.Mode)
	r := gin.Default()
	// Trust only loopback and RFC1918 container proxy networks so external
	// clients cannot spoof X-Forwarded-For to bypass IP rate limiting.
	_ = r.SetTrustedProxies([]string{
		"127.0.0.1",
		"::1",
		"10.0.0.0/8",
		"172.16.0.0/12",
		"192.168.0.0/16",
	})

	// Middleware
	r.Use(middleware.SecurityHeadersMiddleware())
	r.Use(middleware.CORSMiddleware(cfg.Server.AllowedOrigins))
	r.Use(middleware.RequestBodyLimit(cfg.Debug.MaxRequestBytes))
	r.Use(middleware.DecompressRequestBody(cfg.Debug.MaxRequestBytes))
	// High-concurrency NAT-safe global ceiling (supports 200+ office staff behind
	// a single company IP), paired with per-user split read/write/WS rate limits
	// after JWT auth so rapid App refreshing never triggers false-positive 429s.
	r.Use(middleware.RateLimitMiddleware(6000))
	diagnostics.Register(r, cfg.Debug.PprofEnabled, cfg.Debug.PprofToken, db.Stats, hub.ClientCount, hub.DroppedBroadcastCount, hub.SlowClientCount)

	// Public routes (supports 200-employee morning login bursts while still
	// blocking credential stuffing floods)
	auth := r.Group("/api/auth")
	auth.Use(middleware.RateLimitMiddleware(240))
	{
		auth.POST("/login", authHandler.Login)
		if cfg.Auth.AllowPublicRegistration {
			auth.POST("/register", authHandler.Register)
		}
		auth.POST("/refresh", authHandler.RefreshToken)
	}
	r.GET("/api/files/:id/content", uploadHandler.ServeFile)
	r.GET("/api/files/:id/thumbnail", uploadHandler.ServeThumbnail)
	r.GET("/api/whatsapp/avatar/:userId/:chatId", whatsAppHandler.ServeAvatar)
	r.GET("/api/whatsapp/media/:userId/:messageId", whatsAppHandler.ServeMedia)
	// Signed, expiring mail part links; the token carries the access check.
	r.GET("/api/mail/file", mailHandler.ServeMailPart)
	// Mobile App OTA check & APK download over the ERP domain (read-only, active releases only).
	r.GET("/api/app/releases/latest", appReleaseHandler.CheckLatest)
	r.GET("/api/app/releases/latest/download", appReleaseHandler.DownloadLatest)
	r.GET("/api/app/releases/:id/download", appReleaseHandler.Download)
	r.GET("/api/admin/backup/download", backupHandler.SignedDownload)
	r.POST("/api/internal/whatsapp/events", whatsAppHandler.Webhook)

	// Protected routes
	api := r.Group("/api")
	api.Use(middleware.AuthMiddleware(jwtUtil, rdb, middleware.NewImpersonationChecker(userRepo, delegationRepo)))
	api.Use(middleware.UserSplitRateLimitMiddleware(1800, 480, 120))
	{
		api.GET("/auth/me", authHandler.Me)
		api.GET("/auth/impersonation/targets", delegationHandler.ListTargets)
		api.POST("/auth/logout", authHandler.Logout)
		api.POST("/auth/ws-ticket", authHandler.CreateWebSocketTicket)
		api.POST("/auth/change-password", authHandler.ChangePassword)
		api.PUT("/auth/avatar", userHandler.UpdateOwnAvatar)
		api.DELETE("/auth/avatar", userHandler.ClearOwnAvatar)
		api.GET("/users/shareable", userHandler.ListShareableUsers)
		api.GET("/departments", departmentHandler.List)
		api.GET("/mail/account", mailHandler.GetOwnAccount)
		api.PUT("/mail/account", mailHandler.SaveOwnAccount)
		api.POST("/mail/account/test", mailHandler.TestOwnAccount)
		api.DELETE("/mail/account", mailHandler.DeleteOwnAccount)
		api.GET("/mail/accounts", mailHandler.ListOwnAccounts)
		api.POST("/mail/accounts", mailHandler.CreateOwnAccount)
		api.POST("/mail/accounts/test", mailHandler.TestOwnAccount)
		api.PUT("/mail/accounts/:id", mailHandler.UpdateOwnAccount)
		api.POST("/mail/accounts/:id/activate", mailHandler.ActivateOwnAccount)
		api.DELETE("/mail/accounts/:id", mailHandler.DeleteOwnAccountByID)
		api.GET("/mail/summary", mailHandler.Summary)
		api.GET("/mail/folders", mailHandler.ListFolders)
		api.POST("/mail/folders", mailHandler.CreateFolder)
		api.PUT("/mail/folders/rename", mailHandler.RenameFolder)
		api.DELETE("/mail/folders", mailHandler.DeleteFolder)
		api.GET("/mail/messages", mailHandler.ListMessages)
		api.POST("/mail/messages/batch", mailHandler.BatchMessages)
		api.GET("/mail/correspondence", mailHandler.ListCorrespondence)
		api.GET("/mail/messages/:uid", mailHandler.GetMessage)
		api.PUT("/mail/messages/:uid/flags", mailHandler.UpdateFlags)
		api.POST("/mail/messages/:uid/move", mailHandler.MoveMessage)
		api.DELETE("/mail/messages/:uid", mailHandler.DeleteMessage)
		api.GET("/mail/messages/:uid/attachments/:partId", mailHandler.DownloadAttachment)
		api.GET("/mail/messages/:uid/attachments/:partId/link", mailHandler.AttachmentLink)
		api.POST("/mail/send", mailHandler.SendMessage)
		api.GET("/mail/outbox", mailHandler.ListOutbox)
		api.POST("/mail/outbox/:id/retry", mailHandler.RetryOutboxItem)
		api.DELETE("/mail/outbox/:id", mailHandler.DeleteOutboxItem)
		api.POST("/mail/bulk", mailHandler.SendBulkMessage)
		api.GET("/mail/bulk/jobs", mailHandler.ListBulkJobs)
		api.GET("/mail/bulk/jobs/:id", mailHandler.GetBulkJob)
		api.POST("/mail/bulk/jobs/:id/cancel", mailHandler.CancelBulkJob)
		api.GET("/mail/contacts", mailHandler.ListContacts)
		api.POST("/mail/contacts", mailHandler.SaveContact)
		api.PUT("/mail/contacts/:id", mailHandler.UpdateContact)
		api.DELETE("/mail/contacts/:id", mailHandler.DeleteContact)
		api.GET("/mail/signatures", mailHandler.ListSignatures)
		api.POST("/mail/signatures", mailHandler.SaveSignature)
		api.PUT("/mail/signatures/:id", mailHandler.UpdateSignature)
		api.DELETE("/mail/signatures/:id", mailHandler.DeleteSignature)
		api.POST("/mail/translate", mailHandler.Translate)
		api.POST("/mail/forward/run", mailHandler.RunForwarding)
		api.GET("/trade/access", tradeHandler.AccessProfile)
		api.GET("/trade/dashboard", tradeHandler.Dashboard)
		api.GET("/trade/boss-report", tradeHandler.BossReport)
		api.GET("/trade/boss-report/export", tradeHandler.ExportBossReport)
		api.POST("/trade/export-to-sheet", tradeHandler.ExportERPToSheet)
		api.GET("/trade/customers", tradeHandler.ListCustomers)
		api.POST("/trade/customers", tradeHandler.CreateCustomer)
		api.PUT("/trade/customers/:id", tradeHandler.UpdateCustomer)
		api.GET("/trade/customers/:id/credits", tradeHandler.GetCustomerCreditLedger)
		api.POST("/trade/customers/:id/credits", tradeHandler.CreateCustomerCreditEntry)
		api.POST("/trade/customers/:id/delete-request", tradeHandler.RequestCustomerDelete)
		api.DELETE("/trade/customers/:id", tradeHandler.DeleteCustomer)
		api.GET("/trade/customer-delete-requests", tradeHandler.ListCustomerDeleteRequests)
		api.PUT("/trade/customer-delete-requests/:id/decision", tradeHandler.DecideCustomerDeleteRequest)
		api.GET("/trade/suppliers", tradeHandler.ListSuppliers)
		api.POST("/trade/suppliers", tradeHandler.CreateSupplier)
		api.PUT("/trade/suppliers/:id", tradeHandler.UpdateSupplier)
		api.DELETE("/trade/suppliers/:id", tradeHandler.DeleteSupplier)
		api.GET("/trade/positions", tradeHandler.ListPositions)
		api.PUT("/trade/positions/assignments", tradeHandler.UpdatePositionAssignments)
		api.GET("/trade/settings", tradeHandler.GetSettings)
		api.PUT("/trade/settings", tradeHandler.UpdateSettings)
		api.PUT("/trade/pricing-config", tradeHandler.UpdatePricingConfig)
		api.PUT("/trade/modules", tradeHandler.UpdateModules)
		api.PUT("/trade/owner-visibility", tradeHandler.UpdateOwnerVisibility)
		api.GET("/trade/orders", tradeHandler.ListOrders)
		tradeHandler.RegisterProcurementRoutes(api)
		api.POST("/trade/orders", tradeHandler.CreateOrder)
		api.GET("/trade/orders/:id", tradeHandler.GetOrder)
		api.PUT("/trade/orders/:id/deal", tradeHandler.UpdateOrderDeal)
		api.GET("/trade/settlement-months", tradeHandler.SettlementMonths)
		api.PUT("/trade/settlement-months/:month/exchange-rate", tradeHandler.SetMonthExchangeRate)
		api.POST("/trade/order-sheet-import/preview", tradeHandler.PreviewOrderSheetImport)
		api.POST("/trade/order-sheet-import/apply", tradeHandler.ApplyOrderSheetImport)
		api.POST("/trade/freight-paste/preview", tradeHandler.PreviewFreightPasteSync)
		api.POST("/trade/freight-paste/apply", tradeHandler.ApplyFreightPasteSync)
		api.GET("/trade/ordoro/status", tradeHandler.OrdoroStatus)
		api.GET("/trade/ordoro/search", tradeHandler.SearchOrdoroOrders)
		api.GET("/trade/ordoro/accounts", tradeHandler.ListOrdoroAccounts)
		api.PUT("/trade/ordoro/accounts/:userId", tradeHandler.SaveOrdoroAccount)
		api.DELETE("/trade/ordoro/accounts/:userId", tradeHandler.DeleteOrdoroAccount)
		api.GET("/trade/ordoro/import/preview", tradeHandler.PreviewOrdoroImport)
		api.POST("/trade/ordoro/import/apply", tradeHandler.ApplyOrdoroImport)
		api.GET("/trade/ordoro/auto-sync", ordoroSyncHandler.GetAutoSync)
		api.PUT("/trade/ordoro/auto-sync", ordoroSyncHandler.UpdateAutoSync)
		api.POST("/trade/ordoro/auto-sync/run", ordoroSyncHandler.TriggerManualSync)
		api.GET("/trade/ordoro/auto-sync/runs", ordoroSyncHandler.ListSyncRuns)
		api.GET("/trade/ordoro/auto-sync/overview", ordoroSyncHandler.GetOverview)
		api.POST("/trade/ordoro/labels/batch", tradeHandler.OrdoroBatchLabels)
		api.GET("/trade/orders/:id/ordoro-label", tradeHandler.OrdoroLabel)
		api.GET("/trade/orders/:id/ordoro-info", tradeHandler.GetOrderOrdoroInfo)
		api.PUT("/trade/orders/:id/ordoro-link", tradeHandler.LinkOrderOrdoro)
		api.POST("/trade/orders/:id/ordoro-sync-tracking", tradeHandler.SyncOrderOrdoroTracking)
		api.GET("/trade/company-packing-lists", tradeHandler.GetCompanyPackingLists)
		api.PUT("/trade/company-packing-lists", tradeHandler.SaveCompanyPackingLists)
		api.POST("/trade/company-packing-lists/logo", tradeHandler.UploadCompanyPackingListLogo)
		api.GET("/trade/orders/:id/company-packing-list", tradeHandler.CompanyPackingListPDF)
		api.POST("/trade/company-packing-lists/batch", tradeHandler.BatchCompanyPackingListPDF)
		api.POST("/trade/orders/:id/ai-import/complete", tradeHandler.CompleteAIImport)
		api.PUT("/trade/orders/:id/profit-settings", tradeHandler.UpdateProfitSettings)
		api.PUT("/trade/orders/:id/profit-supplement", tradeHandler.SupplementOrderProfit)
		api.PUT("/trade/orders/:id/pricing", tradeHandler.UpdateOrderPricing)
		api.DELETE("/trade/orders/:id", tradeHandler.DeleteOrder)
		api.POST("/trade/orders/:id/items", tradeHandler.AddOrderItems)
		api.DELETE("/trade/orders/:id/items/:itemId", tradeHandler.DeleteOrderItem)
		api.PUT("/trade/orders/:id/items/:itemId/shortage", tradeHandler.SettleOrderItemShortage)
		api.POST("/trade/orders/:id/items/:itemId/images", tradeHandler.UploadItemImage)
		api.DELETE("/trade/orders/:id/items/:itemId/images/:imageId", tradeHandler.DeleteItemImage)
		api.GET("/trade/quote-history", tradeHandler.QuoteHistory)
		api.GET("/trade/supplier-quote-history", tradeHandler.SupplierQuoteHistory)
		api.GET("/trade/orders/:id/followups", tradeHandler.ListQuoteFollowups)
		api.POST("/trade/orders/:id/followups", tradeHandler.CreateQuoteFollowup)
		api.DELETE("/trade/orders/:id/followups/:followupId", tradeHandler.DeleteQuoteFollowup)
		api.POST("/trade/orders/:id/convert-to-order", tradeHandler.ConvertQuoteToOrder)
		api.GET("/trade/quote-sheets/candidates", tradeHandler.ListQuoteSheetCandidates)
		api.GET("/trade/quote-sheets/bindings", tradeHandler.ListQuoteSheetBindings)
		api.POST("/trade/quote-sheets/bindings", tradeHandler.CreateQuoteSheetBinding)
		api.PUT("/trade/quote-sheets/bindings/:id", tradeHandler.UpdateQuoteSheetBinding)
		api.DELETE("/trade/quote-sheets/bindings/:id", tradeHandler.DeleteQuoteSheetBinding)
		api.POST("/trade/quote-sheets/preview", tradeHandler.PreviewQuoteSheet)
		api.GET("/trade/quote-sheets/search", tradeHandler.SearchQuoteSheetMatches)
		api.POST("/trade/quote-sheets/batch-match", tradeHandler.BatchMatchQuoteSheetSKUs)
		api.PUT("/trade/orders/:id/stage-data", tradeHandler.UpdateStageData)
		api.POST("/trade/orders/:id/advance", tradeHandler.AdvanceOrder)
		api.POST("/trade/orders/:id/supplier-quotes", tradeHandler.CreateSupplierQuote)
		api.POST("/trade/orders/:id/supplier-quotes/batch", tradeHandler.BatchCreateSupplierQuotes)
		api.POST("/trade/orders/:id/supplier-quotes/entry", tradeHandler.SaveSupplierQuotes)
		api.PUT("/trade/orders/:id/supplier-quotes/:quoteId", tradeHandler.UpdateSupplierQuote)
		api.DELETE("/trade/orders/:id/supplier-quotes/:quoteId", tradeHandler.DeleteSupplierQuote)
		api.POST("/trade/orders/:id/supplier-quotes/:quoteId/select", tradeHandler.SelectSupplierQuote)
		api.POST("/trade/orders/:id/supplier-quotes/:quoteId/requote", tradeHandler.RequoteSupplierQuote)
		api.POST("/trade/orders/:id/customer-quotes", tradeHandler.CreateCustomerQuoteRound)
		api.PUT("/trade/orders/:id/customer-quotes/:quoteId", tradeHandler.UpdateCustomerQuoteRound)
		api.PUT("/trade/orders/:id/customer-quotes/:quoteId/status", tradeHandler.UpdateCustomerQuoteRoundStatus)
		api.PUT("/trade/orders/:id/customer-quotes/:quoteId/payment", tradeHandler.UpdateCustomerQuotePayment)
		api.POST("/trade/orders/:id/customer-quotes/:quoteId/payment-proofs", tradeHandler.UploadCustomerPaymentProof)
		api.DELETE("/trade/orders/:id/payment-proofs/:proofId", tradeHandler.DeleteCustomerPaymentProof)
		api.POST("/trade/orders/:id/customer-quotes/:quoteId/pi-bank-image", tradeHandler.UploadPIBankImage)
		api.DELETE("/trade/orders/:id/customer-quotes/:quoteId/pi-bank-image", tradeHandler.RemovePIBankImage)
		api.PUT("/trade/orders/:id/customer-quotes/:quoteId/pi-seller-profile", tradeHandler.UpdatePISellerProfile)
		api.POST("/trade/orders/:id/pi/pdf", tradeHandler.GeneratePI)
		api.POST("/trade/orders/:id/pi/send", tradeHandler.SendPI)
		api.POST("/trade/orders/:id/inspection-photos", tradeHandler.UploadInspectionPhoto)
		api.POST("/trade/orders/:id/inspection-photos/link", tradeHandler.LinkInspectionPhotos)
		api.PUT("/trade/orders/:id/packing-photos", tradeHandler.SetOrderPackingPhotos)
		api.DELETE("/trade/orders/:id/inspection-photos/:photoId", tradeHandler.DeleteInspectionPhoto)
		api.PUT("/trade/orders/:id/parcels", tradeHandler.UpdateParcels)
		api.PUT("/trade/orders/:id/forwarder", tradeHandler.UpdateOrderForwarder)
		api.PUT("/trade/orders/:id/delivery-scope", tradeHandler.UpdateOrderDeliveryScope)
		api.GET("/trade/orders/:id/tracking", tradeHandler.GetOrderTracking)
		api.POST("/trade/tracking/query", tradeHandler.QueryAdhocTracking)
		api.GET("/trade/tracking/settings", tradeHandler.GetTrackingSettings)
		api.PUT("/trade/tracking/settings", tradeHandler.UpdateTrackingSettings)
		api.POST("/trade/orders/batch-forwarder", tradeHandler.BatchUpdateOrderForwarder)
		api.PUT("/trade/orders/:id/images/:attachmentId/content", tradeHandler.ReplaceTradeImage)
		api.PUT("/trade/orders/:id/packing-groups", tradeHandler.UpdatePackingGroups)
		api.POST("/trade/orders/:id/return-to-purchase", tradeHandler.ReturnOrderToPurchase)
		api.PUT("/trade/orders/:id/label-settings", tradeHandler.UpdateLabelSettings)
		api.PUT("/trade/orders/:id/sku-label-scene", tradeHandler.SaveOrderSKULabelScene)
		api.POST("/trade/orders/:id/label-qr-tokens", tradeHandler.GenerateOrderLabelQRTokens)
		api.POST("/trade/scan/resolve", tradeHandler.ResolveTradeScanCode)
		api.GET("/trade/label-templates", tradeHandler.ListLabelTemplates)
		api.POST("/trade/label-templates", tradeHandler.CreateLabelTemplate)
		api.PUT("/trade/label-templates/:id", tradeHandler.UpdateLabelTemplate)
		api.DELETE("/trade/label-templates/:id", tradeHandler.DeleteLabelTemplate)
		api.GET("/automation/rules", automationHandler.ListRules)
		api.POST("/automation/rules", automationHandler.CreateRule)
		api.GET("/automation/rules/:id", automationHandler.GetRule)
		api.PUT("/automation/rules/:id", automationHandler.UpdateRule)
		api.DELETE("/automation/rules/:id", automationHandler.DeleteRule)
		api.POST("/automation/rules/:id/trigger", automationHandler.TriggerRule)
		api.GET("/automation/runs", automationHandler.ListRuns)
		api.GET("/automation/runs/:id", automationHandler.GetRun)
		api.GET("/tasks/summary", automationHandler.TaskCenterSummary)
		api.GET("/tasks/approvals", automationHandler.ListPendingApprovals)
		api.POST("/tasks/approvals/:id/decision", automationHandler.DecideApproval)
		api.GET("/tasks/notifications", automationHandler.ListNotifications)
		api.PUT("/tasks/notifications/read-all", automationHandler.MarkAllNotificationsRead)
		api.PUT("/tasks/notifications/:id/read", automationHandler.MarkNotificationRead)
		api.GET("/sheets/:id/versions", sheetHistoryHandler.ListVersions)
		api.POST("/sheets/:id/versions", sheetHistoryHandler.CreateCheckpoint)
		api.GET("/sheets/:id/versions/:versionId/diff", sheetHistoryHandler.VersionDiff)
		api.POST("/sheets/:id/versions/:versionId/restore", sheetHistoryHandler.RestoreVersion)
		api.GET("/sheets/:id/audit-logs", sheetHistoryHandler.ListSheetAuditLogs)

		// Workbooks
		api.GET("/workbooks", sheetHandler.ListWorkbooks)
		api.POST("/workbooks", sheetHandler.CreateWorkbook)
		api.POST("/workbooks/:id/duplicate", sheetHandler.DuplicateWorkbook)
		api.POST("/workbooks/import/xlsx", importHandler.ImportWorkbookXLSX)
		api.PUT("/workbooks/state/batch", sheetHandler.UpdateWorkbookStates)
		api.GET("/workbooks/:id/source/xlsx", importHandler.DownloadWorkbookSourceXLSX)
		api.GET("/workbooks/:id/export", sheetHandler.ExportWorkbook)
		api.GET("/workbooks/:id/export/pdf", sheetHandler.ExportWorkbookPDF)
		api.GET("/workbooks/:id", sheetHandler.GetWorkbook)
		api.PUT("/workbooks/:id", sheetHandler.UpdateWorkbook)
		api.PUT("/workbooks/:id/state", sheetHandler.UpdateWorkbookState)
		api.DELETE("/workbooks/:id", sheetHandler.DeleteWorkbook)

		// Sheets
		api.POST("/workbooks/:id/sheets", sheetHandler.CreateSheet)
		api.PUT("/workbooks/:id/sheet-tabs", sheetHandler.UpdateSheetTabs)
		api.POST("/sheets/:id/duplicate", sheetHandler.DuplicateSheet)

		// Cells
		sheetView := api.Group("/sheets/:id")
		sheetView.Use(middleware.PermissionMiddleware(permService, "view"))
		{
			sheetView.GET("", sheetHandler.GetSheet)
			sheetView.GET("/data", sheetHandler.GetSheetData)
			sheetView.GET("/permissions", permHandler.GetPermissionMatrix)
			sheetView.GET("/protections", sheetHandler.GetProtections)
			sheetView.GET("/approval-states", automationHandler.ListCellApprovalStates)
			sheetView.GET("/export", sheetHandler.ExportSheet)
			sheetView.GET("/export/pdf", sheetHandler.ExportSheetPDF)
		}

		sheetEdit := api.Group("/sheets/:id")
		sheetEdit.Use(middleware.PermissionMiddleware(permService, "edit"))
		{
			sheetEdit.PUT("", sheetHandler.UpdateSheet)
			sheetEdit.POST("/protections", sheetHandler.UpdateProtection)
			sheetEdit.POST("/protections/batch", sheetHandler.UpdateProtectionBatch)
			sheetEdit.POST("/cells", cellHandler.BatchUpdate)
			sheetEdit.POST("/rows", cellHandler.InsertRow)
			sheetEdit.DELETE("/rows/:index", cellHandler.DeleteRow)
		}
		api.PUT("/sheets/:id/state", sheetHandler.UpdateSheetState)

		sheetDelete := api.Group("/sheets/:id")
		sheetDelete.Use(middleware.PermissionMiddleware(permService, "delete"))
		{
			sheetDelete.DELETE("", sheetHandler.DeleteSheet)
		}

		// Upload
		api.POST("/upload", uploadHandler.Upload)
		api.GET("/files/:id", uploadHandler.GetFile)
		api.GET("/attachments/images", uploadHandler.ListImages)
		api.GET("/gallery/directories", channelHandler.ListGalleryDirectories)
		api.POST("/gallery/directories", channelHandler.CreateGalleryDirectory)
		api.GET("/gallery/directories/:id/access", channelHandler.GetGalleryDirectoryAccess)
		api.PUT("/gallery/directories/:id/access", channelHandler.UpdateGalleryDirectoryAccess)
		api.POST("/gallery/upload", channelHandler.UploadGalleryImage)
		api.PUT("/gallery/images/move", channelHandler.MoveGalleryImages)
		api.PUT("/gallery/images/:id/name", channelHandler.RenameGalleryImage)
		api.PUT("/gallery/images/:id/content", channelHandler.ReplaceGalleryImage)
		api.GET("/gallery/ocr/status", uploadHandler.GetGalleryOCRStatus)
		api.POST("/gallery/ocr/batch", uploadHandler.StartGalleryOCRBatch)
		api.POST("/gallery/ocr/search-by-image", uploadHandler.SearchGalleryByImage)
		api.POST("/gallery/images/:id/ocr", uploadHandler.RecognizeGalleryImageOCR)
		api.PUT("/gallery/images/:id/ocr", uploadHandler.UpdateGalleryImageOCR)
		api.POST("/gallery/sync-order-sku-names", uploadHandler.SyncOrderImageSKUNames)
		api.GET("/sheets/template", importHandler.DownloadTemplate)
		api.POST("/workbooks/:id/import/xlsx", importHandler.ImportXLSX)

		// Channels
		api.GET("/channels", channelHandler.ListChannels)
		api.GET("/channels/unread-summary", channelHandler.GetUnreadSummary)
		api.POST("/channels", channelHandler.CreateChannel)
		api.POST("/channels/ai/private", channelHandler.OpenAIPrivateChannel)
		api.GET("/channels/search/messages", channelHandler.SearchMessages)
		api.GET("/channel-backups", channelHandler.ListBackups)
		api.GET("/channel-backups/:backupId/restores", channelHandler.ListBackupRestores)
		api.DELETE("/channel-backups/:backupId", channelHandler.DeleteBackup)
		api.PUT("/channels/:id", channelHandler.UpdateChannel)
		api.DELETE("/channels/:id", channelHandler.DeleteChannel)
		api.GET("/channels/:id/members", channelHandler.ListMembers)
		api.POST("/channels/:id/members", channelHandler.AddMembers)
		api.DELETE("/channels/:id/members/:userId", channelHandler.RemoveMember)
		api.GET("/channels/:id/ai-members", channelHandler.ListAIMembers)
		api.PUT("/channels/:id/ai-members", channelHandler.SetAIMembers)
		api.POST("/channels/:id/ai/ask", channelHandler.AskAI)
		api.POST("/channels/:id/pin", channelHandler.SetPinned)
		api.PUT("/channels/pins/order", channelHandler.ReorderPinnedChannels)
		api.PUT("/channels/:id/avatar", channelHandler.UpdateChannelAvatar)
		api.PUT("/channels/:id/preferences", channelHandler.UpdateMemberPreferences)
		api.POST("/channels/:id/leave", channelHandler.LeaveChannel)
		api.POST("/channels/:id/read", channelHandler.MarkChannelRead)
		api.POST("/channels/:id/unread", channelHandler.MarkChannelUnread)
		api.GET("/channels/:id/messages", channelHandler.ListMessages)
		api.GET("/channels/:id/media", channelHandler.ListChannelMedia)
		api.POST("/channels/:id/messages", channelHandler.CreateMessage)
		api.POST("/channels/:id/messages/batch-forward", channelHandler.BatchForwardMessages)
		api.POST("/channels/:id/messages/:messageId/forward", channelHandler.ForwardMessage)
		api.POST("/channels/:id/messages/:messageId/reactions", channelHandler.ToggleMessageReaction)
		api.POST("/channels/:id/messages/:messageId/recall", channelHandler.RecallMessage)
		api.DELETE("/channels/:id/messages/:messageId", channelHandler.DeleteMessage)
		api.PUT("/channels/:id/messages/:messageId", channelHandler.EditMessage)
		api.POST("/channels/:id/messages/:messageId/translate", channelHandler.TranslateMessage)
		api.POST("/channels/:id/messages/:messageId/import-workbook", channelHandler.ImportMessageWorkbook)
		api.POST("/channels/:id/messages/:messageId/save-image", channelHandler.SaveMessageImage)
		api.PUT("/channels/:id/messages/:messageId/image", channelHandler.ReplaceMessageImage)
		api.POST("/channels/:id/backups", channelHandler.CreateBackup)
		api.POST("/channels/:id/backups/:backupId/restore", channelHandler.RestoreBackup)
		api.GET("/channels/:id/whatsapp-link", whatsAppHandler.GetChannelLink)
		api.PUT("/channels/:id/whatsapp-link", whatsAppHandler.UpdateChannelLink)
		api.DELETE("/channels/:id/whatsapp-link", whatsAppHandler.DeleteChannelLink)
		api.POST("/channels/:id/whatsapp/sync-history", whatsAppHandler.SyncChannelHistory)
		api.POST("/channels/:id/messages/:messageId/whatsapp", whatsAppHandler.SendChannelMessage)
		api.GET("/whatsapp/account", whatsAppHandler.GetOwnAccount)
		api.PUT("/whatsapp/account/preferences", whatsAppHandler.UpdateOwnPreferences)
		api.PUT("/whatsapp/account/about", whatsAppHandler.UpdateOwnAbout)
		api.POST("/whatsapp/account/start", whatsAppHandler.StartOwnAccount)
		api.POST("/whatsapp/account/restart", whatsAppHandler.RestartOwnAccount)
		api.POST("/whatsapp/account/logout", whatsAppHandler.LogoutOwnAccount)
		api.GET("/whatsapp/chats", whatsAppHandler.ListOwnChats)
		api.GET("/whatsapp/contacts", whatsAppHandler.ListOwnContacts)
		api.POST("/whatsapp/chats/resolve", whatsAppHandler.ResolveOwnChatByPhone)
		api.GET("/whatsapp/chats/:chatId/info", whatsAppHandler.GetOwnChatInfo)
		api.POST("/whatsapp/chats/:chatId/action", whatsAppHandler.PerformOwnChatAction)
		api.GET("/whatsapp/chats/:chatId/messages", whatsAppHandler.ListOwnChatMessages)
		api.POST("/whatsapp/chats/:chatId/messages", whatsAppHandler.SendOwnChatMessage)
		api.PUT("/whatsapp/chats/:chatId/messages/:messageId", whatsAppHandler.EditOwnChatMessage)
		api.POST("/whatsapp/chats/:chatId/messages/:messageId/reaction", whatsAppHandler.ReactOwnChatMessage)
		api.POST("/whatsapp/chats/:chatId/messages/:messageId/forward", whatsAppHandler.ForwardOwnChatMessage)
		api.POST("/whatsapp/chats/:chatId/messages/:messageId/delete", whatsAppHandler.DeleteOwnChatMessage)
		api.POST("/whatsapp/chats/:chatId/forward-to-channel", whatsAppHandler.ForwardChatMessagesToChannel)
		api.POST("/whatsapp/chats/:chatId/read", whatsAppHandler.MarkOwnChatRead)
		api.POST("/whatsapp/contacts/sync-channels", whatsAppHandler.SyncContactsToChannels)
		api.POST("/whatsapp/send", whatsAppHandler.SendResource)

		// Folders
		api.POST("/folders", folderHandler.CreateFolder)
		api.GET("/folders", folderHandler.ListContents)
		api.GET("/folders/options", folderHandler.ListWritableOptions)
		api.PUT("/folders/:id", folderHandler.UpdateFolder)
		api.DELETE("/folders/:id", folderHandler.DeleteFolder)
		api.GET("/folders/:id/breadcrumb", folderHandler.GetBreadcrumb)
		api.GET("/folders/shared", folderHandler.ListSharedFolders)
		api.GET("/folders/:id/shares", folderHandler.GetShares)
		api.GET("/folders/:id/shareable-users", folderHandler.GetShareableUsers)
		api.PUT("/folders/:id/shares", folderHandler.SetShares)
		api.PUT("/workbooks/:id/move", folderHandler.MoveWorkbook)

		// Recycle bin
		api.GET("/recycle-bin", recycleBinHandler.List)
		api.POST("/recycle-bin/workbooks/:id/restore", recycleBinHandler.RestoreWorkbook)
		api.DELETE("/recycle-bin/workbooks/:id", recycleBinHandler.DeleteWorkbook)
		api.POST("/recycle-bin/folders/:id/restore", recycleBinHandler.RestoreFolder)
		api.DELETE("/recycle-bin/folders/:id", recycleBinHandler.DeleteFolder)
		api.POST("/recycle-bin/trade-orders/:id/restore", recycleBinHandler.RestoreTradeOrder)
		api.DELETE("/recycle-bin/trade-orders/:id", recycleBinHandler.DeleteTradeOrder)
		api.POST("/recycle-bin/trade-payment-proofs/:id/restore", recycleBinHandler.RestoreTradePaymentProof)
		api.DELETE("/recycle-bin/trade-payment-proofs/:id", recycleBinHandler.DeleteTradePaymentProof)

		// AI Chat
		api.GET("/ai/assistants", aiHandler.ListAvailableAssistants)
		api.GET("/ai/translation-engine", aiHandler.GetTranslationEngine)
		api.GET("/me/permissions", aiHandler.MyPermissions)
		api.POST("/ai/chat", aiHandler.Chat)
		api.POST("/ai/chat/stream", aiHandler.ChatStream)
		api.GET("/ai/conversations", aiHandler.ListConversations)
		api.POST("/ai/conversations", aiHandler.CreateConversation)
		api.GET("/ai/conversations/:id", aiHandler.GetConversation)
		api.DELETE("/ai/conversations/:id", aiHandler.DeleteConversation)
		api.POST("/ai/conversations/:id/turns", aiHandler.StartConversationTurn)
		api.POST("/ai/conversations/:id/runs/:run_id/stop", aiHandler.StopConversationRun)
		api.PUT("/ai/conversations/:id/messages/:message_id/action", aiHandler.PatchConversationAction)
		api.POST("/ai/spreadsheet/apply", aiHandler.ApplySpreadsheetPlan)
		api.POST("/ai/erp/apply", aiHandler.ApplyERPPlan)
		api.POST("/ai/erp/import/preview", aiHandler.PreviewERPOrderImport)
		api.POST("/ai/erp/import/apply", aiHandler.ApplyERPOrderImport)
		api.GET("/ai/summaries", aiHandler.ListSummaryPages)
		api.POST("/ai/summaries/generate", aiHandler.GenerateSummaryPage)
		api.POST("/ai/summaries/generate/stream", aiHandler.GenerateSummaryPageStream)
		api.GET("/ai/summaries/:id", aiHandler.GetSummaryPage)
		api.PUT("/ai/summaries/:id", aiHandler.UpdateSummaryPage)
		api.DELETE("/ai/summaries/:id", aiHandler.DeleteSummaryPage)

		admin := api.Group("")
		admin.Use(middleware.RequireAdmin(userRepo))
		{
			// Users
			admin.GET("/users", userHandler.ListUsers)
			admin.GET("/admin/audit-logs", sheetHistoryHandler.ListAllAuditLogs)
			admin.POST("/users", userHandler.CreateUser)
			admin.PUT("/users/:id", userHandler.UpdateUser)
			admin.DELETE("/users/:id", userHandler.DeleteUser)
			admin.POST("/users/:id/roles", userHandler.AssignRoles)
			admin.POST("/users/:id/password", userHandler.ResetPassword)

			// User delegations (impersonation / acting as salesperson)
			admin.GET("/admin/delegations", delegationHandler.ListAll)
			admin.POST("/admin/delegations", delegationHandler.CreateOrUpdate)
			admin.PUT("/admin/delegations/operator/:userId", delegationHandler.ReplaceForOperator)
			admin.DELETE("/admin/delegations/:id", delegationHandler.Delete)

			// Roles
			admin.GET("/roles", roleHandler.ListRoles)
			admin.POST("/roles", roleHandler.CreateRole)
			admin.PUT("/roles/:id", roleHandler.UpdateRole)
			admin.DELETE("/roles/:id", roleHandler.DeleteRole)

			// Permissions
			admin.POST("/permissions/sheet", permHandler.SetSheetPermission)
			admin.POST("/permissions/user-sheet", permHandler.SetUserSheetPermission)
			admin.POST("/permissions/cell", permHandler.SetCellPermission)
			admin.POST("/permissions/principal-sheet", permHandler.SetPrincipalSheetPermission)
			admin.DELETE("/permissions/sheets/:id/principals/:principalType/:principalId/sheet", permHandler.DeletePrincipalSheetPermission)
			admin.POST("/permissions/principal-cell", permHandler.SetPrincipalCellPermission)
			admin.DELETE("/permissions/principal-cell/:id", permHandler.DeletePrincipalCellPermission)
			admin.GET("/permissions/sheets/:id/principals/:principalType/:principalId", permHandler.GetPrincipalPermissionConfig)
			admin.GET("/permissions/sheets/:id/roles/:roleId", permHandler.GetPermissionMatrixForRole)
			admin.GET("/permissions/sheets/:id/users", permHandler.ListUserSheetPermissions)
			admin.GET("/permissions/sheets/:id/users/:userId", permHandler.GetPermissionMatrixForUser)
			admin.GET("/permissions/sheets/:id/users/:userId/effective", permHandler.GetEffectivePermissionMatrixForUser)
			admin.GET("/permissions/sheets", permHandler.ListPermissionSheets)
			admin.GET("/permissions/sheets/:id/overview", permHandler.GetSheetPermissionOverview)
			admin.DELETE("/permissions/sheets/:id/legacy", permHandler.DeleteLegacySheetPermissions)
			admin.DELETE("/permissions/sheets/:id/legacy/:kind/:principalId", permHandler.DeleteLegacySheetPermissions)
			admin.POST("/workbooks/:id/assign", sheetHandler.AssignWorkbook)

			// Departments
			admin.POST("/departments", departmentHandler.Create)
			admin.PUT("/departments/:id", departmentHandler.Update)
			admin.DELETE("/departments/:id", departmentHandler.Delete)
			admin.PUT("/departments/:id/members", departmentHandler.SetMembers)

			// Attachments (admin)
			admin.DELETE("/attachments/:id", uploadHandler.DeleteFile)
			admin.DELETE("/gallery/directories/:id", channelHandler.DeleteGalleryDirectory)

			// Folder visibility (admin)
			admin.POST("/folders/:id/visibility", folderHandler.SetVisibility)

			// Backup (admin)
			admin.GET("/admin/backup/overview", backupHandler.GetOverview)
			admin.GET("/admin/backup/files", backupHandler.ListFiles)
			admin.POST("/admin/backup/jobs", backupHandler.StartBackupJob)
			admin.GET("/admin/backup/jobs", backupHandler.ListJobs)
			admin.GET("/admin/backup/jobs/:id", backupHandler.GetJob)
			admin.POST("/admin/backup/jobs/:id/cancel", backupHandler.CancelJob)
			admin.POST("/admin/backup/files/:name/verify", backupHandler.VerifyFile)
			admin.POST("/admin/backup/files/:name/download-token", backupHandler.CreateDownloadToken)
			admin.DELETE("/admin/backup/files/:name", backupHandler.DeleteFile)
			admin.GET("/admin/backup/schedule", backupHandler.GetSchedule)
			admin.PUT("/admin/backup/schedule", backupHandler.UpdateSchedule)
			admin.POST("/admin/backup/uploads/init", backupHandler.InitRestoreUpload)
			admin.PUT("/admin/backup/uploads/:uploadId/part", backupHandler.UploadRestorePart)
			admin.POST("/admin/backup/uploads/:uploadId/complete", backupHandler.CompleteRestoreUpload)
			admin.DELETE("/admin/backup/uploads/:uploadId", backupHandler.AbortRestoreUpload)
			admin.POST("/admin/backup/inspect", backupHandler.InspectBackup)
			admin.POST("/admin/backup/restore-job", backupHandler.StartRestoreJob)
			admin.GET("/admin/backup/database", backupHandler.DownloadDatabase)
			admin.GET("/admin/backup/config", backupHandler.DownloadConfig)
			admin.GET("/admin/backup/combined", backupHandler.DownloadCombined)
			admin.POST("/admin/backup/restore", backupHandler.RestoreDatabase)
			admin.GET("/admin/backup/automatic", backupHandler.AutomaticStatus)
			admin.POST("/admin/backup/automatic/run", backupHandler.RunAutomaticBackup)

			// AI Config (admin)
			admin.GET("/admin/ai/config", aiHandler.GetConfig)
			admin.PUT("/admin/ai/config", aiHandler.UpdateConfig)
			admin.GET("/admin/ai/assistants", aiHandler.ListAssistants)
			admin.POST("/admin/ai/assistants", aiHandler.CreateAssistant)
			admin.PUT("/admin/ai/assistants/:id", aiHandler.UpdateAssistant)
			admin.DELETE("/admin/ai/assistants/:id", aiHandler.DeleteAssistant)
			admin.POST("/admin/ai/assistants/:id/default", aiHandler.SetDefaultAssistant)
			admin.POST("/admin/ai/assistants/:id/test", aiHandler.TestAssistant)
			admin.GET("/admin/ai/translation-engine", aiHandler.GetTranslationEngineAdmin)
			admin.PUT("/admin/ai/translation-engine", aiHandler.UpdateTranslationEngine)
			admin.POST("/admin/ai/translation-engine/test", aiHandler.TestTranslationEngine)
			admin.POST("/admin/ai/spreadsheet/preview", aiHandler.PreviewSpreadsheetPlan)
			admin.POST("/admin/ai/spreadsheet/apply", aiHandler.ApplySpreadsheetPlan)

			// WhatsApp Config (admin)
			admin.GET("/admin/whatsapp/settings", whatsAppHandler.GetSettings)
			admin.PUT("/admin/whatsapp/settings", whatsAppHandler.UpdateSettings)
			admin.GET("/admin/whatsapp/accounts", whatsAppHandler.ListAccounts)
			admin.GET("/admin/whatsapp/accounts/:userId", whatsAppHandler.GetManagedAccount)
			admin.PUT("/admin/whatsapp/accounts/:userId/preferences", whatsAppHandler.UpdateManagedPreferences)
			admin.POST("/admin/whatsapp/accounts/:userId/:action", whatsAppHandler.ManagedAccountAction)
			admin.GET("/admin/whatsapp/accounts/:userId/chats", whatsAppHandler.ListManagedChats)

			// Poste.io mail client configuration (admin)
			admin.GET("/admin/mail/settings", mailHandler.GetSettings)
			admin.PUT("/admin/mail/settings", mailHandler.UpdateSettings)
			admin.GET("/admin/mail/accounts", mailHandler.ListAccounts)

			// XTLS / Mihomo outbound proxy (admin)
			admin.GET("/admin/proxy/status", proxyHandler.Status)
			admin.POST("/admin/proxy/subscription", proxyHandler.ImportSubscription)
			admin.POST("/admin/proxy/subscription/refresh", proxyHandler.RefreshSubscription)
			admin.DELETE("/admin/proxy/subscription", proxyHandler.DeleteSubscription)
			admin.GET("/admin/proxy/nodes", proxyHandler.ListNodes)
			admin.POST("/admin/proxy/nodes/test", proxyHandler.TestNodes)
			admin.POST("/admin/proxy/nodes/select", proxyHandler.SelectNode)
			admin.POST("/admin/proxy/connect", proxyHandler.Connect)
			admin.POST("/admin/proxy/disconnect", proxyHandler.Disconnect)
			admin.PUT("/admin/proxy/toggles", proxyHandler.UpdateToggles)
			admin.PUT("/admin/proxy/port", proxyHandler.UpdatePort)

			// Mobile App OTA Releases (admin)
			admin.GET("/admin/app-releases", appReleaseHandler.AdminList)
			admin.POST("/admin/app-releases/uploads/init", appReleaseHandler.InitUpload)
			admin.PUT("/admin/app-releases/uploads/:uploadId/part", appReleaseHandler.UploadPart)
			admin.POST("/admin/app-releases/uploads/:uploadId/complete", appReleaseHandler.CompleteUpload)
			admin.DELETE("/admin/app-releases/uploads/:uploadId", appReleaseHandler.AbortUpload)
			admin.PUT("/admin/app-releases/:id", appReleaseHandler.AdminUpdate)
			admin.POST("/admin/app-releases/:id/push", appReleaseHandler.AdminPush)
			admin.DELETE("/admin/app-releases/:id", appReleaseHandler.AdminDelete)
		}
		wireERPModules(erpWiringDeps{
			db: db, userRepo: userRepo, automationRepo: automationRepo, tradeRepo: tradeRepo, departmentRepo: departmentRepo,
			tradeService: tradeService, sheetService: sheetService, automationService: automationService, aiHandler: aiHandler, pushNotifications: pushTaskNotifications, api: api, admin: admin,
		})
	}

	// WebSocket
	r.GET("/ws", wsHandler.HandleWS)

	go whatsAppService.AutoStart()

	log.Printf("Server starting on port %s", cfg.Server.Port)
	server := &http.Server{
		Addr:              ":" + cfg.Server.Port,
		Handler:           r,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    1 << 20,
	}
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	go func() {
		<-quit
		log.Println("Shutdown signal received, draining in-flight HTTP requests...")
		bgCancel()
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		defer cancel()
		_ = server.Shutdown(ctx)
	}()
	if err := server.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("Failed to start server: %v", err)
	}
}

func broadcastAutomationCellChanges(hub *ws.Hub, sheetService *service.SheetService, actorID int64, changes []model.CellUpdate) {
	grouped := make(map[int64][]model.CellUpdate)
	for _, change := range changes {
		if change.SheetID <= 0 || change.Row < 0 || change.Col == "" {
			continue
		}
		grouped[change.SheetID] = append(grouped[change.SheetID], change)
	}
	for sheetID, sheetChanges := range grouped {
		hub.BroadcastToSheetByUser(sheetID, "", func(recipientUserID int64) []byte {
			filtered, err := sheetService.RealtimeCellChangesForUser(sheetID, recipientUserID, sheetChanges)
			if err != nil {
				log.Printf("failed to build automation changes for sheet %d user %d: %v", sheetID, recipientUserID, err)
				return nil
			}
			if len(filtered) == 0 {
				return nil
			}
			rawChanges, err := json.Marshal(filtered)
			if err != nil {
				return nil
			}
			payload, err := json.Marshal(ws.Message{
				Type: "batch_update", SheetID: sheetID, Changes: rawChanges,
				UserID: actorID, Username: "自动化",
			})
			if err != nil {
				return nil
			}
			return payload
		})
	}
}

func warnSecurityConfiguration(cfg *config.Config) {
	if cfg.Server.Mode != gin.ReleaseMode {
		return
	}
	if cfg.JWT.Secret == "yaerp-jwt-secret-change-me" {
		log.Print("SECURITY WARNING: JWT_SECRET is using the built-in default")
	}
	for _, origin := range cfg.Server.AllowedOrigins {
		if origin == "*" {
			log.Print("SECURITY WARNING: CORS_ALLOWED_ORIGINS permits every browser origin")
			break
		}
	}
	if cfg.Auth.AllowPublicRegistration {
		log.Print("SECURITY WARNING: public user registration is enabled")
	}
}

func warnDefaultAdminPassword(cfg *config.Config, userRepo *repo.UserRepo) {
	if cfg.Server.Mode != gin.ReleaseMode {
		return
	}
	admin, err := userRepo.GetByUsername("admin")
	if err != nil || admin == nil {
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(admin.Password), []byte("admin123")) == nil {
		log.Print("SECURITY WARNING: the default admin account still uses the initial password; change it immediately")
	}
}
