package service

import (
	"context"
	"database/sql"

	"yaerp/internal/model"
)

// ERPPlatformHooks exposes cross-cutting enterprise platform capabilities to
// all Wave 2 domain services (WMS, Finance, CRM/Buying, Manufacturing/QC, Ops)
// without introducing circular package dependencies.
type ERPPlatformHooks interface {
	IsModuleEnabled(moduleKey string) bool
	ModuleConfig(moduleKey string) map[string]any
	NextDocNo(ctx context.Context, tx *sql.Tx, doctype string) (string, error)
	RecordLink(ctx context.Context, tx *sql.Tx, link model.ERPDocumentLinkInput) error
	LogActivity(ctx context.Context, tx *sql.Tx, act model.ERPDocumentActivityInput) error
	EvaluateWorkflow(ctx context.Context, tx *sql.Tx, req model.ERPWorkflowEvalInput) (*model.ERPWorkflowEvalResult, error)
	Authorize(userID int64, moduleKey, doctype, action string) (*model.ERPEffectivePermission, error)
	NotifyUsers(userIDs []int64, notif model.ERPNotificationInput) error
}

// WMSStockPoster provides atomic transactional stock ledger posting and bin
// queries inside a caller-owned *sql.Tx. Implemented by Wave 2A ERPWMSService.
type WMSStockPoster interface {
	PostStockMoveTx(ctx context.Context, tx *sql.Tx, req model.WMSStockMoveRequest) (*model.WMSStockMoveResult, error)
	ReverseStockMoveTx(ctx context.Context, tx *sql.Tx, voucherType string, voucherID int64, actorID int64) error
	GetItemValuationRate(ctx context.Context, itemID, warehouseID int64) (float64, error)
	GetProjectedQty(ctx context.Context, itemID, warehouseID int64) (model.WMSBinSummary, error)
}

// FinanceGLPoster provides atomic transactional general ledger journal posting
// inside a caller-owned *sql.Tx. Implemented by Wave 2B ERPFinanceService.
type FinanceGLPoster interface {
	PostJournalTx(ctx context.Context, tx *sql.Tx, req model.ERPJournalPostRequest) (int64, error)
	ReverseJournalTx(ctx context.Context, tx *sql.Tx, journalID int64, actorID int64, reason string) (int64, error)
	GetAccountIDByCode(ctx context.Context, code string) (int64, error)
}

// ERPSearchProvider plugs a domain module into the Awesomebar global search
// endpoint (`GET /api/platform/search`). Registered during Wave 3 wiring.
type ERPSearchProvider func(ctx context.Context, userID int64, query string, limit int) ([]model.ERPSearchGroup, error)

// ERPWorkspaceKPIProvider plugs a domain module into the Enterprise Workspace
// (`GET /api/platform/workspace/summary`) Number Cards and Quick Lists.
type ERPWorkspaceKPIProvider func(ctx context.Context, userID int64) ([]model.ERPWorkspaceNumberCard, []model.ERPWorkspaceQuickItem, error)

// ERPWorkflowCallback notifies a domain service inside the approval decision
// transaction when an approval workflow instance reaches a final decision.
type ERPWorkflowCallback func(ctx context.Context, tx *sql.Tx, doctype string, docID int64, approved bool, actorID int64) error
