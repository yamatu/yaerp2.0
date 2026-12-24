package service

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var ErrWorkbookAccessDenied = errors.New("workbook access denied")
var ErrWorkbookDeletionDenied = errors.New("workbook deletion denied")
var ErrProtectionDenied = errors.New("protection denied")
var ErrSheetPermissionDenied = errors.New("sheet permission denied")
var ErrSheetExportDenied = errors.New("sheet export denied")
var ErrSheetLocked = errors.New("sheet is locked")
var ErrSheetArchived = errors.New("sheet is archived")
var ErrSheetStateDenied = errors.New("sheet state change denied")

const maxCopiedResourceNameRunes = 256

var copiedResourceSuffixPattern = regexp.MustCompile(`^(.+) - 副本(?: [0-9]+)?$`)

type protectionOwner struct {
	OwnerID                 int64   `json:"ownerId"`
	OwnerName               string  `json:"ownerName"`
	ReadonlyUserIDs         []int64 `json:"readonlyUserIds,omitempty"`
	ReadonlyDepartmentIDs   []int64 `json:"readonlyDepartmentIds,omitempty"`
	EditableUserIDs         []int64 `json:"editableUserIds,omitempty"`
	EditableDepartmentIDs   []int64 `json:"editableDepartmentIds,omitempty"`
	ViewHiddenUserIDs       []int64 `json:"viewHiddenUserIds,omitempty"`
	ViewHiddenDepartmentIDs []int64 `json:"viewHiddenDepartmentIds,omitempty"`
	LockEditing             *bool   `json:"lockEditing,omitempty"`
	Hidden                  bool    `json:"hidden,omitempty"`
	HideFormula             bool    `json:"hideFormula,omitempty"`
	ProtectedAt             string  `json:"protectedAt"`
}

type protectionMaps struct {
	Rows    map[string]protectionOwner `json:"rows,omitempty"`
	Columns map[string]protectionOwner `json:"columns,omitempty"`
	Cells   map[string]protectionOwner `json:"cells,omitempty"`
}

type SheetService struct {
	sheetRepo               *repo.SheetRepo
	permService             *PermissionService
	history                 *SheetHistoryService
	cellChangeHook          func(userID int64, changes []model.CellUpdate, source string)
	cellApprovalInterceptor func(userID int64, changes []model.CellUpdate, source string) (*model.CellUpdateResult, error)
	sheetWriteLocks         [64]sync.Mutex
	readFlightMu            sync.Mutex
	readFlights             map[int64]*sheetReadFlight
}

type sheetReadFlight struct {
	done  chan struct{}
	sheet *model.Sheet
	err   error
}

// getSheetCoalesced coalesces concurrent read-only GetSheet calls for the same
// sheetID so 200 employees opening a shared 10 MB sheet simultaneously issue
// only one PostgreSQL TOAST read instead of 200. Zero staleness: the flight
// entry is removed as soon as the single query completes.
func (s *SheetService) getSheetCoalesced(sheetID int64) (*model.Sheet, error) {
	s.readFlightMu.Lock()
	if s.readFlights == nil {
		s.readFlights = make(map[int64]*sheetReadFlight)
	}
	if flight, exists := s.readFlights[sheetID]; exists {
		s.readFlightMu.Unlock()
		<-flight.done
		if flight.err != nil || flight.sheet == nil {
			return nil, flight.err
		}
		cp := *flight.sheet
		return &cp, nil
	}
	flight := &sheetReadFlight{done: make(chan struct{})}
	s.readFlights[sheetID] = flight
	s.readFlightMu.Unlock()

	defer func() {
		s.readFlightMu.Lock()
		delete(s.readFlights, sheetID)
		s.readFlightMu.Unlock()
		close(flight.done)
	}()

	sheet, err := s.GetSheet(sheetID)
	flight.sheet = sheet
	flight.err = err

	if err != nil || sheet == nil {
		return nil, err
	}
	cp := *sheet
	return &cp, nil
}

func (s *SheetService) lockSheetWrite(sheetID int64) func() {
	idx := sheetID % int64(len(s.sheetWriteLocks))
	if idx < 0 {
		idx = -idx
	}
	mu := &s.sheetWriteLocks[idx]
	mu.Lock()
	return mu.Unlock
}

// LockSheetWrite serializes concurrent read-modify-write mutations for a sheet
// across snapshot saves, incremental cell patches, row/protection edits, and
// version restores. Callers must never nest two LockSheetWrite calls.
func (s *SheetService) LockSheetWrite(sheetID int64) func() {
	return s.lockSheetWrite(sheetID)
}

func NewSheetService(sheetRepo *repo.SheetRepo, permService *PermissionService, history ...*SheetHistoryService) *SheetService {
	var historyService *SheetHistoryService
	if len(history) > 0 {
		historyService = history[0]
	}
	svc := &SheetService{sheetRepo: sheetRepo, permService: permService, history: historyService}
	if historyService != nil {
		historyService.SetSheetWriteLocker(svc.lockSheetWrite)
	}
	return svc
}

func (s *SheetService) SetCellChangeHook(hook func(userID int64, changes []model.CellUpdate, source string)) {
	s.cellChangeHook = hook
}

func (s *SheetService) SetCellApprovalInterceptor(hook func(userID int64, changes []model.CellUpdate, source string) (*model.CellUpdateResult, error)) {
	s.cellApprovalInterceptor = hook
}

func (s *SheetService) NotifyCellChanges(userID int64, changes []model.CellUpdate, source string) {
	if s.cellChangeHook == nil || len(changes) == 0 {
		return
	}
	copyOfChanges := append([]model.CellUpdate(nil), changes...)
	for index := range copyOfChanges {
		copyOfChanges[index].Value = append(json.RawMessage(nil), copyOfChanges[index].Value...)
	}
	if source == "automation" {
		s.cellChangeHook(userID, copyOfChanges, source)
		return
	}
	go s.cellChangeHook(userID, copyOfChanges, source)
}

func (s *SheetService) beginHistory(userID, sheetID int64, source, action, summary string, coalesce bool) (*sheetMutationHistory, error) {
	if s.history == nil {
		return nil, nil
	}
	return s.history.prepareMutation(userID, sheetID, source, action, summary, coalesce)
}

func (s *SheetService) finishHistory(history *sheetMutationHistory) error {
	if s.history == nil || history == nil {
		return nil
	}
	return s.history.completeMutation(history)
}

func (s *SheetService) CaptureCurrentVersion(userID, sheetID int64, source, summary string, coalesce bool) (*model.SheetVersion, error) {
	if s.history == nil {
		return nil, nil
	}
	snapshot, err := s.history.historyRepo.LoadSheetSnapshot(sheetID)
	if err != nil {
		return nil, err
	}
	version, _, err := s.history.captureSnapshot(model.SheetVersionCapture{
		UserID: userID, SheetID: sheetID, Source: source, Summary: summary, Coalesce: coalesce,
	}, snapshot)
	return version, err
}

func (s *SheetService) RecordOperation(event model.OperationEvent) error {
	if s.history == nil {
		return nil
	}
	return s.history.recordOperation(event)
}

func (s *SheetService) UpdateSheetWithSource(userID int64, sheet *model.Sheet, source, action, summary string, coalesce bool) error {
	if sheet == nil || sheet.ID <= 0 {
		return fmt.Errorf("invalid sheet")
	}
	unlock := s.lockSheetWrite(sheet.ID)
	defer unlock()
	history, err := s.beginHistory(userID, sheet.ID, source, action, summary, coalesce)
	if err != nil {
		return err
	}
	if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
		return err
	}
	return s.finishHistory(history)
}

// Workbook operations

func (s *SheetService) CreateWorkbookForUser(userID int64, workbook *model.Workbook) error {
	return s.CreateWorkbookForUserWithSource(userID, workbook, "web", "创建工作簿")
}

func (s *SheetService) CreateWorkbookForUserWithSource(userID int64, workbook *model.Workbook, source, summary string) error {
	if err := s.ensureWorkbookFolderWritable(userID, workbook.FolderID); err != nil {
		return err
	}
	if err := s.sheetRepo.CreateWorkbook(workbook); err != nil {
		return err
	}
	return s.RecordOperation(model.OperationEvent{
		UserID: userID, ResourceType: "workbook", ResourceID: workbook.ID,
		Action: "workbook.create", Source: source, Summary: summary,
		Metadata: map[string]any{
			"workbook_id": workbook.ID, "workbook_name": workbook.Name, "folder_id": workbook.FolderID,
		},
	})
}

func (s *SheetService) ensureWorkbookFolderWritable(userID int64, folderID *int64) error {
	if folderID == nil {
		return nil
	}
	canWriteFolder, err := s.permService.CanWriteFolder(*folderID, userID)
	if err != nil {
		return err
	}
	if !canWriteFolder {
		return ErrFolderManageDenied
	}
	return nil
}

func nextCopiedResourceName(sourceName string, existingNames []string) string {
	baseName := strings.TrimSpace(sourceName)
	if baseName == "" {
		baseName = "未命名"
	}
	for {
		matches := copiedResourceSuffixPattern.FindStringSubmatch(baseName)
		if len(matches) != 2 {
			break
		}
		baseName = strings.TrimSpace(matches[1])
	}

	existing := make(map[string]struct{}, len(existingNames))
	for _, name := range existingNames {
		existing[strings.ToLower(strings.TrimSpace(name))] = struct{}{}
	}

	for index := 0; ; index++ {
		suffix := " - 副本"
		if index > 0 {
			suffix = fmt.Sprintf(" - 副本 %d", index)
		}
		candidate := fitCopiedResourceName(baseName, suffix)
		if _, exists := existing[strings.ToLower(candidate)]; !exists {
			return candidate
		}
	}
}

func fitCopiedResourceName(baseName, suffix string) string {
	baseRunes := []rune(strings.TrimSpace(baseName))
	suffixRunes := []rune(suffix)
	maxBaseRunes := maxCopiedResourceNameRunes - len(suffixRunes)
	if len(baseRunes) > maxBaseRunes {
		baseRunes = baseRunes[:maxBaseRunes]
	}
	return string(baseRunes) + suffix
}

func duplicatedWorkbookMetadata(metadata json.RawMessage) (json.RawMessage, error) {
	payload := make(map[string]interface{})
	if len(metadata) > 0 {
		if err := json.Unmarshal(metadata, &payload); err != nil {
			return nil, fmt.Errorf("parse workbook metadata for copy: %w", err)
		}
	}
	if payload == nil {
		payload = make(map[string]interface{})
	}
	delete(payload, "workbookState")
	delete(payload, sheetTabColorsKey)
	delete(payload, "source_workbook_id")
	delete(payload, "assigned_by")
	delete(payload, "assigned_at")
	return json.Marshal(payload)
}

func (s *SheetService) DuplicateWorkbookForUser(userID, workbookID int64) (*model.Workbook, error) {
	source, err := s.sheetRepo.GetWorkbook(workbookID)
	if err != nil {
		return nil, err
	}
	if err := applyWorkbookLifecycleState(source); err != nil {
		return nil, err
	}
	canManage, err := s.CanManageWorkbook(userID, source)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, ErrWorkbookAccessDenied
	}
	if err := s.ensureWorkbookVisible(source, userID); err != nil {
		return nil, err
	}
	if err := s.ensureWorkbookFolderWritable(userID, source.FolderID); err != nil {
		return nil, err
	}

	existingNames, err := s.sheetRepo.ListWorkbookNames(userID, source.FolderID)
	if err != nil {
		return nil, err
	}
	metadata, err := duplicatedWorkbookMetadata(source.Metadata)
	if err != nil {
		return nil, err
	}
	clone := &model.Workbook{
		Name:        nextCopiedResourceName(source.Name, existingNames),
		Description: source.Description,
		OwnerID:     userID,
		FolderID:    source.FolderID,
		Metadata:    metadata,
		IsTemplate:  source.IsTemplate,
		Status:      source.Status,
	}
	if err := s.sheetRepo.DuplicateWorkbook(source.ID, clone, userID); err != nil {
		return nil, err
	}
	clonedSheets, err := s.sheetRepo.GetSheetsByWorkbook(clone.ID)
	if err != nil {
		return nil, err
	}
	for index := range clonedSheets {
		if _, err := s.CaptureCurrentVersion(userID, clonedSheets[index].ID, "web", "复制工作簿时创建初始版本", false); err != nil {
			return nil, err
		}
	}
	if err := s.RecordOperation(model.OperationEvent{
		UserID: userID, ResourceType: "workbook", ResourceID: clone.ID,
		Action: "workbook.duplicate", Source: "web", Summary: "复制工作簿",
		Metadata: map[string]any{
			"workbook_id": clone.ID, "workbook_name": clone.Name,
			"source_workbook_id": source.ID, "source_workbook_name": source.Name,
		},
	}); err != nil {
		return nil, err
	}
	return clone, nil
}

func (s *SheetService) GetWorkbook(id int64, userID int64) (*model.Workbook, error) {
	return s.getWorkbook(id, userID, s.permService.NewAccessScope())
}

// GetWorkbookSummary is GetWorkbook without cell data: the sheets carry their
// structure and rules only. Opening a workbook therefore neither transfers nor
// masks the cells of every sheet; the editor loads the active sheet itself.
func (s *SheetService) GetWorkbookSummary(id int64, userID int64) (*model.Workbook, error) {
	return s.getWorkbookWithOptions(id, userID, s.permService.NewAccessScope(), true)
}

// CanViewWorkbookWithScope verifies workbook visibility (including having at
// least one visible sheet) using sheet summaries only — avoiding multi-MB cell
// payload loads and sharing permission lookups across a batch via scope.
func (s *SheetService) CanViewWorkbookWithScope(id, userID int64, scope *AccessScope) (bool, error) {
	if scope == nil {
		scope = s.permService.NewAccessScope()
	}
	if _, err := s.getWorkbookWithOptions(id, userID, scope, true); err != nil {
		if errors.Is(err, ErrWorkbookAccessDenied) || strings.Contains(strings.ToLower(err.Error()), "not found") {
			return false, nil
		}
		return false, err
	}
	return true, nil
}

// getWorkbook resolves the workbook, its visible sheets and the access level of
// each of them, sharing the permission lookups through the scope. Callers that
// resolve several workbooks in one request pass the same scope so the role,
// folder and workbook rows are read once.
func (s *SheetService) getWorkbook(id int64, userID int64, scope *AccessScope) (*model.Workbook, error) {
	return s.getWorkbookWithOptions(id, userID, scope, false)
}

func (s *SheetService) getWorkbookWithOptions(id int64, userID int64, scope *AccessScope, summary bool) (*model.Workbook, error) {
	wb, err := scope.Workbook(id)
	if err != nil {
		return nil, err
	}
	if err := applyWorkbookLifecycleState(wb); err != nil {
		return nil, err
	}
	if err := s.ensureWorkbookVisibleScoped(wb, userID, scope); err != nil {
		return nil, err
	}
	loadSheets := s.sheetRepo.GetSheetsByWorkbook
	if summary {
		loadSheets = s.sheetRepo.GetSheetSummariesByWorkbook
	}
	sheets, err := loadSheets(id)
	if err != nil {
		return nil, err
	}
	if err := applySheetLifecycleStates(sheets); err != nil {
		return nil, err
	}

	canManageWorkbook, err := scope.CanManageWorkbook(wb, userID)
	if err != nil {
		return nil, fmt.Errorf("check workbook manage permission: %w", err)
	}
	wb.CanManage = canManageWorkbook
	isAdmin, err := scope.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	if isAdmin {
		for index := range sheets {
			sheets[index].AccessLevel = "write"
		}
		wb.Sheets = sheets
		return wb, nil
	}

	canViewWorkbook, err := scope.CanViewWorkbook(wb, userID)
	if err != nil {
		return nil, err
	}
	if !canViewWorkbook {
		return nil, ErrWorkbookAccessDenied
	}
	if len(sheets) == 0 {
		wb.Sheets = []model.Sheet{}
		return wb, nil
	}

	visibleSheets := make([]model.Sheet, 0, len(sheets))
	for _, sheet := range sheets {
		if sheet.IsHidden {
			continue
		}
		matrix, err := scope.PermissionMatrix(sheet.ID, userID)
		if err != nil {
			return nil, fmt.Errorf("check sheet %d permission: %w", sheet.ID, err)
		}
		if matrix.Sheet.CanView {
			if matrix.Sheet.CanEdit {
				sheet.AccessLevel = "write"
			} else {
				sheet.AccessLevel = "read"
			}
			if summary {
				// No cell data was loaded, so there is nothing to mask.
				visibleSheets = append(visibleSheets, sheet)
				continue
			}
			masked, err := s.maskSheetForUserScoped(&sheet, userID, matrix, scope)
			if err != nil {
				return nil, err
			}
			visibleSheets = append(visibleSheets, *masked)
		}
	}

	if len(visibleSheets) == 0 {
		return nil, ErrWorkbookAccessDenied
	}

	wb.Sheets = visibleSheets
	return wb, nil
}

func (s *SheetService) ListWorkbooks(userID int64, page, size int) ([]model.Workbook, int64, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, 0, err
	}

	if isAdmin {
		workbooks, total, err := s.sheetRepo.ListWorkbooks(nil, page, size)
		if err != nil {
			return nil, 0, err
		}
		if err := applyWorkbookLifecycleStates(workbooks); err != nil {
			return nil, 0, err
		}
		return workbooks, total, nil
	}

	allWorkbooks, err := s.sheetRepo.ListAllActiveWorkbooks(10000)
	if err != nil {
		return nil, 0, err
	}

	// One access scope for the whole page: role, folder visibility and ancestor
	// path lookups are shared instead of repeated for every workbook.
	scope := s.permService.NewAccessScope()

	// Pre-filter candidate workbooks with a single indexed query when no custom
	// override hooks are registered, eliminating thousands of N+1 per-workbook
	// and per-sheet permission queries for non-admin users.
	var candidateWorkbooks map[int64]bool
	if s.permService.workbookOverride == nil && s.permService.sheetOverride == nil {
		if _, roleIDs, roleErr := s.permService.getUserRolesCached(userID, &scope.cache); roleErr == nil {
			if deptIDs, deptErr := scope.DepartmentIDs(userID); deptErr == nil {
				if candidates, candErr := s.sheetRepo.GetCandidateWorkbookIDsForUser(userID, roleIDs, deptIDs); candErr == nil {
					candidateWorkbooks = candidates
				}
			}
		}
	}

	accessible := make([]model.Workbook, 0, len(allWorkbooks))
	for i := range allWorkbooks {
		workbook := &allWorkbooks[i]
		if err := applyWorkbookLifecycleState(workbook); err != nil {
			return nil, 0, err
		}
		if candidateWorkbooks != nil {
			if workbook.IsHidden {
				continue
			}
			if workbook.OwnerID != userID && !workbook.IsPublic && !candidateWorkbooks[workbook.ID] {
				if workbook.FolderID == nil {
					continue
				}
				hasFolder, err := scope.HasFolderViewAccess(*workbook.FolderID, userID)
				if err != nil {
					return nil, 0, err
				}
				if !hasFolder {
					continue
				}
				accessible = append(accessible, *workbook)
				continue
			}
		}
		canView, err := scope.CanViewWorkbook(workbook, userID)
		if err != nil {
			return nil, 0, err
		}
		if canView {
			accessible = append(accessible, *workbook)
		}
	}

	total := int64(len(accessible))
	start := (page - 1) * size
	if start >= len(accessible) {
		return []model.Workbook{}, total, nil
	}
	end := start + size
	if end > len(accessible) {
		end = len(accessible)
	}

	return accessible[start:end], total, nil
}

func (s *SheetService) UpdateWorkbookForUser(userID int64, workbook *model.Workbook) error {
	existing, err := s.sheetRepo.GetWorkbook(workbook.ID)
	if err != nil {
		return err
	}
	if err := applyWorkbookLifecycleState(existing); err != nil {
		return err
	}

	canManageWorkbook, err := s.CanManageWorkbook(userID, existing)
	if err != nil {
		return err
	}
	if !canManageWorkbook {
		return ErrWorkbookAccessDenied
	}
	if err := s.ensureWorkbookVisible(existing, userID); err != nil {
		return err
	}

	if workbook.Name == "" {
		workbook.Name = existing.Name
	}
	if workbook.Description == nil {
		workbook.Description = existing.Description
	}
	if len(workbook.Metadata) == 0 {
		workbook.Metadata = existing.Metadata
	}
	workbook.OwnerID = existing.OwnerID
	workbook.FolderID = existing.FolderID
	workbook.IsTemplate = existing.IsTemplate
	workbook.Status = existing.Status

	if err := s.sheetRepo.UpdateWorkbook(workbook); err != nil {
		return err
	}
	return s.RecordOperation(model.OperationEvent{
		UserID: userID, ResourceType: "workbook", ResourceID: workbook.ID,
		Action: "workbook.update", Source: "web", Summary: "更新工作簿信息",
		OldValue: map[string]any{"name": existing.Name, "description": existing.Description},
		NewValue: map[string]any{"name": workbook.Name, "description": workbook.Description},
		Metadata: map[string]any{"workbook_id": workbook.ID, "workbook_name": workbook.Name},
	})
}

func (s *SheetService) DeleteWorkbookForUser(userID, id int64) error {
	workbook, err := s.sheetRepo.GetWorkbook(id)
	if err != nil {
		return err
	}
	if err := applyWorkbookLifecycleState(workbook); err != nil {
		return err
	}

	canManageWorkbook, err := s.CanManageWorkbook(userID, workbook)
	if err != nil {
		return err
	}
	if !canManageWorkbook {
		return ErrWorkbookAccessDenied
	}

	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return err
	}
	if !isAdmin {
		if workbook.IsLocked || workbook.IsHidden {
			return fmt.Errorf("%w: 当前工作簿已被管理员锁定或隐藏，仅管理员可以删除", ErrWorkbookDeletionDenied)
		}
		if workbookIsAssigned(workbook) {
			return fmt.Errorf("%w: 任务工作簿仅管理员可以删除", ErrWorkbookDeletionDenied)
		}

		sheets, err := s.sheetRepo.GetSearchSheets(workbook.ID)
		if err != nil {
			return err
		}
		if err := applySheetLifecycleStates(sheets); err != nil {
			return err
		}
		for _, sheet := range sheets {
			if sheet.IsLocked || sheet.IsArchived {
				return fmt.Errorf("%w: 包含已锁定或已归档的工作表，仅管理员可以删除", ErrWorkbookDeletionDenied)
			}
			if err := ensureProtectionOwnership(sheet.Config, userID, "删除工作簿"); err != nil {
				return fmt.Errorf("%w: 工作表「%s」包含其他人设置的保护或隐藏区域", ErrWorkbookDeletionDenied, sheet.Name)
			}
		}
	}

	if err := s.sheetRepo.SoftDeleteWorkbook(id, userID); err != nil {
		return err
	}
	return s.RecordOperation(model.OperationEvent{
		UserID: userID, ResourceType: "workbook", ResourceID: id,
		Action: "workbook.delete", Source: "web", Summary: "删除工作簿到回收站",
		Metadata: map[string]any{"workbook_id": id, "workbook_name": workbook.Name},
	})
}

func (s *SheetService) UpdateWorkbookState(userID, id int64, username, action string) (*model.Workbook, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, err
	}

	workbook, err := s.sheetRepo.GetWorkbook(id)
	if err != nil {
		return nil, err
	}
	canManage, err := s.permService.CanManageWorkbook(workbook, userID)
	if err != nil {
		return nil, err
	}
	if action == "publish" || action == "unpublish" {
		if !canManage {
			return nil, fmt.Errorf("%w: only the owner or an admin can change public access", ErrWorkbookAccessDenied)
		}
	} else if !isAdmin {
		return nil, fmt.Errorf("%w: only admins can change workbook state", ErrWorkbookAccessDenied)
	}
	payload, state, err := parseWorkbookLifecycleState(workbook.Metadata)
	if err != nil {
		return nil, err
	}
	oldState := map[string]any{
		"locked": state.Locked != nil, "hidden": state.Hidden != nil, "public": state.Public != nil,
	}

	actor := &sheetStateUser{ID: userID, Name: username, At: time.Now().Format(time.RFC3339)}
	switch action {
	case "lock":
		state.Locked = actor
	case "unlock":
		state.Locked = nil
	case "hide":
		state.Hidden = actor
	case "unhide":
		state.Hidden = nil
	case "publish":
		state.Public = actor
	case "unpublish":
		state.Public = nil
	default:
		return nil, fmt.Errorf("unsupported workbook state action")
	}

	if state.Locked == nil && state.Hidden == nil && state.Public == nil {
		delete(payload, "workbookState")
	} else {
		payload["workbookState"] = state
	}

	nextMetadata, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal workbook state metadata: %w", err)
	}

	workbook.Metadata = nextMetadata
	if err := s.sheetRepo.UpdateWorkbook(workbook); err != nil {
		return nil, err
	}

	updated, err := s.sheetRepo.GetWorkbook(id)
	if err != nil {
		return nil, err
	}
	if err := applyWorkbookLifecycleState(updated); err != nil {
		return nil, err
	}
	if err := s.RecordOperation(model.OperationEvent{
		UserID: userID, ResourceType: "workbook", ResourceID: id,
		Action: "workbook.state.update", Source: "web", Summary: "更新工作簿状态",
		OldValue: oldState,
		NewValue: map[string]any{
			"locked": updated.IsLocked, "hidden": updated.IsHidden, "public": updated.IsPublic,
		},
		Metadata: map[string]any{
			"workbook_id": id, "workbook_name": updated.Name, "state_action": action,
		},
	}); err != nil {
		return nil, err
	}
	return updated, nil
}

func (s *SheetService) UpdateWorkbookStates(userID int64, workbookIDs []int64, username, action string) ([]model.Workbook, error) {
	updated := make([]model.Workbook, 0, len(workbookIDs))
	seen := make(map[int64]struct{}, len(workbookIDs))

	for _, workbookID := range workbookIDs {
		if workbookID == 0 {
			continue
		}
		if _, ok := seen[workbookID]; ok {
			continue
		}
		seen[workbookID] = struct{}{}

		workbook, err := s.UpdateWorkbookState(userID, workbookID, username, action)
		if err != nil {
			return nil, err
		}
		updated = append(updated, *workbook)
	}

	return updated, nil
}

// Sheet operations

func (s *SheetService) CreateSheetForUser(userID int64, sheet *model.Sheet) error {
	return s.CreateSheetForUserWithSource(userID, sheet, "web", "创建工作表")
}

func (s *SheetService) CreateSheetForUserWithSource(userID int64, sheet *model.Sheet, source, summary string) error {
	wb, err := s.sheetRepo.GetWorkbook(sheet.WorkbookID)
	if err != nil {
		return err
	}
	if err := s.ensureCanAddSheet(userID, wb); err != nil {
		return err
	}

	nextSortOrder, err := s.sheetRepo.GetNextSheetSortOrder(sheet.WorkbookID)
	if err != nil {
		return err
	}
	sheet.SortOrder = nextSortOrder

	if err := s.sheetRepo.CreateSheet(sheet); err != nil {
		return err
	}
	if _, err := s.CaptureCurrentVersion(userID, sheet.ID, source, summary, false); err != nil {
		return err
	}
	return s.RecordOperation(model.OperationEvent{
		UserID: userID, SheetID: sheet.ID, ResourceType: "sheet", ResourceID: sheet.ID,
		Action: "sheet.create", Source: source, Summary: summary,
		Metadata: map[string]any{"sheet_name": sheet.Name, "workbook_id": sheet.WorkbookID},
	})
}

func (s *SheetService) ensureCanAddSheet(userID int64, workbook *model.Workbook) error {
	if workbook == nil {
		return ErrWorkbookAccessDenied
	}
	if err := applyWorkbookLifecycleState(workbook); err != nil {
		return err
	}

	canManageWorkbook, err := s.CanManageWorkbook(userID, workbook)
	if err != nil {
		return err
	}
	if !canManageWorkbook {
		return ErrWorkbookAccessDenied
	}
	if err := s.ensureWorkbookVisible(workbook, userID); err != nil {
		return err
	}
	if workbook.IsLocked {
		isAdmin, err := s.permService.IsAdmin(userID)
		if err != nil {
			return err
		}
		if !isAdmin {
			return fmt.Errorf("%w: 当前工作簿已锁定，仅管理员可以新增工作表", ErrWorkbookAccessDenied)
		}
	}
	return nil
}

func (s *SheetService) DuplicateSheetForUser(userID, sheetID int64) (*model.Sheet, error) {
	source, err := s.sheetRepo.GetSearchSheet(sheetID)
	if err != nil {
		return nil, err
	}
	if err := applySheetLifecycleState(source); err != nil {
		return nil, err
	}
	workbook, err := s.sheetRepo.GetWorkbook(source.WorkbookID)
	if err != nil {
		return nil, err
	}
	if err := s.ensureCanAddSheet(userID, workbook); err != nil {
		return nil, err
	}
	if source.IsHidden {
		isAdmin, err := s.permService.IsAdmin(userID)
		if err != nil {
			return nil, err
		}
		if !isAdmin {
			return nil, fmt.Errorf("%w: 当前工作表已隐藏，仅管理员可以复制", ErrWorkbookAccessDenied)
		}
	}

	existingNames, err := s.sheetRepo.ListSheetNamesByWorkbook(source.WorkbookID)
	if err != nil {
		return nil, err
	}
	nextSortOrder, err := s.sheetRepo.GetNextSheetSortOrder(source.WorkbookID)
	if err != nil {
		return nil, err
	}
	clone, err := s.sheetRepo.DuplicateSheet(
		source.ID,
		source.WorkbookID,
		nextCopiedResourceName(source.Name, existingNames),
		nextSortOrder,
		userID,
	)
	if err != nil {
		return nil, err
	}
	if err := applySheetLifecycleState(clone); err != nil {
		return nil, err
	}
	if _, err := s.CaptureCurrentVersion(userID, clone.ID, "web", "复制工作表", false); err != nil {
		return nil, err
	}
	if err := s.RecordOperation(model.OperationEvent{
		UserID: userID, SheetID: clone.ID, ResourceType: "sheet", ResourceID: clone.ID,
		Action: "sheet.duplicate", Source: "web", Summary: "复制工作表",
		Metadata: map[string]any{"source_sheet_id": source.ID, "sheet_name": clone.Name, "workbook_id": clone.WorkbookID},
	}); err != nil {
		return nil, err
	}
	return clone, nil
}

func (s *SheetService) UpdateSheetForUser(userID int64, existing, sheet *model.Sheet) error {
	_, err := s.UpdateSheetForUserWithOps(userID, existing, sheet, nil)
	return err
}

// SheetSaveOutcome reports server side follow-ups of a snapshot save.
type SheetSaveOutcome struct {
	// ComputedValues are recalculated results of formulas hidden from the
	// saving user, to be applied in that user's editor.
	ComputedValues []model.CellUpdate
	// ComputedFormulas are the same cells with their formulas, to broadcast.
	ComputedFormulas []model.CellUpdate
}

// UpdateSheetForUserWithOps saves an editor snapshot. ops describes the row and
// column inserts, removals and moves behind the snapshot; protections follow
// them.
func (s *SheetService) UpdateSheetForUserWithOps(userID int64, existing, sheet *model.Sheet, ops []model.SheetStructureOp) (*SheetSaveOutcome, error) {
	return s.UpdateSheetForUserWithSource(userID, existing, sheet, ops, "web", "sheet.update", "更新工作表内容或格式")
}

// UpdateSheetForUserWithOpsLocked is UpdateSheetForUserWithOps for callers
// that already hold LockSheetWrite(sheet.ID) across their read-prepare-write cycle.
func (s *SheetService) UpdateSheetForUserWithOpsLocked(userID int64, existing, sheet *model.Sheet, ops []model.SheetStructureOp) (*SheetSaveOutcome, error) {
	return s.updateSheetForUserWithSourceLocked(userID, existing, sheet, ops, "web", "sheet.update", "更新工作表内容或格式")
}

// UpdateSheetForUserWithSource is the editor save with every gate the web
// editor goes through (lifecycle state, structure protections, hidden cells,
// per-cell authorisation). Server side writers acting for a user, such as the
// AI agent, use it so they can never change more than the user could in the
// editor.
func (s *SheetService) UpdateSheetForUserWithSource(userID int64, existing, sheet *model.Sheet, ops []model.SheetStructureOp, source, action, summary string) (*SheetSaveOutcome, error) {
	if sheet == nil || sheet.ID <= 0 {
		return nil, fmt.Errorf("invalid sheet")
	}
	unlock := s.lockSheetWrite(sheet.ID)
	defer unlock()
	return s.updateSheetForUserWithSourceLocked(userID, existing, sheet, ops, source, action, summary)
}

func (s *SheetService) updateSheetForUserWithSourceLocked(userID int64, existing, sheet *model.Sheet, ops []model.SheetStructureOp, source, action, summary string) (*SheetSaveOutcome, error) {
	if err := applySheetLifecycleState(existing); err != nil {
		return nil, err
	}
	if err := s.ensureSheetModificationAllowed(existing, userID); err != nil {
		return nil, err
	}
	if sheet.Name != existing.Name || sheet.SortOrder != existing.SortOrder {
		canManage := false
		if wb, wbErr := s.sheetRepo.GetWorkbook(existing.WorkbookID); wbErr == nil && wb != nil {
			canManage, _ = s.CanManageWorkbook(userID, wb)
		}
		if !canManage {
			sheet.Name = existing.Name
			sheet.SortOrder = existing.SortOrder
		}
	}
	remapped, err := s.ensureProtectedStructureMutationAllowed(userID, existing, sheet, ops)
	if err != nil {
		return nil, err
	}
	restoredConfig, err := s.restoreHiddenCellsForUser(existing.ID, userID, existing.Config, sheet.Config, existing.Columns)
	if err != nil {
		return nil, err
	}
	sheet.Config = restoredConfig
	if err := s.ensureCellMutationsAuthorized(userID, existing, sheet); err != nil {
		return nil, err
	}

	mergedConfig, err := mergeProtectionState(existing.Config, sheet.Config)
	if err != nil {
		return nil, err
	}
	if remapped != nil {
		payload, _, _, err := parseSheetConfigProtection(mergedConfig)
		if err != nil {
			return nil, err
		}
		finalizeProtectionPayload(payload, remapped.protections, remapped.legacyLocks)
		if mergedConfig, err = json.Marshal(payload); err != nil {
			return nil, fmt.Errorf("marshal remapped protection config: %w", err)
		}
	}
	removedColumns, err := removedColumnKeys(existing.Columns, sheet.Columns)
	if err != nil {
		return nil, err
	}
	if len(removedColumns) > 0 {
		mergedConfig, err = removeColumnProtectionState(mergedConfig, removedColumns)
		if err != nil {
			return nil, err
		}
	}
	sheet.Config = mergedConfig
	outcome := &SheetSaveOutcome{}
	recomputed, err := s.recomputeHiddenFormulasForSave(userID, existing, sheet)
	if err != nil {
		return nil, err
	}
	if recomputed != nil {
		sheet.Config = recomputed.config
		outcome.ComputedValues = recomputed.values
		outcome.ComputedFormulas = recomputed.formulas
	}
	if source == "web" && s.history != nil {
		if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
			return nil, err
		}
		// Record version history & audit diff off the HTTP hot path using the
		// in-memory before/after snapshots already held here.
		s.history.recordSheetTransitionAsync(userID, existing, sheet, source, action, summary, true)
		return outcome, nil
	}
	history, err := s.beginHistory(userID, sheet.ID, source, action, summary, true)
	if err != nil {
		return nil, err
	}

	if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
		return nil, err
	}
	return outcome, s.finishHistory(history)
}

// recomputeHiddenFormulasForSave refreshes the results of formulas hidden from
// the saving user: that user's editor has no formula to compute them with.
func (s *SheetService) loadForeignSheetCellLoader(workbookID, excludeSheetID int64) foreignSheetLoader {
	var workbookSheets map[string]map[string]map[string]json.RawMessage
	return func(name string) map[string]map[string]json.RawMessage {
		if workbookSheets == nil {
			workbookSheets = map[string]map[string]map[string]json.RawMessage{}
			siblings, err := s.sheetRepo.GetSheetsByWorkbook(workbookID)
			if err != nil {
				return nil
			}
			for _, sibling := range siblings {
				if sibling.ID == excludeSheetID {
					continue
				}
				// The formula's owner chose to publish its result, so it is
				// computed from the stored data; only the result is returned.
				if cells, err := decodeRawCellData(sibling.Config); err == nil && cells != nil {
					workbookSheets[sibling.Name] = cells
				}
			}
		}
		return workbookSheets[name]
	}
}

func effectiveHiddenFormulaOwner(protections protectionMaps, rowIndex int, columnKey string, userID int64, departmentIDs map[int64]struct{}) (int64, bool) {
	if info, ok := protections.Cells[fmt.Sprintf("%d:%s", rowIndex, columnKey)]; ok && protectionInfoHidesFormula(info, userID, departmentIDs) {
		return info.OwnerID, true
	}
	if info, ok := protections.Rows[strconv.Itoa(rowIndex)]; ok && protectionInfoHidesFormula(info, userID, departmentIDs) {
		return info.OwnerID, true
	}
	if info, ok := protections.Columns[columnKey]; ok && protectionInfoHidesFormula(info, userID, departmentIDs) {
		return info.OwnerID, true
	}
	return 0, false
}

func (s *SheetService) recomputeHiddenFormulasForSave(userID int64, existing, next *model.Sheet) (*recomputedFormulaResult, error) {
	protections, _, err := readSheetProtections(next.Config)
	if err != nil || !hasHiddenFormulaProtection(protections) {
		return nil, err
	}
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil || isAdmin {
		return nil, err
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return nil, err
	}
	deptSet := int64Set(departmentIDs)
	if !hidesFormulaFromUser(protections, userID, deptSet) {
		return nil, nil
	}
	columnKeys, err := parseColumnKeys(next.Columns)
	if err != nil {
		return nil, err
	}

	// Collect each distinct protection owner whose hidden formulas apply to
	// saving userID. Each owner's formulas are evaluated strictly under that
	// owner's visibility scope so a non-admin cannot use HideFormula to read
	// unauthorized sibling tabs or hidden cells on this sheet.
	ownerIDs := make([]int64, 0, 2)
	seenOwners := make(map[int64]struct{})
	for _, group := range []map[string]protectionOwner{protections.Cells, protections.Rows, protections.Columns} {
		for _, info := range group {
			if !protectionInfoHidesFormula(info, userID, deptSet) {
				continue
			}
			if _, ok := seenOwners[info.OwnerID]; !ok {
				seenOwners[info.OwnerID] = struct{}{}
				ownerIDs = append(ownerIDs, info.OwnerID)
			}
		}
	}
	if len(ownerIDs) == 0 {
		return nil, nil
	}

	combined := &recomputedFormulaResult{}
	var adminForeign foreignSheetLoader
	for _, ownerID := range ownerIDs {
		ownerIsAdmin, adminErr := s.permService.IsAdmin(ownerID)
		if adminErr != nil {
			return nil, adminErr
		}
		evalConfig := next.Config
		var loadForeign foreignSheetLoader
		if ownerIsAdmin {
			if adminForeign == nil {
				adminForeign = s.loadForeignSheetCellLoader(existing.WorkbookID, existing.ID)
			}
			loadForeign = adminForeign
		} else {
			maskedOwner, maskErr := s.maskSheetForUser(next, ownerID)
			if maskErr != nil {
				return nil, maskErr
			}
			evalConfig = maskedOwner.Config
			loadForeign = s.loadForeignSheetCellLoaderForUser(ownerID, existing.WorkbookID, existing.ID)
		}
		targetOwner := ownerID
		res, _, evalErr := evaluateSnapshotFormulaCells(evalConfig, next.Name, columnKeys, loadForeign, func(row int, colKey string) bool {
			effOwner, hidden := effectiveHiddenFormulaOwner(protections, row, colKey, userID, deptSet)
			return hidden && effOwner == targetOwner
		}, false)
		if evalErr != nil {
			return nil, evalErr
		}
		if res != nil {
			combined.values = append(combined.values, res.values...)
			combined.formulas = append(combined.formulas, res.formulas...)
		}
	}
	if len(combined.values) == 0 {
		return nil, nil
	}
	patched, mutated, err := patchComputedValuesOntoConfig(next.Config, columnKeys, combined.values)
	if err != nil {
		return nil, err
	}
	if !mutated {
		return nil, nil
	}
	combined.config = patched
	return combined, nil
}

// loadForeignSheetCellLoaderForUser loads sibling sheet cells strictly scoped
// to sheets visible to userID, with per-user cell/column/formula masking
// applied so cross-sheet formulas evaluated on behalf of a non-admin can never
// read hidden tabs or protected/unreadable cells.
func (s *SheetService) loadForeignSheetCellLoaderForUser(userID, workbookID, excludeSheetID int64) foreignSheetLoader {
	var workbookSheets map[string]map[string]map[string]json.RawMessage
	return func(name string) map[string]map[string]json.RawMessage {
		if workbookSheets == nil {
			workbookSheets = map[string]map[string]map[string]json.RawMessage{}
			siblings, err := s.sheetRepo.GetSheetsByWorkbook(workbookID)
			if err != nil {
				return nil
			}
			for i := range siblings {
				sibling := &siblings[i]
				if sibling.ID == excludeSheetID {
					continue
				}
				if err := applySheetLifecycleState(sibling); err != nil || sibling.IsHidden {
					continue
				}
				if s.permService != nil {
					matrix, mErr := s.permService.GetPermissionMatrix(sibling.ID, userID)
					if mErr != nil || matrix == nil || !matrix.Sheet.CanView {
						continue
					}
				}
				maskedSibling, maskErr := s.maskSheetForUser(sibling, userID)
				if maskErr != nil || maskedSibling == nil {
					continue
				}
				if cells, err := decodeRawCellData(maskedSibling.Config); err == nil && cells != nil {
					workbookSheets[sibling.Name] = cells
				}
			}
		}
		return workbookSheets[name]
	}
}

// patchComputedValuesOntoConfig writes ONLY recomputed cached values (`v`/`t`)
// back onto the real stored snapshot config so hidden cells and hidden formulas
// on the sheet are never clobbered by masked placeholders.
func patchComputedValuesOntoConfig(config json.RawMessage, columnKeys []string, values []model.CellUpdate) (json.RawMessage, bool, error) {
	if len(values) == 0 || len(config) == 0 {
		return config, false, nil
	}
	colIndex := make(map[string]int, len(columnKeys))
	for i, key := range columnKeys {
		colIndex[key] = i
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(config, &payload); err != nil {
		return nil, false, err
	}
	var sheetData map[string]json.RawMessage
	if err := json.Unmarshal(payload["univerSheetData"], &sheetData); err != nil {
		return nil, false, err
	}
	var cells map[string]map[string]json.RawMessage
	if err := json.Unmarshal(sheetData["cellData"], &cells); err != nil || cells == nil {
		return config, false, nil
	}
	changed := false
	for _, upd := range values {
		colIdx, ok := colIndex[upd.Col]
		if !ok || upd.Row < 0 {
			continue
		}
		rowKey := strconv.Itoa(upd.Row + 1)
		colKey := strconv.Itoa(colIdx)
		rowCells := cells[rowKey]
		if rowCells == nil {
			continue
		}
		var current map[string]json.RawMessage
		if err := json.Unmarshal(rowCells[colKey], &current); err != nil || current == nil {
			continue
		}
		if bytes.Equal(bytes.TrimSpace(current["v"]), bytes.TrimSpace(upd.Value)) {
			continue
		}
		current["v"] = upd.Value
		var parsed any
		if json.Unmarshal(upd.Value, &parsed) == nil {
			switch parsed.(type) {
			case float64:
				current["t"] = json.RawMessage("2")
			case bool:
				current["t"] = json.RawMessage("4")
			default:
				current["t"] = json.RawMessage("1")
			}
		}
		if encoded, err := json.Marshal(current); err == nil {
			rowCells[colKey] = encoded
			changed = true
		}
	}
	if !changed {
		return config, false, nil
	}
	encodedCells, err := json.Marshal(cells)
	if err != nil {
		return nil, false, err
	}
	sheetData["cellData"] = encodedCells
	encodedSheet, err := json.Marshal(sheetData)
	if err != nil {
		return nil, false, err
	}
	payload["univerSheetData"] = encodedSheet
	out, err := json.Marshal(payload)
	if err != nil {
		return nil, false, err
	}
	return out, true, nil
}

func (s *SheetService) RecalculateSheetFormulas(userID, sheetID int64, targetFilter func(dataRow int, colKey string) bool) (*FormulaRecalcReport, error) {
	isAdmin := userID <= 0 || s.permService == nil
	if userID > 0 && s.permService != nil {
		var err error
		isAdmin, err = s.permService.IsAdmin(userID)
		if err != nil {
			return nil, err
		}
		if !isAdmin {
			matrix, err := s.permService.GetPermissionMatrix(sheetID, userID)
			if err != nil {
				return nil, err
			}
			if matrix == nil || !matrix.Sheet.CanEdit {
				return nil, fmt.Errorf("%w: no edit permission for sheet %d", ErrSheetPermissionDenied, sheetID)
			}
		}
	}
	unlock := s.lockSheetWrite(sheetID)
	defer unlock()
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	columnKeys, err := parseColumnKeys(sheet.Columns)
	if err != nil {
		return nil, err
	}
	if !isAdmin {
		// Evaluate strictly against the caller's visibility-masked snapshot and
		// masked visible sibling tabs so hidden cells, hidden formulas, and
		// hidden/unauthorized sheets can NEVER be exfiltrated via recalc.
		maskedSheet, err := s.maskSheetForUser(sheet, userID)
		if err != nil {
			return nil, err
		}
		loadForeign := s.loadForeignSheetCellLoaderForUser(userID, sheet.WorkbookID, sheet.ID)
		recomputed, report, err := RecalculateSnapshotFormulas(maskedSheet.Config, sheet.Name, columnKeys, loadForeign, targetFilter)
		if err != nil {
			return nil, err
		}
		if report == nil {
			report = &FormulaRecalcReport{}
		}
		report.SheetID = sheetID
		if recomputed != nil && len(recomputed.values) > 0 {
			// Only persist recomputed cached values for formula cells the caller
			// is authorized to write and that are not protected or hidden-formula,
			// so a restricted user evaluating on masked inputs can never overwrite
			// read-only/protected formula results in storage.
			accessCache, cacheErr := newSheetCellAccessCache(s.permService, userID, sheet.ID, sheet.Config, true)
			if cacheErr != nil {
				return nil, cacheErr
			}
			writableValues := make([]model.CellUpdate, 0, len(recomputed.values))
			for _, upd := range recomputed.values {
				wsRow := upd.Row + 1
				if !accessCache.allowsCell(upd.Col, wsRow, "write") {
					continue
				}
				if protected, _ := accessCache.checkProtection(upd.Col, wsRow, userID); protected {
					continue
				}
				if protectionHidesFormula(accessCache.protections, upd.Row, upd.Col, userID, false, accessCache.departmentIDs) {
					continue
				}
				writableValues = append(writableValues, upd)
			}
			if len(writableValues) > 0 {
				patched, mutated, patchErr := patchComputedValuesOntoConfig(sheet.Config, columnKeys, writableValues)
				if patchErr != nil {
					return nil, patchErr
				}
				if mutated {
					sheet.Config = patched
					if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
						return nil, err
					}
				}
			}
		}
		return report, nil
	}
	loadForeign := s.loadForeignSheetCellLoader(sheet.WorkbookID, sheet.ID)
	recomputed, report, err := RecalculateSnapshotFormulas(sheet.Config, sheet.Name, columnKeys, loadForeign, targetFilter)
	if err != nil {
		return nil, err
	}
	if report == nil {
		report = &FormulaRecalcReport{}
	}
	report.SheetID = sheetID
	if recomputed != nil && len(recomputed.config) > 0 {
		sheet.Config = recomputed.config
		if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
			return nil, err
		}
	}
	return report, nil
}

func (s *SheetService) GetSheet(id int64) (*model.Sheet, error) {
	sheet, err := s.sheetRepo.GetSheet(id)
	if err != nil {
		return nil, err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return nil, err
	}
	return sheet, nil
}

// EnsureSheetAccessibleForWS verifies that sheetID exists, belongs to an active
// non-deleted workbook, and is viewable by userID without loading or masking
// the multi-megabyte worksheet cell/style snapshot.
func (s *SheetService) EnsureSheetAccessibleForWS(sheetID, userID int64) error {
	if sheetID <= 0 {
		return fmt.Errorf("invalid sheet id")
	}
	scope := s.permService.NewAccessScope()
	sheet, err := s.sheetRepo.GetSearchSheet(sheetID)
	if err != nil {
		return err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return err
	}
	wb, err := scope.Workbook(sheet.WorkbookID)
	if err != nil {
		return err
	}
	if err := applyWorkbookLifecycleState(wb); err != nil {
		return err
	}
	matrix, err := scope.PermissionMatrix(sheetID, userID)
	if err != nil {
		return err
	}
	if matrix == nil || !matrix.Sheet.CanView {
		return ErrSheetPermissionDenied
	}
	return nil
}

func (s *SheetService) SyncAssignedSheetGroup(userID, sheetID int64) ([]int64, error) {
	return s.SyncAssignedSheetGroupForSheet(userID, sheetID, nil)
}

// SyncAssignedSheetGroupForSheet propagates changes from a master workbook's
// sheet to its assigned copies. When the workbook has no assigned copies (the
// vast majority of workbooks), a single indexed EXISTS probe returns
// immediately without reloading the multi-megabyte sheet config.
func (s *SheetService) SyncAssignedSheetGroupForSheet(userID, sheetID int64, preloadedSheet *model.Sheet) ([]int64, error) {
	var workbookID int64
	if preloadedSheet != nil && preloadedSheet.WorkbookID > 0 {
		workbookID = preloadedSheet.WorkbookID
	} else {
		var err error
		workbookID, err = s.sheetRepo.GetSheetWorkbookID(sheetID)
		if err != nil {
			return nil, err
		}
	}

	hasCopies, err := s.sheetRepo.HasAssignedWorkbookCopies(workbookID)
	if err != nil {
		return nil, err
	}
	if !hasCopies {
		return nil, nil
	}

	sourceWorkbook, err := s.sheetRepo.GetWorkbook(workbookID)
	if err != nil {
		return nil, err
	}

	sourceWorkbookID := assignmentSourceWorkbookID(sourceWorkbook)
	// Strictly prevent lateral or upstream data leaks: an employee editing
	// their own assigned workbook copy must NEVER push cell data to sibling
	// employees' assigned copies or back into the master template workbook.
	if sourceWorkbook.ID != sourceWorkbookID {
		return nil, nil
	}
	canManage, err := s.CanManageWorkbook(userID, sourceWorkbook)
	if err != nil || !canManage {
		return nil, nil
	}
	workbooks, err := s.sheetRepo.ListWorkbooksInAssignmentGroup(sourceWorkbookID)
	if err != nil {
		return nil, err
	}
	if len(workbooks) <= 1 {
		return nil, nil
	}

	sourceSheet := preloadedSheet
	if sourceSheet == nil {
		sourceSheet, err = s.sheetRepo.GetSheet(sheetID)
		if err != nil {
			return nil, err
		}
	}

	affectedSheetIDs := make([]int64, 0, len(workbooks)-1)
	for _, workbook := range workbooks {
		if workbook.ID == sourceSheet.WorkbookID {
			continue
		}

		sheets, err := s.sheetRepo.GetSheetSummariesByWorkbook(workbook.ID)
		if err != nil {
			return nil, err
		}

		targetSheet := findAssignedGroupSheet(sourceSheet, sheets)
		if targetSheet == nil {
			continue
		}

		if err := func(targetID int64) error {
			unlock := s.lockSheetWrite(targetID)
			defer unlock()
			freshTarget, err := s.sheetRepo.GetSheet(targetID)
			if err != nil {
				return err
			}
			freshTarget.Name = sourceSheet.Name
			freshTarget.SortOrder = sourceSheet.SortOrder
			freshTarget.Columns = sourceSheet.Columns
			freshTarget.Frozen = sourceSheet.Frozen
			config, err := mergeAssignedSheetConfig(sourceSheet.Config, freshTarget.Config)
			if err != nil {
				return err
			}
			freshTarget.Config = config
			history, err := s.beginHistory(userID, freshTarget.ID, "sync", "sheet.sync", "同步发放工作表结构", true)
			if err != nil {
				return err
			}
			if err := s.sheetRepo.UpdateSheet(freshTarget); err != nil {
				return err
			}
			return s.finishHistory(history)
		}(targetSheet.ID); err != nil {
			return nil, err
		}

		affectedSheetIDs = append(affectedSheetIDs, targetSheet.ID)
	}

	return affectedSheetIDs, nil
}

func assignmentSourceWorkbookID(workbook *model.Workbook) int64 {
	if workbook == nil {
		return 0
	}
	if len(workbook.Metadata) == 0 {
		return workbook.ID
	}

	var metadata map[string]interface{}
	if err := json.Unmarshal(workbook.Metadata, &metadata); err != nil {
		return workbook.ID
	}

	switch value := metadata["source_workbook_id"].(type) {
	case float64:
		if value > 0 {
			return int64(value)
		}
	case string:
		if parsed, err := strconv.ParseInt(value, 10, 64); err == nil && parsed > 0 {
			return parsed
		}
	}

	return workbook.ID
}

func mergeAssignedSheetConfig(sourceConfig, targetConfig json.RawMessage) (json.RawMessage, error) {
	sourcePayload := make(map[string]interface{})
	if len(sourceConfig) > 0 {
		if err := json.Unmarshal(sourceConfig, &sourcePayload); err != nil {
			return nil, fmt.Errorf("parse source assigned sheet config: %w", err)
		}
	}

	if len(targetConfig) == 0 {
		return json.Marshal(sourcePayload)
	}

	var targetPayload map[string]interface{}
	if err := json.Unmarshal(targetConfig, &targetPayload); err != nil {
		return nil, fmt.Errorf("parse target assigned sheet config: %w", err)
	}

	if sheetState, ok := targetPayload["sheetState"]; ok {
		sourcePayload["sheetState"] = sheetState
	} else {
		delete(sourcePayload, "sheetState")
	}

	return json.Marshal(sourcePayload)
}

func findAssignedGroupSheet(sourceSheet *model.Sheet, candidates []model.Sheet) *model.Sheet {
	for i := range candidates {
		if candidates[i].SortOrder == sourceSheet.SortOrder {
			return &candidates[i]
		}
	}

	for i := range candidates {
		if candidates[i].Name == sourceSheet.Name {
			return &candidates[i]
		}
	}

	return nil
}

func (s *SheetService) DeleteSheetForUser(userID, id int64) error {
	sheet, err := s.sheetRepo.GetSearchSheet(id)
	if err != nil {
		return err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return err
	}
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return err
	}
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return err
	}
	if !isAdmin {
		if err := ensureProtectionOwnership(sheet.Config, userID, "删除工作表"); err != nil {
			return err
		}
	}
	workbook, _ := s.sheetRepo.GetWorkbook(sheet.WorkbookID)
	if err := s.sheetRepo.DeleteSheet(id); err != nil {
		return err
	}
	metadata := map[string]any{"sheet_name": sheet.Name, "workbook_id": sheet.WorkbookID}
	if workbook != nil {
		metadata["workbook_name"] = workbook.Name
	}
	return s.RecordOperation(model.OperationEvent{
		UserID: userID, ResourceType: "sheet", ResourceID: id,
		Action: "sheet.delete", Source: "web", Summary: "删除工作表", Metadata: metadata,
	})
}

func (s *SheetService) AssignWorkbookToUsers(workbookID, adminUserID int64, userIDs []int64) error {
	template, err := s.sheetRepo.GetWorkbook(workbookID)
	if err != nil {
		return err
	}

	sheets, err := s.sheetRepo.GetSheetsByWorkbook(workbookID)
	if err != nil {
		return err
	}

	for _, userID := range userIDs {
		clone := &model.Workbook{
			Name:        template.Name,
			Description: template.Description,
			OwnerID:     userID,
			Metadata: json.RawMessage(fmt.Sprintf(`{"source_workbook_id":%d,"assigned_by":%d,"assigned_at":%q}`,
				workbookID,
				adminUserID,
				time.Now().Format(time.RFC3339),
			)),
			IsTemplate: false,
			Status:     1,
		}
		if err := s.sheetRepo.CreateWorkbook(clone); err != nil {
			return fmt.Errorf("create assigned workbook for user %d: %w", userID, err)
		}

		for _, sheet := range sheets {
			clonedSheet := &model.Sheet{
				WorkbookID: clone.ID,
				Name:       sheet.Name,
				SortOrder:  sheet.SortOrder,
				Columns:    sheet.Columns,
				Frozen:     sheet.Frozen,
				Config:     sheet.Config,
			}
			if err := s.sheetRepo.CreateSheet(clonedSheet); err != nil {
				return fmt.Errorf("create assigned sheet %s for user %d: %w", sheet.Name, userID, err)
			}

			if err := s.sheetRepo.CopyRows(sheet.ID, clonedSheet.ID, adminUserID); err != nil {
				return fmt.Errorf("copy rows for user %d: %w", userID, err)
			}
			if _, err := s.CaptureCurrentVersion(adminUserID, clonedSheet.ID, "sync", "发放任务工作表初始版本", false); err != nil {
				return err
			}
		}
		if err := s.RecordOperation(model.OperationEvent{
			UserID: adminUserID, ResourceType: "workbook", ResourceID: clone.ID,
			Action: "workbook.assign", Source: "sync", Summary: "向员工发放工作簿",
			Metadata: map[string]any{
				"workbook_id": clone.ID, "workbook_name": clone.Name, "recipient_user_id": userID,
				"source_workbook_id": workbookID, "source_workbook_name": template.Name,
			},
		}); err != nil {
			return err
		}
	}

	return nil
}

// Data operations

func (s *SheetService) GetSheetData(sheetID int64) ([]model.Row, error) {
	return s.sheetRepo.GetRows(sheetID)
}

func (s *SheetService) ValidateCellChangesForUser(userID, sheetID int64, changes []model.CellUpdate) error {
	if len(changes) == 0 {
		return nil
	}
	sheet, err := s.sheetRepo.GetSearchSheet(sheetID)
	if err != nil {
		return err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return err
	}
	return s.ValidateCellChangesForSheet(userID, sheet, changes)
}

// ValidateCellChangesForSheet is ValidateCellChangesForUser for a caller that
// already loaded the sheet (with its lifecycle state applied).
func (s *SheetService) ValidateCellChangesForSheet(userID int64, sheet *model.Sheet, changes []model.CellUpdate) error {
	if len(changes) == 0 {
		return nil
	}
	sheetID := sheet.ID
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return err
	}
	accessCache, err := newSheetCellAccessCache(s.permService, userID, sheetID, sheet.Config, true)
	if err != nil {
		return err
	}
	for _, change := range changes {
		if change.Row < 0 || strings.TrimSpace(change.Col) == "" {
			return fmt.Errorf("invalid cell target")
		}
		worksheetRow := change.Row + 1
		if !accessCache.allowsCell(change.Col, worksheetRow, "write") {
			return fmt.Errorf("%w: no write permission for %s%d", ErrSheetPermissionDenied, change.Col, change.Row+2)
		}
		if protected, reason := accessCache.checkProtection(change.Col, worksheetRow, userID); protected {
			return fmt.Errorf("%w: %s", ErrProtectionDenied, reason)
		}
	}
	return nil
}

func (s *SheetService) UpdateCells(userID int64, changes []model.CellUpdate) error {
	_, err := s.UpdateCellsWithSourceDetailed(userID, changes, "web")
	return err
}

func (s *SheetService) UpdateCellsWithSource(userID int64, changes []model.CellUpdate, source string) error {
	_, err := s.UpdateCellsWithSourceDetailed(userID, changes, source)
	return err
}

// CellUpdateOptions tunes a single cell-write batch.
type CellUpdateOptions struct {
	// AllowFormulaLiteral disables the type=formula guard. Agents set this via
	// the disable_formula tool argument after the user explicitly confirms that
	// a literal should overwrite a formula column.
	AllowFormulaLiteral bool
}

func (s *SheetService) UpdateCellsWithSourceDetailed(userID int64, changes []model.CellUpdate, source string) (*model.CellUpdateResult, error) {
	return s.UpdateCellsWithSourceOptions(userID, changes, source, CellUpdateOptions{})
}

// UpdateCellsWithSourceOptions is UpdateCellsWithSourceDetailed with explicit
// write-guard tuning.
func (s *SheetService) UpdateCellsWithSourceOptions(userID int64, changes []model.CellUpdate, source string, options CellUpdateOptions) (*model.CellUpdateResult, error) {
	if len(changes) == 0 {
		return &model.CellUpdateResult{}, nil
	}

	changes, err := collapseCellChanges(changes)
	if err != nil {
		return nil, err
	}

	accessCaches := make(map[int64]*sheetCellAccessCache)
	histories := make(map[int64]*sheetMutationHistory)
	loadedSheets := make(map[int64]*model.Sheet)
	columnsBySheet := make(map[int64][]sheetColumnPayload)
	ensureSheetColumns := func(sheetID int64) ([]sheetColumnPayload, error) {
		if columns, ok := columnsBySheet[sheetID]; ok {
			return columns, nil
		}
		loadedSheet, err := s.sheetRepo.GetSheet(sheetID)
		if err != nil {
			return nil, fmt.Errorf("failed to get sheet: %w", err)
		}
		parsedColumns, err := parseSheetColumns(loadedSheet.Columns)
		if err != nil {
			return nil, err
		}
		loadedSheets[sheetID] = loadedSheet
		columnsBySheet[sheetID] = parsedColumns
		return parsedColumns, nil
	}

	for _, change := range changes {
		if _, err := ensureSheetColumns(change.SheetID); err != nil {
			return nil, err
		}
		accessCache, ok := accessCaches[change.SheetID]
		if !ok {
			loadedSheet := loadedSheets[change.SheetID]
			if err := applySheetLifecycleState(loadedSheet); err != nil {
				return nil, err
			}
			if err := s.ensureSheetModificationAllowed(loadedSheet, userID); err != nil {
				return nil, err
			}
			accessCache, err = newSheetCellAccessCache(s.permService, userID, change.SheetID, loadedSheet.Config, true)
			if err != nil {
				return nil, err
			}
			accessCaches[change.SheetID] = accessCache
		}
		worksheetRow := change.Row + 1
		if !accessCache.allowsCell(change.Col, worksheetRow, "write") {
			return nil, fmt.Errorf("%w: no write permission for %s%d", ErrSheetPermissionDenied, change.Col, change.Row+2)
		}
		if protected, reason := accessCache.checkProtection(change.Col, worksheetRow, userID); protected {
			return nil, fmt.Errorf("%w: %s", ErrProtectionDenied, reason)
		}
	}

	// A formula column holds derived data. Writing a literal into it silently
	// mixes types and is the first step of the "formula column overwritten and
	// values appear lost" incident. Reject it unless the caller explicitly opts
	// out (agent disable_formula=true).
	for _, change := range changes {
		var sheetCfg json.RawMessage
		if loaded := loadedSheets[change.SheetID]; loaded != nil {
			sheetCfg = loaded.Config
		}
		if err := validateFormulaColumnWriteWithSnapshot(columnsBySheet[change.SheetID], sheetCfg, change.SheetID, change.Row, change.Col, change.Value, options.AllowFormulaLiteral); err != nil {
			return nil, err
		}
	}

	result := &model.CellUpdateResult{AppliedChanges: changes}
	if s.cellApprovalInterceptor != nil {
		result, err = s.cellApprovalInterceptor(userID, changes, source)
		if err != nil {
			return nil, err
		}
		if result == nil {
			result = &model.CellUpdateResult{AppliedChanges: changes}
		}
	}
	changes = result.AppliedChanges
	for _, change := range changes {
		if _, exists := histories[change.SheetID]; exists {
			continue
		}
		history, err := s.beginHistory(userID, change.SheetID, source, "cell.update", fmt.Sprintf("更新 %d 个单元格", len(changes)), true)
		if err != nil {
			return nil, err
		}
		histories[change.SheetID] = history
	}

	if len(changes) > 0 {
		if err := s.sheetRepo.BatchUpdateCellsGuarded(changes, userID, buildSheetWriteInvariant(changes, columnsBySheet)); err != nil {
			return nil, err
		}
		if err := s.syncCellChangesToSnapshots(changes); err != nil {
			return nil, err
		}
	}
	for _, history := range histories {
		if err := s.finishHistory(history); err != nil {
			return nil, err
		}
	}
	s.NotifyCellChanges(userID, changes, source)
	return result, nil
}

// buildSheetWriteInvariant derives the post-write safety envelope for a batch:
// every declared column of every affected sheet, plus the (sheet, column) pairs
// the batch is allowed to modify. Untouched columns must keep their non-empty
// cell count and the physical row count must not drop.
func buildSheetWriteInvariant(changes []model.CellUpdate, columnsBySheet map[int64][]sheetColumnPayload) repo.SheetWriteInvariant {
	invariant := repo.SheetWriteInvariant{
		ColumnsBySheet: make(map[int64][]string, len(columnsBySheet)),
		TargetColumns:  make(map[int64]map[string]struct{}),
	}
	for sheetID, columns := range columnsBySheet {
		keys := make([]string, 0, len(columns))
		for _, column := range columns {
			keys = append(keys, column.Key)
		}
		invariant.ColumnsBySheet[sheetID] = keys
	}
	for _, change := range changes {
		targets, ok := invariant.TargetColumns[change.SheetID]
		if !ok {
			targets = make(map[string]struct{})
			invariant.TargetColumns[change.SheetID] = targets
		}
		targets[change.Col] = struct{}{}
	}
	return invariant
}

func (s *SheetService) syncCellChangesToSnapshots(changes []model.CellUpdate) error {
	bySheet := make(map[int64][]model.CellUpdate)
	sheetIDs := make([]int64, 0, len(changes))
	for _, change := range changes {
		if _, exists := bySheet[change.SheetID]; !exists {
			sheetIDs = append(sheetIDs, change.SheetID)
		}
		bySheet[change.SheetID] = append(bySheet[change.SheetID], change)
	}
	sort.Slice(sheetIDs, func(i, j int) bool { return sheetIDs[i] < sheetIDs[j] })
	for _, sheetID := range sheetIDs {
		sheetChanges := bySheet[sheetID]
		if err := func() error {
			unlock := s.lockSheetWrite(sheetID)
			defer unlock()
			sheet, err := s.sheetRepo.GetSheet(sheetID)
			if err != nil {
				return err
			}
			encoded, changed, err := patchSnapshotCells(sheet.Config, sheet.Columns, sheetChanges)
			if err != nil {
				return err
			}
			if !changed {
				return nil
			}
			sheet.Config = encoded
			return s.sheetRepo.UpdateSheet(sheet)
		}(); err != nil {
			return err
		}
	}
	return nil
}

// patchSnapshotCells writes cell values into the Univer snapshot of a sheet
// config. Only the touched rows and cells are decoded; everything else is
// carried as raw JSON, which keeps single-cell writes cheap on large sheets.
// changed is false when the config has no snapshot.
func patchSnapshotCells(config, columns json.RawMessage, changes []model.CellUpdate) (json.RawMessage, bool, error) {
	if len(config) == 0 {
		return config, false, nil
	}
	payload, fastOK := splitJSONObjectRaw(config)
	if !fastOK {
		if err := json.Unmarshal(config, &payload); err != nil {
			return config, false, nil
		}
	}
	sheetRaw, ok := payload["univerSheetData"]
	if !ok || len(sheetRaw) == 0 || bytes.Equal(bytes.TrimSpace(sheetRaw), []byte("null")) {
		return config, false, nil
	}
	sheetData, sheetOK := splitJSONObjectRaw(sheetRaw)
	if !sheetOK {
		if err := json.Unmarshal(sheetRaw, &sheetData); err != nil || sheetData == nil {
			return config, false, nil
		}
	}
	cellData := map[string]json.RawMessage{}
	if raw := sheetData["cellData"]; len(raw) > 0 {
		if parsed, cOK := splitJSONObjectRaw(raw); cOK {
			cellData = parsed
		} else {
			_ = json.Unmarshal(raw, &cellData)
			if cellData == nil {
				cellData = map[string]json.RawMessage{}
			}
		}
	}
	columnKeys, err := parseColumnKeys(columns)
	if err != nil {
		return nil, false, err
	}
	columnIndexes := make(map[string]int, len(columnKeys))
	for index, key := range columnKeys {
		columnIndexes[key] = index
	}

	rows := map[string]map[string]json.RawMessage{}
	for _, change := range changes {
		columnIndex, exists := columnIndexes[change.Col]
		if !exists || change.Row < 0 {
			continue
		}
		rowKey := strconv.Itoa(change.Row + 1)
		columnKey := strconv.Itoa(columnIndex)
		row, loaded := rows[rowKey]
		if !loaded {
			row = map[string]json.RawMessage{}
			if raw := cellData[rowKey]; len(raw) > 0 {
				if parsed, rOK := splitJSONObjectRaw(raw); rOK {
					row = parsed
				} else if json.Unmarshal(raw, &row) != nil || row == nil {
					row = map[string]json.RawMessage{}
				}
			}
			rows[rowKey] = row
		}
		cell := map[string]json.RawMessage{}
		if raw := row[columnKey]; len(raw) > 0 {
			if parsed, cOK := splitJSONObjectRaw(raw); cOK {
				cell = parsed
			} else if json.Unmarshal(raw, &cell) != nil || cell == nil {
				cell = map[string]json.RawMessage{}
			}
		}
		value := change.Value
		if len(value) == 0 {
			value = json.RawMessage("null")
		}
		var text string
		if json.Unmarshal(value, &text) == nil && strings.HasPrefix(strings.TrimSpace(text), "=") {
			cell["f"] = value
			delete(cell, "v")
			delete(cell, "t")
			delete(cell, "si")
			delete(cell, "p")
		} else {
			cell["v"] = value
			delete(cell, "f")
			delete(cell, "si")
			// Drop stale rich-text/hyperlink document `p` so Univer immediately
			// renders the newly written value instead of hiding it behind old `p`.
			delete(cell, "p")
			if cellType := univerCellValueType(value); cellType != "" {
				cell["t"] = json.RawMessage(cellType)
			} else {
				delete(cell, "t")
			}
		}
		encodedCell, err := marshalRawObjectMap(cell)
		if err != nil {
			return nil, false, err
		}
		row[columnKey] = encodedCell
	}
	for rowKey, row := range rows {
		encodedRow, err := marshalRawObjectMap(row)
		if err != nil {
			return nil, false, err
		}
		cellData[rowKey] = encodedRow
	}
	encodedCells, err := marshalRawObjectMap(cellData)
	if err != nil {
		return nil, false, err
	}
	sheetData["cellData"] = encodedCells
	encodedSheet, err := marshalRawObjectMap(sheetData)
	if err != nil {
		return nil, false, err
	}
	payload["univerSheetData"] = encodedSheet
	encoded, err := marshalRawObjectMap(payload)
	if err != nil {
		return nil, false, err
	}
	return encoded, true, nil
}

func (s *SheetService) PrepareSheetCellChanges(userID int64, existing, next *model.Sheet, changes []model.CellUpdate, source string) (*model.CellUpdateResult, error) {
	if existing == nil || next == nil {
		return &model.CellUpdateResult{AppliedChanges: changes}, nil
	}
	effectiveChanges := changes
	if s.cellApprovalInterceptor != nil {
		derived := deriveDiffCellUpdates(existing.ID, existing.Config, next.Config, existing.Columns, next.Columns)
		effectiveChanges = mergeReportedAndDerivedChanges(changes, derived)
	}
	result := &model.CellUpdateResult{AppliedChanges: effectiveChanges}
	if len(effectiveChanges) > 0 {
		collapsed, err := collapseCellChanges(effectiveChanges)
		if err != nil {
			return nil, err
		}
		result = &model.CellUpdateResult{AppliedChanges: collapsed}
		if s.cellApprovalInterceptor != nil {
			result, err = s.cellApprovalInterceptor(userID, collapsed, source)
			if err != nil {
				return nil, err
			}
			if result == nil {
				result = &model.CellUpdateResult{AppliedChanges: collapsed}
			}
		}
		if len(result.RevertedChanges) > 0 {
			next.Config, err = restoreWorksheetCellValues(existing.Config, next.Config, next.Columns, result.RevertedChanges)
			if err != nil {
				return nil, err
			}
		}
	}
	// The client sends a full worksheet snapshot, but only cells listed in the
	// change set were actually edited locally. Preserve the server's value for
	// every other cell so that a stale snapshot cannot overwrite concurrent
	// edits made by other collaborators (last-write-wins on the whole sheet).
	// This also covers style-only saves that carry no cell changes at all.
	mergedConfig, err := mergeConcurrentCellValues(existing.Config, next.Config, next.Columns, result.AppliedChanges)
	if err != nil {
		return nil, err
	}
	next.Config = mergedConfig
	return result, nil
}

// mergeConcurrentCellValues keeps the value of every cell that was not part of
// the local change set, while still applying presentation changes (styles and
// other non-value fields) from the incoming snapshot. Cells that were edited
// locally keep the incoming value.
//
// Only raw JSON is inspected, so untouched cells are forwarded verbatim instead
// of being decoded and re-encoded, and the config is re-marshalled only when a
// cell actually had to be restored.
func mergeConcurrentCellValues(existingConfig, nextConfig, columns json.RawMessage, changes []model.CellUpdate) (json.RawMessage, error) {
	if len(existingConfig) == 0 || len(nextConfig) == 0 {
		return nextConfig, nil
	}
	existingCells, err := decodeRawCellData(existingConfig)
	if err != nil {
		return nil, fmt.Errorf("parse existing sheet config: %w", err)
	}
	if existingCells == nil {
		return nextConfig, nil
	}
	nextPayload, pOK := splitJSONObjectRaw(nextConfig)
	if !pOK {
		if err := json.Unmarshal(nextConfig, &nextPayload); err != nil {
			return nil, fmt.Errorf("parse next sheet config: %w", err)
		}
	}
	nextSheetRaw, hasSheet := nextPayload["univerSheetData"]
	if !hasSheet || len(nextSheetRaw) == 0 {
		return nextConfig, nil
	}
	nextSheet, sOK := splitJSONObjectRaw(nextSheetRaw)
	if !sOK {
		if err := json.Unmarshal(nextSheetRaw, &nextSheet); err != nil {
			return nextConfig, nil
		}
	}
	nextRawRows := map[string]json.RawMessage{}
	nextCells := map[string]map[string]json.RawMessage{}
	if rawCells, ok := nextSheet["cellData"]; ok && len(rawCells) > 0 {
		if parsedRows, rOK := splitJSONObjectRaw(rawCells); rOK {
			nextRawRows = parsedRows
			nextCells = make(map[string]map[string]json.RawMessage, len(parsedRows))
			for rk, rv := range parsedRows {
				if rm, mOK := splitJSONObjectRaw(rv); mOK {
					nextCells[rk] = rm
				} else {
					var fallback map[string]json.RawMessage
					if json.Unmarshal(rv, &fallback) == nil {
						nextCells[rk] = fallback
					}
				}
			}
		} else if err := json.Unmarshal(rawCells, &nextCells); err != nil {
			return nextConfig, nil
		}
	}

	columnKeys, err := parseColumnKeys(columns)
	if err != nil {
		return nil, err
	}
	columnIndexes := make(map[string]int, len(columnKeys))
	for index, key := range columnKeys {
		columnIndexes[key] = index
	}
	localChanges := make(map[string]map[string]struct{})
	for _, change := range changes {
		columnIndex, exists := columnIndexes[change.Col]
		if !exists || change.Row < 0 {
			continue
		}
		rKey := strconv.Itoa(change.Row + 1)
		cKey := strconv.Itoa(columnIndex)
		rowSet := localChanges[rKey]
		if rowSet == nil {
			rowSet = make(map[string]struct{}, 4)
			localChanges[rKey] = rowSet
		}
		rowSet[cKey] = struct{}{}
	}

	mutatedRows := make(map[string]bool)
	for rowKey, existingRow := range existingCells {
		nextRow := nextCells[rowKey]
		localRow := localChanges[rowKey]
		for columnKey, existingCellRaw := range existingRow {
			if localRow != nil {
				if _, changed := localRow[columnKey]; changed {
					continue
				}
			}
			nextCellRaw, hasNextCell := nextRow[columnKey]
			// Nearly every cell comes back unchanged; settle those without
			// decoding either side.
			if hasNextCell && sameJSONText(existingCellRaw, nextCellRaw) {
				continue
			}
			existingFields, ok := decodeCellValueFields(existingCellRaw)
			if !ok {
				continue
			}
			if !hasNextCell {
				// The client dropped the cell even though it never edited it.
				// Restore the server value so concurrent edits are not erased.
				if nextRow == nil {
					nextRow = map[string]json.RawMessage{}
					nextCells[rowKey] = nextRow
				}
				nextRow[columnKey] = existingCellRaw
				mutatedRows[rowKey] = true
				continue
			}
			nextFields, ok := decodeCellValueFields(nextCellRaw)
			if !ok {
				continue
			}
			if bytes.Equal(nextFields.V, existingFields.V) && bytes.Equal(nextFields.F, existingFields.F) {
				continue
			}
			// Keep the local presentation (e.g. style) but restore the server value.
			mergedCell, err := mergeCellValueFieldsJSON(nextCellRaw, existingFields)
			if err != nil {
				return nil, err
			}
			if nextRow == nil {
				nextRow = map[string]json.RawMessage{}
				nextCells[rowKey] = nextRow
			}
			nextRow[columnKey] = mergedCell
			mutatedRows[rowKey] = true
		}
	}
	if len(mutatedRows) == 0 {
		return nextConfig, nil
	}

	if len(nextRawRows) == 0 && len(nextCells) > 0 {
		nextRawRows = make(map[string]json.RawMessage, len(nextCells))
		for rk, rm := range nextCells {
			encodedRow, err := marshalRawObjectMap(rm)
			if err != nil {
				return nil, fmt.Errorf("marshal merged cell row: %w", err)
			}
			nextRawRows[rk] = encodedRow
		}
	} else {
		for rk := range mutatedRows {
			encodedRow, err := marshalRawObjectMap(nextCells[rk])
			if err != nil {
				return nil, fmt.Errorf("marshal merged cell row: %w", err)
			}
			nextRawRows[rk] = encodedRow
		}
	}
	encodedCells, err := marshalRawObjectMap(nextRawRows)
	if err != nil {
		return nil, fmt.Errorf("marshal merged cell data: %w", err)
	}
	nextSheet["cellData"] = encodedCells
	encodedSheet, err := marshalRawObjectMap(nextSheet)
	if err != nil {
		return nil, fmt.Errorf("marshal merged worksheet: %w", err)
	}
	nextPayload["univerSheetData"] = encodedSheet
	encodedConfig, err := marshalRawObjectMap(nextPayload)
	if err != nil {
		return nil, fmt.Errorf("marshal merged sheet config: %w", err)
	}
	return encodedConfig, nil
}

// rawCellValueFields captures only the value bearing fields of a cell.
type rawCellValueFields struct {
	V json.RawMessage `json:"v"`
	F json.RawMessage `json:"f"`
}

// decodeRawCellData extracts the worksheet cell map while keeping every cell as
// raw JSON. Uses single-pass zero-copy raw object splitting to avoid repeated
// encoding/json scans on multi-megabyte snapshots.
func decodeRawCellData(config json.RawMessage) (map[string]map[string]json.RawMessage, error) {
	if cells, ok := decodeRawCellDataFast(config); ok {
		return cells, nil
	}
	var payload map[string]json.RawMessage
	if err := json.Unmarshal(config, &payload); err != nil {
		return nil, err
	}
	sheetRaw, ok := payload["univerSheetData"]
	if !ok || len(sheetRaw) == 0 {
		return nil, nil
	}
	var sheet map[string]json.RawMessage
	if err := json.Unmarshal(sheetRaw, &sheet); err != nil {
		return nil, nil
	}
	cellRaw, ok := sheet["cellData"]
	if !ok || len(cellRaw) == 0 {
		return nil, nil
	}
	var cells map[string]map[string]json.RawMessage
	if err := json.Unmarshal(cellRaw, &cells); err != nil {
		return nil, nil
	}
	return cells, nil
}

func decodeCellValueFields(raw json.RawMessage) (rawCellValueFields, bool) {
	var fields rawCellValueFields
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 || trimmed[0] != '{' {
		return fields, false
	}
	if err := json.Unmarshal(trimmed, &fields); err != nil {
		return fields, false
	}
	return fields, true
}

// mergeCellValueFieldsJSON overwrites the value fields of a locally held cell
// with the server's values while preserving every other field (style, rich text
// and so on).
func mergeCellValueFieldsJSON(localRaw json.RawMessage, serverFields rawCellValueFields) (json.RawMessage, error) {
	var local map[string]json.RawMessage
	if err := json.Unmarshal(localRaw, &local); err != nil {
		return nil, fmt.Errorf("parse cell data: %w", err)
	}
	for key, value := range map[string]json.RawMessage{"v": serverFields.V, "f": serverFields.F} {
		if len(value) == 0 {
			delete(local, key)
			continue
		}
		local[key] = value
	}
	encoded, err := json.Marshal(local)
	if err != nil {
		return nil, fmt.Errorf("marshal cell data: %w", err)
	}
	return encoded, nil
}

func restoreWorksheetCellValues(existingConfig, nextConfig, columns json.RawMessage, changes []model.CellUpdate) (json.RawMessage, error) {
	if len(changes) == 0 {
		return nextConfig, nil
	}
	var existingPayload, nextPayload map[string]interface{}
	if len(existingConfig) > 0 {
		if err := json.Unmarshal(existingConfig, &existingPayload); err != nil {
			return nil, fmt.Errorf("parse existing sheet config: %w", err)
		}
	}
	if len(nextConfig) > 0 {
		if err := json.Unmarshal(nextConfig, &nextPayload); err != nil {
			return nil, fmt.Errorf("parse next sheet config: %w", err)
		}
	}
	if existingPayload == nil {
		existingPayload = make(map[string]interface{})
	}
	if nextPayload == nil {
		nextPayload = make(map[string]interface{})
	}
	columnKeys, err := parseColumnKeys(columns)
	if err != nil {
		return nil, err
	}
	columnIndexes := make(map[string]int, len(columnKeys))
	for index, key := range columnKeys {
		columnIndexes[key] = index
	}
	ensureCellData := func(payload map[string]interface{}) map[string]interface{} {
		sheetData, _ := payload["univerSheetData"].(map[string]interface{})
		if sheetData == nil {
			sheetData = make(map[string]interface{})
			payload["univerSheetData"] = sheetData
		}
		cellData, _ := sheetData["cellData"].(map[string]interface{})
		if cellData == nil {
			cellData = make(map[string]interface{})
			sheetData["cellData"] = cellData
		}
		return cellData
	}
	existingCells := ensureCellData(existingPayload)
	nextCells := ensureCellData(nextPayload)
	for _, change := range changes {
		columnIndex, exists := columnIndexes[change.Col]
		if !exists || change.Row < 0 {
			continue
		}
		rowKey := strconv.Itoa(change.Row + 1)
		columnKey := strconv.Itoa(columnIndex)
		existingRow, _ := existingCells[rowKey].(map[string]interface{})
		nextRow, _ := nextCells[rowKey].(map[string]interface{})
		if nextRow == nil {
			nextRow = make(map[string]interface{})
			nextCells[rowKey] = nextRow
		}
		if existingCell, ok := existingRow[columnKey]; ok {
			nextRow[columnKey] = existingCell
		} else {
			delete(nextRow, columnKey)
		}
	}
	encoded, err := json.Marshal(nextPayload)
	if err != nil {
		return nil, fmt.Errorf("marshal restored sheet config: %w", err)
	}
	return encoded, nil
}

type cellUpdateKey struct {
	SheetID int64
	Row     int
	Col     string
}

func collapseCellChanges(changes []model.CellUpdate) ([]model.CellUpdate, error) {
	collapsed := make([]model.CellUpdate, 0, len(changes))
	indexes := make(map[cellUpdateKey]int, len(changes))
	for _, change := range changes {
		change.Col = strings.TrimSpace(change.Col)
		if change.SheetID <= 0 || change.Row < 0 || change.Col == "" {
			return nil, fmt.Errorf("invalid cell target")
		}
		if len(change.Value) == 0 {
			change.Value = json.RawMessage("null")
		}
		if !json.Valid(change.Value) {
			return nil, fmt.Errorf("invalid JSON value for %s%d", change.Col, change.Row+1)
		}

		key := cellUpdateKey{SheetID: change.SheetID, Row: change.Row, Col: change.Col}
		if index, exists := indexes[key]; exists {
			collapsed[index] = change
			continue
		}
		indexes[key] = len(collapsed)
		collapsed = append(collapsed, change)
	}

	sort.Slice(collapsed, func(i, j int) bool {
		if collapsed[i].SheetID != collapsed[j].SheetID {
			return collapsed[i].SheetID < collapsed[j].SheetID
		}
		if collapsed[i].Row != collapsed[j].Row {
			return collapsed[i].Row < collapsed[j].Row
		}
		return collapsed[i].Col < collapsed[j].Col
	})
	return collapsed, nil
}

func (s *SheetService) InsertRow(userID, sheetID int64, rowIndex int) error {
	return s.InsertRowWithSource(userID, sheetID, rowIndex, "web")
}

func (s *SheetService) InsertRowWithSource(userID, sheetID int64, rowIndex int, source string) error {
	unlock := s.lockSheetWrite(sheetID)
	defer unlock()
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return err
	}
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return err
	}
	if err := s.ensureRowInsertionAllowed(userID, sheet, rowIndex); err != nil {
		return err
	}

	nextConfig, err := shiftProtectionRowsInConfig(sheet.Config, rowIndex, true)
	if err != nil {
		return err
	}
	// The editor renders the Univer snapshot, so the new row has to be opened
	// there too (data row rowIndex+1 is worksheet row rowIndex+2) and formulas
	// below it have to follow their rows.
	nextConfig, err = shiftSnapshotRowsInConfig(nextConfig, sheet.Name, rowIndex+2, true)
	if err != nil {
		return err
	}
	if nextConfig, err = bumpSheetStructureRevision(nextConfig); err != nil {
		return err
	}

	history, err := s.beginHistory(userID, sheetID, source, "row.insert", fmt.Sprintf("插入第 %d 行", rowIndex+2), false)
	if err != nil {
		return err
	}
	if err := s.sheetRepo.InsertRowWithConfig(sheetID, rowIndex, nextConfig); err != nil {
		return err
	}
	return s.finishHistory(history)
}

func (s *SheetService) DeleteRow(userID, sheetID int64, rowIndex int) error {
	return s.DeleteRowWithSource(userID, sheetID, rowIndex, "web")
}

func (s *SheetService) DeleteRowWithSource(userID, sheetID int64, rowIndex int, source string) error {
	unlock := s.lockSheetWrite(sheetID)
	defer unlock()
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return err
	}
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return err
	}
	if err := s.ensureRowDeletionAllowed(userID, sheet, rowIndex); err != nil {
		return err
	}

	nextConfig, err := shiftProtectionRowsInConfig(sheet.Config, rowIndex, false)
	if err != nil {
		return err
	}
	// Data row rowIndex is worksheet row rowIndex+1 of the Univer snapshot.
	nextConfig, err = shiftSnapshotRowsInConfig(nextConfig, sheet.Name, rowIndex+1, false)
	if err != nil {
		return err
	}
	if nextConfig, err = bumpSheetStructureRevision(nextConfig); err != nil {
		return err
	}

	history, err := s.beginHistory(userID, sheetID, source, "row.delete", fmt.Sprintf("删除第 %d 行", rowIndex+2), false)
	if err != nil {
		return err
	}
	if err := s.sheetRepo.DeleteRowWithConfig(sheetID, rowIndex, nextConfig); err != nil {
		return err
	}
	return s.finishHistory(history)
}

func (s *SheetService) GetProtectionSnapshot(sheetID, userID int64) (*model.ProtectionSnapshot, error) {
	sheet, err := s.sheetRepo.GetSearchSheet(sheetID)
	if err != nil {
		return nil, err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return nil, err
	}

	protections, _, err := readSheetProtections(sheet.Config)
	if err != nil {
		return nil, err
	}

	return s.buildProtectionSnapshot(protections, userID)
}

func (s *SheetService) UpdateProtection(sheetID, userID int64, username string, req *model.UpdateProtectionRequest) (*model.Sheet, *model.ProtectionSnapshot, error) {
	unlock := s.lockSheetWrite(sheetID)
	defer unlock()
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, nil, err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return nil, nil, err
	}
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return nil, nil, err
	}

	payload, protections, legacyLocks, err := parseSheetConfigProtection(sheet.Config)
	if err != nil {
		return nil, nil, err
	}

	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, nil, err
	}
	canManageWorkbook := isAdmin
	if !isAdmin {
		if wb, wbErr := s.sheetRepo.GetWorkbook(sheet.WorkbookID); wbErr == nil && wb != nil {
			canManageWorkbook, _ = s.CanManageWorkbook(userID, wb)
		}
		if err := s.ensureProtectionTargetWritable(userID, sheet, req); err != nil {
			return nil, nil, err
		}
	}
	if req.Action == "lock" {
		if err := s.permService.ValidateEditableUsers(protectionRequestUserIDs(*req)); err != nil {
			return nil, nil, fmt.Errorf("%w: %v", ErrProtectionDenied, err)
		}
		if err := s.permService.ValidateDepartments(protectionRequestDepartmentIDs(*req)); err != nil {
			return nil, nil, fmt.Errorf("%w: %v", ErrProtectionDenied, err)
		}
	}

	if err := applyProtectionRequest(&protections, payload, legacyLocks, req, userID, username, isAdmin, canManageWorkbook); err != nil {
		return nil, nil, err
	}
	finalizeProtectionPayload(payload, protections, legacyLocks)
	history, err := s.beginHistory(userID, sheetID, "web", "protection.update", protectionActionSummary(req.Action), false)
	if err != nil {
		return nil, nil, err
	}

	nextConfig, err := json.Marshal(payload)
	if err != nil {
		return nil, nil, fmt.Errorf("marshal protection config: %w", err)
	}

	sheet.Config = nextConfig
	if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
		return nil, nil, err
	}
	if err := s.finishHistory(history); err != nil {
		return nil, nil, err
	}

	snapshot, err := s.buildProtectionSnapshot(protections, userID)
	if err != nil {
		return nil, nil, err
	}

	updatedSheet := *sheet
	if err := applySheetLifecycleState(&updatedSheet); err != nil {
		return nil, nil, err
	}
	maskedSheet, err := s.maskSheetForUser(&updatedSheet, userID)
	if err != nil {
		return nil, nil, err
	}

	return maskedSheet, snapshot, nil
}

// Every cell protection is stored and evaluated individually; past this size a
// row or column protection is the right tool and keeps the sheet fast.
const maxProtectionBatchItems = 5000

func (s *SheetService) UpdateProtectionBatch(sheetID, userID int64, username string, items []model.UpdateProtectionRequest) (*model.Sheet, *model.ProtectionSnapshot, error) {
	if len(items) > maxProtectionBatchItems {
		return nil, nil, fmt.Errorf("%w: 一次最多设置 %d 个单元格，请改用「整列」或「整行」保护", ErrProtectionDenied, maxProtectionBatchItems)
	}
	unlock := s.lockSheetWrite(sheetID)
	defer unlock()
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, nil, err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return nil, nil, err
	}
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return nil, nil, err
	}

	payload, protections, legacyLocks, err := parseSheetConfigProtection(sheet.Config)
	if err != nil {
		return nil, nil, err
	}

	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, nil, err
	}
	canManageWorkbook := isAdmin
	if !isAdmin {
		if wb, wbErr := s.sheetRepo.GetWorkbook(sheet.WorkbookID); wbErr == nil && wb != nil {
			canManageWorkbook, _ = s.CanManageWorkbook(userID, wb)
		}
	}

	whitelistUserIDs := make([]int64, 0)
	whitelistDepartmentIDs := make([]int64, 0)
	seenWhitelistUserIDs := make(map[int64]struct{})
	seenWhitelistDepartmentIDs := make(map[int64]struct{})
	for index := range items {
		if !isAdmin {
			if err := s.ensureProtectionTargetWritable(userID, sheet, &items[index]); err != nil {
				return nil, nil, err
			}
		}
		if items[index].Action != "lock" {
			continue
		}
		for _, userID := range protectionRequestUserIDs(items[index]) {
			if _, exists := seenWhitelistUserIDs[userID]; exists {
				continue
			}
			seenWhitelistUserIDs[userID] = struct{}{}
			whitelistUserIDs = append(whitelistUserIDs, userID)
		}
		for _, departmentID := range protectionRequestDepartmentIDs(items[index]) {
			if _, exists := seenWhitelistDepartmentIDs[departmentID]; exists {
				continue
			}
			seenWhitelistDepartmentIDs[departmentID] = struct{}{}
			whitelistDepartmentIDs = append(whitelistDepartmentIDs, departmentID)
		}
	}
	if err := s.permService.ValidateEditableUsers(whitelistUserIDs); err != nil {
		return nil, nil, fmt.Errorf("%w: %v", ErrProtectionDenied, err)
	}
	if err := s.permService.ValidateDepartments(whitelistDepartmentIDs); err != nil {
		return nil, nil, fmt.Errorf("%w: %v", ErrProtectionDenied, err)
	}

	for index := range items {
		if err := applyProtectionRequest(&protections, payload, legacyLocks, &items[index], userID, username, isAdmin, canManageWorkbook); err != nil {
			return nil, nil, err
		}
	}
	finalizeProtectionPayload(payload, protections, legacyLocks)
	history, err := s.beginHistory(userID, sheetID, "web", "protection.batch_update", fmt.Sprintf("批量更新 %d 个保护区域", len(items)), false)
	if err != nil {
		return nil, nil, err
	}

	nextConfig, err := json.Marshal(payload)
	if err != nil {
		return nil, nil, fmt.Errorf("marshal protection config: %w", err)
	}

	sheet.Config = nextConfig
	if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
		return nil, nil, err
	}
	if err := s.finishHistory(history); err != nil {
		return nil, nil, err
	}

	snapshot, err := s.buildProtectionSnapshot(protections, userID)
	if err != nil {
		return nil, nil, err
	}

	updatedSheet := *sheet
	if err := applySheetLifecycleState(&updatedSheet); err != nil {
		return nil, nil, err
	}
	maskedSheet, err := s.maskSheetForUser(&updatedSheet, userID)
	if err != nil {
		return nil, nil, err
	}

	return maskedSheet, snapshot, nil
}

func (s *SheetService) UpdateSheetState(sheetID, userID int64, username, action string) (*model.Sheet, error) {
	unlock := s.lockSheetWrite(sheetID)
	defer unlock()
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	workbook, err := s.sheetRepo.GetWorkbook(sheet.WorkbookID)
	if err != nil {
		return nil, err
	}
	canManage, err := s.CanManageWorkbook(userID, workbook)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, fmt.Errorf("%w: only workbook managers can change locked/archive state", ErrSheetStateDenied)
	}
	payload, state, err := parseSheetLifecycleState(sheet.Config)
	if err != nil {
		return nil, err
	}

	actor := &sheetStateUser{ID: userID, Name: username, At: time.Now().Format(time.RFC3339)}
	switch action {
	case "lock":
		state.Locked = actor
	case "unlock":
		state.Locked = nil
	case "archive":
		state.Archived = actor
	case "unarchive":
		state.Archived = nil
	case "hide":
		state.Hidden = actor
	case "unhide":
		state.Hidden = nil
	default:
		return nil, fmt.Errorf("unsupported sheet state action")
	}
	history, err := s.beginHistory(userID, sheetID, "web", "sheet.state.update", sheetStateActionSummary(action), false)
	if err != nil {
		return nil, err
	}

	if state.Locked == nil && state.Archived == nil && state.Hidden == nil {
		delete(payload, "sheetState")
	} else {
		payload["sheetState"] = state
	}

	nextConfig, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal sheet state config: %w", err)
	}

	sheet.Config = nextConfig
	if err := s.sheetRepo.UpdateSheet(sheet); err != nil {
		return nil, err
	}
	if err := s.finishHistory(history); err != nil {
		return nil, err
	}

	updatedSheet := *sheet
	if err := applySheetLifecycleState(&updatedSheet); err != nil {
		return nil, err
	}

	return &updatedSheet, nil
}

func protectionActionSummary(action string) string {
	if action == "unlock" {
		return "解除工作表区域保护"
	}
	return "设置工作表区域保护"
}

func sheetStateActionSummary(action string) string {
	labels := map[string]string{
		"lock": "锁定工作表", "unlock": "解除工作表锁定",
		"archive": "归档工作表", "unarchive": "取消工作表归档",
		"hide": "隐藏工作表", "unhide": "恢复工作表可见",
	}
	if label := labels[action]; label != "" {
		return label
	}
	return "更新工作表状态"
}

func (s *SheetService) CheckProtection(sheetID int64, rowIndex int, colKey string, userID int64) (bool, string, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return false, "", err
	}
	if isAdmin {
		return false, "", nil
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return false, "", err
	}
	departmentSet := int64Set(departmentIDs)

	sheet, err := s.sheetRepo.GetSearchSheet(sheetID)
	if err != nil {
		return false, "", err
	}

	protections, legacyLocks, err := readSheetProtections(sheet.Config)
	if err != nil {
		return false, "", err
	}

	if len(protections.Cells) > 0 {
		if info, ok := protections.Cells[strconv.Itoa(rowIndex)+":"+colKey]; ok &&
			protectionLocksEditing(info) && info.OwnerID != userID && !protectionAllowsUser(info, userID, departmentSet) {
			return true, buildProtectionMessage("cell", info.OwnerName, rowIndex, colKey), nil
		}
	}
	if len(protections.Rows) > 0 {
		if info, ok := protections.Rows[strconv.Itoa(rowIndex)]; ok &&
			protectionLocksEditing(info) && info.OwnerID != userID && !protectionAllowsUser(info, userID, departmentSet) {
			return true, buildProtectionMessage("row", info.OwnerName, rowIndex, colKey), nil
		}
	}
	if len(protections.Columns) > 0 {
		if info, ok := protections.Columns[colKey]; ok &&
			protectionLocksEditing(info) && info.OwnerID != userID && !protectionAllowsUser(info, userID, departmentSet) {
			return true, buildProtectionMessage("column", info.OwnerName, rowIndex, colKey), nil
		}
	}
	if strings.TrimSpace(colKey) == "" {
		for protectedColumn, info := range protections.Columns {
			if !protectionLocksEditing(info) || info.OwnerID == userID || protectionAllowsUser(info, userID, departmentSet) {
				continue
			}
			return true, buildProtectionMessage("column", info.OwnerName, rowIndex, protectedColumn), nil
		}
		rowPrefix := strconv.Itoa(rowIndex) + ":"
		for key, info := range protections.Cells {
			if !strings.HasPrefix(key, rowPrefix) || !protectionLocksEditing(info) || info.OwnerID == userID || protectionAllowsUser(info, userID, departmentSet) {
				continue
			}
			protectedColumn := strings.TrimPrefix(key, rowPrefix)
			return true, buildProtectionMessage("cell", info.OwnerName, rowIndex, protectedColumn), nil
		}
		for key, locked := range legacyLocks {
			if locked && strings.HasPrefix(key, rowPrefix) {
				return true, fmt.Sprintf("第 %d 行包含受保护的单元格", rowIndex+2), nil
			}
		}
	}

	if len(legacyLocks) > 0 && legacyLocks[strconv.Itoa(rowIndex)+":"+colKey] {
		return true, fmt.Sprintf("单元格 %s%d 已被保护", colKey, rowIndex+2), nil
	}

	return false, "", nil
}

func (s *SheetService) CanManageWorkbook(userID int64, workbook *model.Workbook) (bool, error) {
	canManage, err := s.permService.CanManageWorkbook(workbook, userID)
	if err != nil {
		return false, fmt.Errorf("check workbook manage permission: %w", err)
	}

	return canManage, nil
}

func parseSheetConfigProtection(config json.RawMessage) (map[string]interface{}, protectionMaps, map[string]bool, error) {
	payload := make(map[string]interface{})
	if len(config) > 0 {
		if err := json.Unmarshal(config, &payload); err != nil {
			return nil, protectionMaps{}, nil, fmt.Errorf("parse sheet config: %w", err)
		}
	}

	protections := protectionMaps{
		Rows:    map[string]protectionOwner{},
		Columns: map[string]protectionOwner{},
		Cells:   map[string]protectionOwner{},
	}
	if raw, ok := payload["protections"]; ok {
		buf, _ := json.Marshal(raw)
		_ = json.Unmarshal(buf, &protections)
		if protections.Rows == nil {
			protections.Rows = map[string]protectionOwner{}
		}
		if protections.Columns == nil {
			protections.Columns = map[string]protectionOwner{}
		}
		if protections.Cells == nil {
			protections.Cells = map[string]protectionOwner{}
		}
	}

	legacyLocks := map[string]bool{}
	if raw, ok := payload["lockedCells"]; ok {
		buf, _ := json.Marshal(raw)
		_ = json.Unmarshal(buf, &legacyLocks)
	}

	return payload, protections, legacyLocks, nil
}

func resolveProtectionTarget(scope string, rowIndex *int, columnKey *string, protections protectionMaps) (*map[string]protectionOwner, string, protectionOwner, error) {
	switch scope {
	case "row":
		if rowIndex == nil {
			return nil, "", protectionOwner{}, fmt.Errorf("row_index is required for row protection")
		}
		key := fmt.Sprintf("%d", *rowIndex)
		return &protections.Rows, key, protections.Rows[key], nil
	case "column":
		if columnKey == nil || strings.TrimSpace(*columnKey) == "" {
			return nil, "", protectionOwner{}, fmt.Errorf("column_key is required for column protection")
		}
		key := strings.TrimSpace(*columnKey)
		return &protections.Columns, key, protections.Columns[key], nil
	case "cell":
		if rowIndex == nil || columnKey == nil || strings.TrimSpace(*columnKey) == "" {
			return nil, "", protectionOwner{}, fmt.Errorf("row_index and column_key are required for cell protection")
		}
		key := fmt.Sprintf("%d:%s", *rowIndex, strings.TrimSpace(*columnKey))
		return &protections.Cells, key, protections.Cells[key], nil
	default:
		return nil, "", protectionOwner{}, fmt.Errorf("unsupported protection scope")
	}
}

func normalizeProtectionEditableUsers(userIDs []int64, ownerID int64) []int64 {
	if len(userIDs) == 0 {
		return nil
	}

	seen := map[int64]bool{}
	result := make([]int64, 0, len(userIDs))
	for _, userID := range userIDs {
		if userID <= 0 || userID == ownerID || seen[userID] {
			continue
		}
		seen[userID] = true
		result = append(result, userID)
	}
	sort.Slice(result, func(i, j int) bool { return result[i] < result[j] })
	return result
}

type normalizedProtectionAccess struct {
	ReadonlyUserIDs         []int64
	ReadonlyDepartmentIDs   []int64
	EditableUserIDs         []int64
	EditableDepartmentIDs   []int64
	ViewHiddenUserIDs       []int64
	ViewHiddenDepartmentIDs []int64
}

func protectionRequestUserIDs(req model.UpdateProtectionRequest) []int64 {
	result := make([]int64, 0, len(req.ReadonlyUserIDs)+len(req.EditableUserIDs)+len(req.ViewHiddenUserIDs))
	result = append(result, req.ReadonlyUserIDs...)
	result = append(result, req.EditableUserIDs...)
	result = append(result, req.ViewHiddenUserIDs...)
	return result
}

func protectionRequestDepartmentIDs(req model.UpdateProtectionRequest) []int64 {
	result := make([]int64, 0, len(req.ReadonlyDepartmentIDs)+len(req.EditableDepartmentIDs)+len(req.ViewHiddenDepartmentIDs))
	result = append(result, req.ReadonlyDepartmentIDs...)
	result = append(result, req.EditableDepartmentIDs...)
	result = append(result, req.ViewHiddenDepartmentIDs...)
	return result
}

func normalizeProtectionAccess(req *model.UpdateProtectionRequest, ownerID int64) normalizedProtectionAccess {
	editableUserIDs := normalizeProtectionEditableUsers(req.EditableUserIDs, ownerID)
	viewHiddenUserIDs := excludeProtectionIDs(
		normalizeProtectionEditableUsers(req.ViewHiddenUserIDs, ownerID),
		editableUserIDs,
	)
	readonlyUserIDs := excludeProtectionIDs(
		normalizeProtectionEditableUsers(req.ReadonlyUserIDs, ownerID),
		editableUserIDs,
		viewHiddenUserIDs,
	)

	editableDepartmentIDs := normalizeProtectionEditableUsers(req.EditableDepartmentIDs, 0)
	viewHiddenDepartmentIDs := excludeProtectionIDs(
		normalizeProtectionEditableUsers(req.ViewHiddenDepartmentIDs, 0),
		editableDepartmentIDs,
	)
	readonlyDepartmentIDs := excludeProtectionIDs(
		normalizeProtectionEditableUsers(req.ReadonlyDepartmentIDs, 0),
		editableDepartmentIDs,
		viewHiddenDepartmentIDs,
	)

	return normalizedProtectionAccess{
		ReadonlyUserIDs:         readonlyUserIDs,
		ReadonlyDepartmentIDs:   readonlyDepartmentIDs,
		EditableUserIDs:         editableUserIDs,
		EditableDepartmentIDs:   editableDepartmentIDs,
		ViewHiddenUserIDs:       viewHiddenUserIDs,
		ViewHiddenDepartmentIDs: viewHiddenDepartmentIDs,
	}
}

func excludeProtectionIDs(values []int64, excluded ...[]int64) []int64 {
	blocked := make(map[int64]struct{})
	for _, list := range excluded {
		for _, value := range list {
			blocked[value] = struct{}{}
		}
	}
	result := make([]int64, 0, len(values))
	for _, value := range values {
		if _, exists := blocked[value]; exists {
			continue
		}
		result = append(result, value)
	}
	return result
}

func protectionListAllows(userIDs []int64, departmentIDs []int64, userID int64, userDepartmentIDs map[int64]struct{}) bool {
	for _, listedUserID := range userIDs {
		if listedUserID == userID {
			return true
		}
	}
	for _, departmentID := range departmentIDs {
		if _, exists := userDepartmentIDs[departmentID]; exists {
			return true
		}
	}
	return false
}

func protectionAllowsUser(info protectionOwner, userID int64, departmentIDs map[int64]struct{}) bool {
	return protectionListAllows(info.EditableUserIDs, info.EditableDepartmentIDs, userID, departmentIDs)
}

func protectionAllowsViewHidden(info protectionOwner, userID int64, departmentIDs map[int64]struct{}) bool {
	return protectionAllowsUser(info, userID, departmentIDs) ||
		protectionListAllows(info.ViewHiddenUserIDs, info.ViewHiddenDepartmentIDs, userID, departmentIDs)
}

func protectionLocksEditing(info protectionOwner) bool {
	return info.OwnerID != 0 && (info.LockEditing == nil || *info.LockEditing)
}

func resolveProtectionLockEditing(requested, current *bool) *bool {
	value := true
	if current != nil {
		value = *current
	}
	if requested != nil {
		value = *requested
	}
	return &value
}

func int64Set(values []int64) map[int64]struct{} {
	result := make(map[int64]struct{}, len(values))
	for _, value := range values {
		result[value] = struct{}{}
	}
	return result
}

func (s *SheetService) ensureProtectionTargetWritable(userID int64, sheet *model.Sheet, req *model.UpdateProtectionRequest) error {
	if req == nil || req.Action != "lock" {
		return nil
	}
	accessCache, err := newSheetCellAccessCache(s.permService, userID, sheet.ID, sheet.Config, true)
	if err != nil {
		return err
	}
	if accessCache.isAdmin {
		return nil
	}
	matrix := accessCache.matrix
	if matrix == nil || !matrix.Sheet.CanEdit {
		return fmt.Errorf("%w: 当前账号没有该工作表的编辑权限", ErrSheetPermissionDenied)
	}
	switch req.Scope {
	case "cell":
		if req.RowIndex == nil || *req.RowIndex < 0 || req.ColumnKey == nil || strings.TrimSpace(*req.ColumnKey) == "" {
			return fmt.Errorf("%w: 无效的单元格保护目标", ErrProtectionDenied)
		}
		colKey := strings.TrimSpace(*req.ColumnKey)
		wsRow := *req.RowIndex + 1
		if !accessCache.allowsCell(colKey, wsRow, "write") {
			return fmt.Errorf("%w: 您没有该单元格的编辑权限，无法设置保护", ErrSheetPermissionDenied)
		}
		if protected, reason := accessCache.checkProtection(colKey, wsRow, userID); protected {
			return fmt.Errorf("%w: %s", ErrProtectionDenied, reason)
		}
	case "row":
		if req.RowIndex == nil || *req.RowIndex < 0 {
			return fmt.Errorf("%w: 无效的行保护目标", ErrProtectionDenied)
		}
		rowIdx := *req.RowIndex
		if !permissionMatrixAllowsCell(matrix, "", rowIdx, "write") {
			return fmt.Errorf("%w: 您没有第 %d 行的编辑权限，无法设置行保护", ErrSheetPermissionDenied, rowIdx+2)
		}
		colKeys, _ := parseColumnKeys(sheet.Columns)
		for _, ck := range colKeys {
			if ck != "" && !permissionMatrixAllowsCell(matrix, ck, rowIdx, "write") {
				return fmt.Errorf("%w: 第 %d 行包含您无权编辑的列 %s，无法设置整行保护", ErrSheetPermissionDenied, rowIdx+2, ck)
			}
		}
		for _, layer := range permissionMatrixScopedLayers(matrix) {
			for ck := range layer.Columns {
				if ck != "" && !permissionMatrixAllowsCell(matrix, ck, rowIdx, "write") {
					return fmt.Errorf("%w: 第 %d 行包含您无权编辑的列 %s，无法设置整行保护", ErrSheetPermissionDenied, rowIdx+2, ck)
				}
			}
			rowPrefix := fmt.Sprintf("%d:", rowIdx)
			for key := range layer.Cells {
				if strings.HasPrefix(key, rowPrefix) {
					ck := strings.TrimPrefix(key, rowPrefix)
					if !permissionMatrixAllowsCell(matrix, ck, rowIdx, "write") {
						return fmt.Errorf("%w: 第 %d 行包含您无权编辑的单元格，无法设置整行保护", ErrSheetPermissionDenied, rowIdx+2)
					}
				}
			}
		}
	case "column":
		if req.ColumnKey == nil || strings.TrimSpace(*req.ColumnKey) == "" {
			return fmt.Errorf("%w: 无效的列保护目标", ErrProtectionDenied)
		}
		ck := strings.TrimSpace(*req.ColumnKey)
		if !permissionMatrixAllowsCell(matrix, ck, -1, "write") {
			return fmt.Errorf("%w: 您没有列 %s 的编辑权限，无法设置列保护", ErrSheetPermissionDenied, ck)
		}
		for _, layer := range permissionMatrixScopedLayers(matrix) {
			for rowStr, perm := range layer.Rows {
				if perm != "write" {
					if rIdx, convErr := strconv.Atoi(rowStr); convErr == nil && !permissionMatrixAllowsCell(matrix, ck, rIdx, "write") {
						return fmt.Errorf("%w: 列 %s 包含您无权编辑的行，无法设置整列保护", ErrSheetPermissionDenied, ck)
					}
				}
			}
			suffix := ":" + ck
			for key, perm := range layer.Cells {
				if strings.HasSuffix(key, suffix) && perm != "write" {
					parts := strings.SplitN(key, ":", 2)
					if rIdx, convErr := strconv.Atoi(parts[0]); convErr == nil && !permissionMatrixAllowsCell(matrix, ck, rIdx, "write") {
						return fmt.Errorf("%w: 列 %s 包含您无权编辑的单元格，无法设置整列保护", ErrSheetPermissionDenied, ck)
					}
				}
			}
		}
	}
	return nil
}

func applyProtectionRequest(protections *protectionMaps, payload map[string]interface{}, legacyLocks map[string]bool, req *model.UpdateProtectionRequest, userID int64, username string, isAdmin, canManageWorkbook bool) error {
	mapRef, key, info, err := resolveProtectionTarget(req.Scope, req.RowIndex, req.ColumnKey, *protections)
	if err != nil {
		return err
	}

	if req.Action == "lock" {
		if info.OwnerID != 0 && info.OwnerID != userID && !isAdmin {
			return fmt.Errorf("%w: 此保护已由 %s 添加", ErrProtectionDenied, info.OwnerName)
		}
		lockEditing := resolveProtectionLockEditing(req.LockEditing, info.LockEditing)
		hidden := resolveProtectionHidden(req.Hidden, info.Hidden)
		hideFormula := resolveProtectionHidden(req.HideFormula, info.HideFormula)
		if !*lockEditing && !hidden && !hideFormula {
			return fmt.Errorf("%w: 请至少开启锁定编辑、数据遮罩或隐藏公式中的一项", ErrProtectionDenied)
		}
		ownerID := userID
		ownerName := username
		protectedAt := time.Now().Format(time.RFC3339)
		if info.OwnerID != 0 {
			ownerID = info.OwnerID
			ownerName = info.OwnerName
			protectedAt = info.ProtectedAt
			if protectedAt == "" {
				protectedAt = time.Now().Format(time.RFC3339)
			}
		}
		access := normalizeProtectionAccess(req, ownerID)
		(*mapRef)[key] = protectionOwner{
			OwnerID:                 ownerID,
			OwnerName:               ownerName,
			ReadonlyUserIDs:         access.ReadonlyUserIDs,
			ReadonlyDepartmentIDs:   access.ReadonlyDepartmentIDs,
			EditableUserIDs:         access.EditableUserIDs,
			EditableDepartmentIDs:   access.EditableDepartmentIDs,
			ViewHiddenUserIDs:       access.ViewHiddenUserIDs,
			ViewHiddenDepartmentIDs: access.ViewHiddenDepartmentIDs,
			LockEditing:             lockEditing,
			Hidden:                  hidden,
			HideFormula:             hideFormula,
			ProtectedAt:             protectedAt,
		}
		return nil
	}

	if info.OwnerID != 0 && info.OwnerID != userID && !isAdmin {
		return fmt.Errorf("%w: 仅管理员或保护创建者可以解除保护", ErrProtectionDenied)
	}
	if req.Scope == "cell" && legacyLocks[key] && info.OwnerID == 0 && !isAdmin && !canManageWorkbook {
		return fmt.Errorf("%w: 仅管理员或工作簿管理者可以解除遗留锁定保护", ErrProtectionDenied)
	}
	delete(*mapRef, key)
	if req.Scope == "cell" && legacyLocks[key] {
		delete(legacyLocks, key)
		if len(legacyLocks) == 0 {
			delete(payload, "lockedCells")
		} else {
			payload["lockedCells"] = legacyLocks
		}
	}

	return nil
}

func resolveProtectionHidden(requested *bool, current bool) bool {
	if requested == nil {
		return current
	}
	return *requested
}

func finalizeProtectionPayload(payload map[string]interface{}, protections protectionMaps, legacyLocks map[string]bool) {
	if !hasAnyProtection(protections) {
		delete(payload, "protections")
	} else {
		payload["protections"] = protections
	}

	if len(legacyLocks) == 0 {
		delete(payload, "lockedCells")
	} else {
		payload["lockedCells"] = legacyLocks
	}
}

func (s *SheetService) buildProtectionSnapshot(protections protectionMaps, userID int64) (*model.ProtectionSnapshot, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	departmentSet := map[int64]struct{}{}
	if !isAdmin {
		departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
		if err != nil {
			return nil, err
		}
		departmentSet = int64Set(departmentIDs)
	}
	return &model.ProtectionSnapshot{
		Rows:    flattenProtectionMap("row", protections.Rows, userID, isAdmin, departmentSet),
		Columns: flattenProtectionMap("column", protections.Columns, userID, isAdmin, departmentSet),
		Cells:   flattenProtectionMap("cell", protections.Cells, userID, isAdmin, departmentSet),
	}, nil
}

func flattenProtectionMap(scope string, items map[string]protectionOwner, userID int64, isAdmin bool, departmentIDs map[int64]struct{}) []model.ProtectionInfo {
	result := make([]model.ProtectionInfo, 0, len(items))
	for key, info := range items {
		if info.OwnerID == 0 {
			continue
		}

		entry := model.ProtectionInfo{
			Scope:                   scope,
			Key:                     key,
			OwnerID:                 info.OwnerID,
			OwnerName:               info.OwnerName,
			ReadonlyUserIDs:         append([]int64(nil), info.ReadonlyUserIDs...),
			ReadonlyDepartmentIDs:   append([]int64(nil), info.ReadonlyDepartmentIDs...),
			EditableUserIDs:         append([]int64(nil), info.EditableUserIDs...),
			EditableDepartmentIDs:   append([]int64(nil), info.EditableDepartmentIDs...),
			ViewHiddenUserIDs:       append([]int64(nil), info.ViewHiddenUserIDs...),
			ViewHiddenDepartmentIDs: append([]int64(nil), info.ViewHiddenDepartmentIDs...),
			LockEditing:             protectionLocksEditing(info),
			Hidden:                  info.Hidden,
			HideFormula:             info.HideFormula,
			CanEdit:                 !protectionLocksEditing(info) || isAdmin || info.OwnerID == userID || protectionAllowsUser(info, userID, departmentIDs),
			MaskedForCurrentUser:    info.Hidden && !isAdmin && info.OwnerID != userID && !protectionAllowsViewHidden(info, userID, departmentIDs),
			FormulaHiddenForCurrent: info.HideFormula && !isAdmin && info.OwnerID != userID && !protectionAllowsViewHidden(info, userID, departmentIDs),
		}
		if parsedTime, err := time.Parse(time.RFC3339, info.ProtectedAt); err == nil {
			entry.ProtectedAt = parsedTime
		}

		switch scope {
		case "row":
			if row, err := strconv.Atoi(key); err == nil {
				entry.RowIndex = &row
			}
		case "column":
			column := key
			entry.ColumnKey = &column
		case "cell":
			parts := strings.SplitN(key, ":", 2)
			if len(parts) == 2 {
				if row, err := strconv.Atoi(parts[0]); err == nil {
					entry.RowIndex = &row
				}
				column := parts[1]
				entry.ColumnKey = &column
			}
		}

		result = append(result, entry)
	}

	sort.Slice(result, func(i, j int) bool {
		if result[i].ProtectedAt.Equal(result[j].ProtectedAt) {
			return result[i].Key < result[j].Key
		}
		return result[i].ProtectedAt.After(result[j].ProtectedAt)
	})

	return result
}

func hasAnyProtection(protections protectionMaps) bool {
	return len(protections.Rows) > 0 || len(protections.Columns) > 0 || len(protections.Cells) > 0
}

func ensureProtectionOwnership(config json.RawMessage, userID int64, action string) error {
	protections, legacyLocks, err := readSheetProtections(config)
	if err != nil {
		return err
	}
	for _, items := range []map[string]protectionOwner{protections.Rows, protections.Columns, protections.Cells} {
		for _, info := range items {
			if info.OwnerID > 0 && info.OwnerID == userID {
				continue
			}
			return fmt.Errorf("%w: %s前请先由保护创建者解除保护或隐藏设置", ErrProtectionDenied, action)
		}
	}
	for _, locked := range legacyLocks {
		if locked {
			return fmt.Errorf("%w: %s前请先解除旧版单元格保护", ErrProtectionDenied, action)
		}
	}
	return nil
}

func (s *SheetService) ensureRowDeletionAllowed(userID int64, sheet *model.Sheet, rowIndex int) error {
	if configHasProtectionFields(sheet.Config) {
		_, protections, legacyLocks, err := parseSheetConfigProtection(sheet.Config)
		if err != nil {
			return err
		}
		if protectionCoversDataRows(protections, legacyLocks, rowIndex, rowIndex) {
			return fmt.Errorf("%w: 第 %d 行包含保护或遮罩区域，不能删除。请先解除对应保护再删除", ErrProtectionDenied, rowIndex+2)
		}
	}
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return err
	}
	if isAdmin {
		return nil
	}

	matrix, err := s.permService.GetPermissionMatrix(sheet.ID, userID)
	if err != nil {
		return err
	}
	columnKeys, err := parseColumnKeys(sheet.Columns)
	if err != nil {
		return err
	}
	columnSet := make(map[string]struct{}, len(columnKeys))
	for _, columnKey := range columnKeys {
		if columnKey != "" {
			columnSet[columnKey] = struct{}{}
		}
	}
	if matrix != nil {
		for _, layer := range permissionMatrixScopedLayers(matrix) {
			for columnKey := range layer.Columns {
				if columnKey != "" {
					columnSet[columnKey] = struct{}{}
				}
			}
			rowPrefix := fmt.Sprintf("%d:", rowIndex)
			for key := range layer.Cells {
				if strings.HasPrefix(key, rowPrefix) {
					columnSet[strings.TrimPrefix(key, rowPrefix)] = struct{}{}
				}
			}
		}
	}
	if len(columnSet) == 0 {
		if !permissionMatrixAllowsCell(matrix, "", rowIndex, "write") {
			return fmt.Errorf("%w: 第 %d 行包含无权删除的数据", ErrSheetPermissionDenied, rowIndex+2)
		}
	} else {
		for columnKey := range columnSet {
			if !permissionMatrixAllowsCell(matrix, columnKey, rowIndex, "write") {
				return fmt.Errorf("%w: 第 %d 行的列 %s 包含无权删除或不可见的数据", ErrSheetPermissionDenied, rowIndex+2, columnKey)
			}
		}
	}

	_, protections, legacyLocks, err := parseSheetConfigProtection(sheet.Config)
	if err != nil {
		return err
	}
	affected := make([]protectionOwner, 0, len(protections.Columns)+1)
	if info, exists := protections.Rows[strconv.Itoa(rowIndex)]; exists {
		affected = append(affected, info)
	}
	for _, info := range protections.Columns {
		affected = append(affected, info)
	}
	rowPrefix := fmt.Sprintf("%d:", rowIndex)
	for key, info := range protections.Cells {
		if strings.HasPrefix(key, rowPrefix) {
			affected = append(affected, info)
		}
	}
	for _, info := range affected {
		if info.OwnerID > 0 && info.OwnerID == userID {
			continue
		}
		return fmt.Errorf("%w: 第 %d 行包含其他人设置的保护或隐藏区域，不能删除", ErrProtectionDenied, rowIndex+2)
	}
	for key, locked := range legacyLocks {
		if locked && strings.HasPrefix(key, rowPrefix) {
			return fmt.Errorf("%w: 第 %d 行包含受保护的单元格，不能删除", ErrProtectionDenied, rowIndex+2)
		}
	}
	return nil
}

func (s *SheetService) ensureRowInsertionAllowed(userID int64, sheet *model.Sheet, afterRow int) error {
	if afterRow < -1 {
		return fmt.Errorf("无效的行号")
	}
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return err
	}
	if isAdmin {
		return nil
	}
	matrix, err := s.permService.GetPermissionMatrix(sheet.ID, userID)
	if err != nil {
		return err
	}
	if !permissionMatrixAllowsStructureMutation(matrix) {
		return fmt.Errorf("%w: 当前账号存在不可见或只读区域，不能插入行", ErrSheetPermissionDenied)
	}
	if err := ensureProtectionOwnership(sheet.Config, userID, "插入行"); err != nil {
		return err
	}
	return nil
}

func (s *SheetService) EnsureRowInsertionAllowed(userID, sheetID int64, afterRow int) error {
	sheet, err := s.sheetRepo.GetSearchSheet(sheetID)
	if err != nil {
		return err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return err
	}
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return err
	}
	return s.ensureRowInsertionAllowed(userID, sheet, afterRow)
}

func (s *SheetService) EnsureRowDeletionAllowed(userID, sheetID int64, rowIndex int) error {
	sheet, err := s.sheetRepo.GetSearchSheet(sheetID)
	if err != nil {
		return err
	}
	if err := applySheetLifecycleState(sheet); err != nil {
		return err
	}
	if err := s.ensureSheetModificationAllowed(sheet, userID); err != nil {
		return err
	}
	return s.ensureRowDeletionAllowed(userID, sheet, rowIndex)
}

type remappedProtectionState struct {
	protections protectionMaps
	legacyLocks map[string]bool
}

// ensureProtectedStructureMutationAllowed gates a snapshot save that changes
// the row/column layout. With ops it also returns the protections moved along
// with the rows and columns (nil when nothing has to move).
func (s *SheetService) ensureProtectedStructureMutationAllowed(userID int64, existing, next *model.Sheet, ops []model.SheetStructureOp) (*remappedProtectionState, error) {
	if err := validateStructureOps(ops); err != nil {
		return nil, err
	}
	currentColumns, err := parseColumnKeys(existing.Columns)
	if err != nil {
		return nil, err
	}
	nextColumns, err := parseColumnKeys(next.Columns)
	if err != nil {
		return nil, err
	}
	columnLayoutChanged := columnLayoutRequiresStructureGate(currentColumns, nextColumns)
	currentRows, currentColumnCount := univerSheetDimensions(existing.Config)
	nextRows, nextColumnCount := univerSheetDimensions(next.Config)
	rowCountReduced := currentRows > 0 && nextRows < currentRows
	columnCountReduced := currentColumnCount > 0 && nextColumnCount < currentColumnCount
	if len(ops) == 0 && !columnLayoutChanged && !rowCountReduced && !columnCountReduced {
		return nil, nil
	}

	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !isAdmin {
		matrix, err := s.permService.GetPermissionMatrix(existing.ID, userID)
		if err != nil {
			return nil, err
		}
		if !permissionMatrixAllowsStructureMutation(matrix) {
			return nil, fmt.Errorf("%w: 当前账号存在不可见或只读区域，不能删除、移动行列或调整表格结构", ErrSheetPermissionDenied)
		}
	}

	_, protections, legacyLocks, err := parseSheetConfigProtection(existing.Config)
	if err != nil {
		return nil, err
	}
	if !hasAnyProtection(protections) && len(legacyLocks) == 0 {
		return nil, nil
	}
	if !isAdmin {
		// Cells hidden from this user come back from the server by position, so
		// only admins and the owners of every protection may move rows around.
		if err := ensureProtectionOwnership(existing.Config, userID, "插入、删除或移动行列"); err != nil {
			return nil, err
		}
	}

	if len(ops) > 0 {
		nextProtections, nextLegacy, err := remapProtectionsForStructureOps(protections, legacyLocks, currentColumns, nextColumns, ops)
		if err != nil {
			return nil, err
		}
		if nextRows > 0 && protectionCoversDataRows(nextProtections, nextLegacy, nextRows-1, int(^uint(0)>>1)) {
			return nil, fmt.Errorf("%w: 本次结构变更会让保护区域超出表格范围，已阻止", ErrProtectionDenied)
		}
		return &remappedProtectionState{protections: nextProtections, legacyLocks: nextLegacy}, nil
	}

	// A client that does not report its operations: allow only changes that
	// cannot have moved a protection.
	if rowCountReduced && (len(protections.Rows) > 0 || len(protections.Cells) > 0 || len(legacyLocks) > 0) {
		return nil, fmt.Errorf("%w: 工作表包含行或单元格保护，请先解除对应保护再删除行", ErrProtectionDenied)
	}
	if columnCountReduced {
		removedColumns := removedColumnKeysFromLists(currentColumns, nextColumns)
		if len(removedColumns) == 0 && (len(protections.Columns) > 0 || len(protections.Cells) > 0 || len(legacyLocks) > 0) {
			return nil, fmt.Errorf("%w: 无法确认被删除列的保护范围，已阻止本次结构变更", ErrProtectionDenied)
		}
		for key := range removedColumns {
			if _, protected := protections.Columns[key]; protected {
				return nil, fmt.Errorf("%w: 列 %s 包含保护或遮罩区域，不能删除", ErrProtectionDenied, key)
			}
		}
	}
	return nil, nil
}

func permissionMatrixAllowsStructureMutation(matrix *model.PermissionMatrix) bool {
	if matrix == nil || !matrix.Sheet.CanEdit {
		return false
	}
	if matrix.DefaultPermission != "" && !permissionSatisfies(matrix.DefaultPermission, "write") {
		return false
	}
	for _, items := range permissionMatrixMaps(matrix) {
		for _, permission := range items {
			if !permissionSatisfies(permission, "write") {
				return false
			}
		}
	}
	return true
}

func columnLayoutRequiresStructureGate(current, next []string) bool {
	if len(current) == len(next) {
		equal := true
		for index := range current {
			if current[index] != next[index] {
				equal = false
				break
			}
		}
		if equal {
			return false
		}
	}
	if len(next) >= len(current) {
		prefix := true
		for index := range current {
			if current[index] != next[index] {
				prefix = false
				break
			}
		}
		if prefix {
			return false
		}
	}
	return true
}

func univerSheetDimensions(config json.RawMessage) (int, int) {
	if len(config) == 0 {
		return 0, 0
	}
	// Only the sizes and the cell positions are needed: cells stay undecoded.
	var payload struct {
		Sheet *struct {
			RowCount    json.Number                           `json:"rowCount"`
			ColumnCount json.Number                           `json:"columnCount"`
			CellData    map[string]map[string]json.RawMessage `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(config, &payload); err != nil {
		return univerSheetDimensionsLoose(config)
	}
	if payload.Sheet == nil {
		return 0, 0
	}
	rowCount := numericDimension(payload.Sheet.RowCount)
	columnCount := numericDimension(payload.Sheet.ColumnCount)
	for rowKey, row := range payload.Sheet.CellData {
		if rowIndex, err := strconv.Atoi(rowKey); err == nil && rowIndex+1 > rowCount {
			rowCount = rowIndex + 1
		}
		for columnKey := range row {
			if columnIndex, err := strconv.Atoi(columnKey); err == nil && columnIndex+1 > columnCount {
				columnCount = columnIndex + 1
			}
		}
	}
	return rowCount, columnCount
}

// univerSheetDimensionsLoose reads snapshots whose cell rows are not all
// objects, which the typed decode above rejects.
func univerSheetDimensionsLoose(config json.RawMessage) (int, int) {
	var payload map[string]interface{}
	if err := json.Unmarshal(config, &payload); err != nil {
		return 0, 0
	}
	sheetData, _ := payload["univerSheetData"].(map[string]interface{})
	if sheetData == nil {
		return 0, 0
	}
	rowCount := numericDimension(sheetData["rowCount"])
	columnCount := numericDimension(sheetData["columnCount"])
	if cellData, ok := sheetData["cellData"].(map[string]interface{}); ok {
		for rowKey, rowValue := range cellData {
			if rowIndex, err := strconv.Atoi(rowKey); err == nil && rowIndex+1 > rowCount {
				rowCount = rowIndex + 1
			}
			if row, ok := rowValue.(map[string]interface{}); ok {
				for columnKey := range row {
					if columnIndex, err := strconv.Atoi(columnKey); err == nil && columnIndex+1 > columnCount {
						columnCount = columnIndex + 1
					}
				}
			}
		}
	}
	return rowCount, columnCount
}

func numericDimension(value interface{}) int {
	switch typed := value.(type) {
	case float64:
		return int(typed)
	case int:
		return typed
	case json.Number:
		parsed, err := typed.Float64()
		if err != nil {
			return 0
		}
		return int(parsed)
	default:
		return 0
	}
}

func buildProtectionMessage(scope, ownerName string, rowIndex int, colKey string) string {
	switch scope {
	case "row":
		return fmt.Sprintf("第 %d 行已由 %s 添加保护", rowIndex+2, ownerName)
	case "column":
		return fmt.Sprintf("列 %s 已由 %s 添加保护", colKey, ownerName)
	default:
		return fmt.Sprintf("单元格 %s%d 已由 %s 添加保护", colKey, rowIndex+2, ownerName)
	}
}

// ensureCellMutationsAuthorized validates every cell the client actually
// changed in one pass: each modified cell must be writable for this user and
// must not be protected. Permission lookups and config decoding are shared
// between both checks so a save does not pay for the same work twice.
func (s *SheetService) ensureCellMutationsAuthorized(userID int64, existing, next *model.Sheet) error {
	accessCache, err := newSheetCellAccessCache(s.permService, userID, existing.ID, existing.Config, true)
	if err != nil {
		return err
	}
	if accessCache.isAdmin {
		return nil
	}

	currentCells, nextCells := changedUniverCells(existing.Config, next.Config)
	if len(currentCells) == 0 && len(nextCells) == 0 {
		return nil
	}

	columnKeys, err := parseColumnKeys(existing.Columns)
	if err != nil {
		return err
	}
	if len(columnKeys) == 0 {
		columnKeys, err = parseColumnKeys(next.Columns)
		if err != nil {
			return err
		}
	}

	keys := make(map[string]struct{}, len(currentCells)+len(nextCells))
	for key := range currentCells {
		keys[key] = struct{}{}
	}
	for key := range nextCells {
		keys[key] = struct{}{}
	}

	for key := range keys {
		if currentCells[key] == nextCells[key] {
			continue
		}

		parts := strings.SplitN(key, ":", 2)
		if len(parts) != 2 {
			continue
		}
		worksheetRow, err := strconv.Atoi(parts[0])
		if err != nil || worksheetRow < 0 {
			continue
		}
		columnIndex, err := strconv.Atoi(parts[1])
		if err != nil || columnIndex < 0 {
			continue
		}

		var columnKey string
		if columnIndex < len(columnKeys) {
			columnKey = columnKeys[columnIndex]
		} else {
			columnKey = columnIndexToLetters(columnIndex)
		}
		if !accessCache.allowsCell(columnKey, worksheetRow, "write") {
			return fmt.Errorf("%w: no write permission for %s%d", ErrSheetPermissionDenied, columnKey, worksheetRow+1)
		}
		if protected, reason := accessCache.checkProtection(columnKey, worksheetRow, userID); protected {
			return fmt.Errorf("%w: %s", ErrProtectionDenied, reason)
		}
	}

	return nil
}

func (s *SheetService) checkProtectionByWorksheetRow(config json.RawMessage, worksheetRowIndex int, colKey string, userID int64) (bool, string, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return false, "", err
	}
	if isAdmin {
		return false, "", nil
	}
	departmentIDs, err := s.permService.GetUserDepartmentIDs(userID)
	if err != nil {
		return false, "", err
	}
	departmentSet := int64Set(departmentIDs)

	_, protections, legacyLocks, err := parseSheetConfigProtection(config)
	if err != nil {
		return false, "", err
	}

	dataRowIndex := worksheetRowIndex - 1
	if dataRowIndex < -1 {
		return false, "", nil
	}

	checks := []struct {
		scope string
		info  protectionOwner
	}{
		{scope: "cell", info: protections.Cells[fmt.Sprintf("%d:%s", dataRowIndex, colKey)]},
		{scope: "row", info: protections.Rows[fmt.Sprintf("%d", dataRowIndex)]},
		{scope: "column", info: protections.Columns[colKey]},
	}

	for _, check := range checks {
		if !protectionLocksEditing(check.info) || check.info.OwnerID == userID || protectionAllowsUser(check.info, userID, departmentSet) {
			continue
		}
		return true, buildProtectionMessage(check.scope, check.info.OwnerName, dataRowIndex, colKey), nil
	}

	legacyKey := fmt.Sprintf("%d:%s", dataRowIndex, colKey)
	if legacyLocks[legacyKey] {
		return true, fmt.Sprintf("单元格 %s%d 已被保护", colKey, dataRowIndex+2), nil
	}

	return false, "", nil
}

// changedUniverCells returns, keyed "row:column", the cells that differ
// between two snapshots (canonical JSON of each side; "" where a side has no
// cell). Unchanged cells are settled on their raw text, so a save of a large
// sheet does not decode every cell of both snapshots.
func changedUniverCells(currentConfig, nextConfig json.RawMessage) (map[string]string, map[string]string) {
	current, currentOK := rawUniverCells(currentConfig)
	next, nextOK := rawUniverCells(nextConfig)
	if !currentOK || !nextOK {
		return changedCellsOnly(extractUniverCellData(currentConfig), extractUniverCellData(nextConfig))
	}
	canonical := func(raw json.RawMessage) string {
		var value any
		if err := json.Unmarshal(raw, &value); err != nil {
			return string(raw)
		}
		encoded, _ := json.Marshal(value)
		return string(encoded)
	}
	currentChanged := map[string]string{}
	nextChanged := map[string]string{}
	for rowKey, row := range current {
		nextRow := next[rowKey]
		for columnKey, currentRaw := range row {
			nextRaw, inNext := nextRow[columnKey]
			if inNext && sameJSONText(currentRaw, nextRaw) {
				continue
			}
			currentValue := canonical(currentRaw)
			nextValue := ""
			if inNext {
				nextValue = canonical(nextRaw)
			}
			if currentValue != nextValue {
				key := rowKey + ":" + columnKey
				currentChanged[key] = currentValue
				nextChanged[key] = nextValue
			}
		}
	}
	for rowKey, row := range next {
		currentRow := current[rowKey]
		for columnKey, nextRaw := range row {
			if currentRow != nil {
				if _, inCurrent := currentRow[columnKey]; inCurrent {
					continue
				}
			}
			nextValue := canonical(nextRaw)
			if nextValue != "" {
				key := rowKey + ":" + columnKey
				currentChanged[key] = ""
				nextChanged[key] = nextValue
			}
		}
	}
	return currentChanged, nextChanged
}

// rawUniverCells decodes the cell map of a snapshot without decoding cells.
// ok is false when the snapshot has a shape the typed decode cannot read.
func rawUniverCells(config json.RawMessage) (map[string]map[string]json.RawMessage, bool) {
	if len(config) == 0 {
		return nil, true
	}
	if cells, ok := decodeRawCellDataFast(config); ok {
		return cells, true
	}
	var payload struct {
		Sheet *struct {
			CellData map[string]map[string]json.RawMessage `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(config, &payload); err != nil {
		return nil, false
	}
	if payload.Sheet == nil {
		return nil, true
	}
	return payload.Sheet.CellData, true
}

func changedCellsOnly(current, next map[string]string) (map[string]string, map[string]string) {
	currentChanged := map[string]string{}
	nextChanged := map[string]string{}
	for key, value := range current {
		if next[key] != value {
			currentChanged[key] = value
			nextChanged[key] = next[key]
		}
	}
	for key, value := range next {
		if _, seen := current[key]; !seen {
			currentChanged[key] = ""
			nextChanged[key] = value
		}
	}
	return currentChanged, nextChanged
}

func extractUniverCellData(config json.RawMessage) map[string]string {
	result := make(map[string]string)
	if len(config) == 0 {
		return result
	}

	var payload map[string]interface{}
	if err := json.Unmarshal(config, &payload); err != nil {
		return result
	}

	rawSheet, ok := payload["univerSheetData"]
	if !ok {
		return result
	}

	sheetData, ok := rawSheet.(map[string]interface{})
	if !ok {
		return result
	}

	rawCellData, ok := sheetData["cellData"].(map[string]interface{})
	if !ok {
		return result
	}

	for rowKey, rowValue := range rawCellData {
		rowMap, ok := rowValue.(map[string]interface{})
		if !ok {
			continue
		}
		for colKey, cellValue := range rowMap {
			encoded, _ := json.Marshal(cellValue)
			result[rowKey+":"+colKey] = string(encoded)
		}
	}

	return result
}

func parseColumnKeys(raw json.RawMessage) ([]string, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	var columns []struct {
		Key string `json:"key"`
	}
	if err := json.Unmarshal(raw, &columns); err != nil {
		return nil, fmt.Errorf("parse sheet columns: %w", err)
	}
	keys := make([]string, 0, len(columns))
	for _, column := range columns {
		keys = append(keys, column.Key)
	}
	return keys, nil
}

func removedColumnKeys(currentRaw, nextRaw json.RawMessage) (map[string]struct{}, error) {
	current, err := parseColumnKeys(currentRaw)
	if err != nil {
		return nil, err
	}
	next, err := parseColumnKeys(nextRaw)
	if err != nil {
		return nil, err
	}
	return removedColumnKeysFromLists(current, next), nil
}

func removedColumnKeysFromLists(current, next []string) map[string]struct{} {
	nextSet := make(map[string]struct{}, len(next))
	for _, columnKey := range next {
		nextSet[columnKey] = struct{}{}
	}
	removed := make(map[string]struct{})
	for _, columnKey := range current {
		if _, exists := nextSet[columnKey]; !exists {
			removed[columnKey] = struct{}{}
		}
	}
	return removed
}

func removeColumnProtectionState(config json.RawMessage, removedColumns map[string]struct{}) (json.RawMessage, error) {
	if len(removedColumns) == 0 {
		return config, nil
	}
	payload, protections, legacyLocks, err := parseSheetConfigProtection(config)
	if err != nil {
		return nil, err
	}
	for columnKey := range removedColumns {
		delete(protections.Columns, columnKey)
	}
	for key := range protections.Cells {
		parts := strings.SplitN(key, ":", 2)
		if len(parts) == 2 {
			if _, removed := removedColumns[parts[1]]; removed {
				delete(protections.Cells, key)
			}
		}
	}
	for key := range legacyLocks {
		parts := strings.SplitN(key, ":", 2)
		if len(parts) == 2 {
			if _, removed := removedColumns[parts[1]]; removed {
				delete(legacyLocks, key)
			}
		}
	}
	finalizeProtectionPayload(payload, protections, legacyLocks)
	encoded, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal pruned protection config: %w", err)
	}
	return encoded, nil
}

// configHasProtectionFields reports whether a sheet config carries any cell or
// row protection state. It only scans the relevant top level fields, which
// is dramatically cheaper than decoding the whole worksheet snapshot.
func configHasProtectionFields(config json.RawMessage) bool {
	trimmed := bytes.TrimSpace(config)
	if len(trimmed) == 0 {
		return false
	}
	if len(trimmed) > 2048 && trimmed[0] == '{' && trimmed[len(trimmed)-1] == '}' {
		if !bytes.Contains(trimmed, []byte(`"protections"`)) &&
			!bytes.Contains(trimmed, []byte(`"lockedCells"`)) &&
			!bytes.Contains(trimmed, []byte(`"sheetState"`)) {
			return false
		}
		if fields, ok := scanTopLevelRawFields(trimmed, "protections", "lockedCells", "sheetState"); ok {
			return hasRawJSONContent(fields["protections"]) ||
				hasRawJSONContent(fields["lockedCells"]) ||
				hasRawJSONContent(fields["sheetState"])
		}
	}
	var meta struct {
		Protections json.RawMessage `json:"protections"`
		LockedCells json.RawMessage `json:"lockedCells"`
		SheetState  json.RawMessage `json:"sheetState"`
	}
	if err := json.Unmarshal(trimmed, &meta); err != nil {
		return true
	}
	return hasRawJSONContent(meta.Protections) || hasRawJSONContent(meta.LockedCells) || hasRawJSONContent(meta.SheetState)
}

func hasRawJSONContent(raw json.RawMessage) bool {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return false
	}
	return !bytes.Equal(trimmed, []byte("null")) && !bytes.Equal(trimmed, []byte("{}"))
}

func mergeProtectionState(existingConfig, nextConfig json.RawMessage) (json.RawMessage, error) {
	// Fast path: with no protection or lifecycle state on either side there is
	// nothing to merge, so the snapshot can be forwarded untouched instead of
	// being fully decoded and re-encoded.
	if !configHasProtectionFields(existingConfig) && !configHasProtectionFields(nextConfig) {
		return nextConfig, nil
	}
	nextPayload, _, _, err := parseSheetConfigProtection(nextConfig)
	if err != nil {
		return nil, err
	}

	existingPayload, existingProtections, existingLegacyLocks, err := parseSheetConfigProtection(existingConfig)
	if err != nil {
		return nil, err
	}

	if hasAnyProtection(existingProtections) {
		nextPayload["protections"] = existingProtections
	} else {
		delete(nextPayload, "protections")
	}

	if len(existingLegacyLocks) > 0 {
		nextPayload["lockedCells"] = existingLegacyLocks
	} else {
		delete(nextPayload, "lockedCells")
	}

	// Preserve server-owned lifecycle state (locked/archived/hidden) so regular
	// sheet saves can never forge or clear sheetState.
	if existingState, exists := existingPayload["sheetState"]; exists && existingState != nil {
		nextPayload["sheetState"] = existingState
	} else {
		delete(nextPayload, "sheetState")
	}

	mergedConfig, err := json.Marshal(nextPayload)
	if err != nil {
		return nil, fmt.Errorf("marshal merged protection config: %w", err)
	}

	return mergedConfig, nil
}

func shiftProtectionRowsInConfig(config json.RawMessage, rowIndex int, insert bool) (json.RawMessage, error) {
	payload, protections, legacyLocks, err := parseSheetConfigProtection(config)
	if err != nil {
		return nil, err
	}

	anchorDataRow := rowIndex
	if insert {
		anchorDataRow = rowIndex + 1
	}
	protections.Rows = shiftRowProtectionMap(protections.Rows, anchorDataRow, insert)
	protections.Cells = shiftCellProtectionMap(protections.Cells, anchorDataRow, insert)
	legacyLocks = shiftLegacyLockMap(legacyLocks, anchorDataRow, insert)

	if hasAnyProtection(protections) {
		payload["protections"] = protections
	} else {
		delete(payload, "protections")
	}

	if len(legacyLocks) > 0 {
		payload["lockedCells"] = legacyLocks
	} else {
		delete(payload, "lockedCells")
	}

	nextConfig, err := json.Marshal(payload)
	if err != nil {
		return nil, fmt.Errorf("marshal shifted protection config: %w", err)
	}

	return nextConfig, nil
}

func shiftRowProtectionMap(items map[string]protectionOwner, anchorWorksheetRow int, insert bool) map[string]protectionOwner {
	shifted := make(map[string]protectionOwner, len(items))
	for key, info := range items {
		row, err := strconv.Atoi(key)
		if err != nil {
			shifted[key] = info
			continue
		}

		nextRow, keep := shiftProtectedRowIndex(row, anchorWorksheetRow, insert)
		if !keep {
			continue
		}
		shifted[strconv.Itoa(nextRow)] = info
	}

	return shifted
}

func shiftCellProtectionMap(items map[string]protectionOwner, anchorWorksheetRow int, insert bool) map[string]protectionOwner {
	shifted := make(map[string]protectionOwner, len(items))
	for key, info := range items {
		parts := strings.SplitN(key, ":", 2)
		if len(parts) != 2 {
			shifted[key] = info
			continue
		}

		row, err := strconv.Atoi(parts[0])
		if err != nil {
			shifted[key] = info
			continue
		}

		nextRow, keep := shiftProtectedRowIndex(row, anchorWorksheetRow, insert)
		if !keep {
			continue
		}
		shifted[fmt.Sprintf("%d:%s", nextRow, parts[1])] = info
	}

	return shifted
}

func shiftLegacyLockMap(items map[string]bool, anchorWorksheetRow int, insert bool) map[string]bool {
	shifted := make(map[string]bool, len(items))
	for key, locked := range items {
		if !locked {
			continue
		}

		parts := strings.SplitN(key, ":", 2)
		if len(parts) != 2 {
			shifted[key] = true
			continue
		}

		row, err := strconv.Atoi(parts[0])
		if err != nil {
			shifted[key] = true
			continue
		}

		nextRow, keep := shiftProtectedRowIndex(row, anchorWorksheetRow, insert)
		if !keep {
			continue
		}
		shifted[fmt.Sprintf("%d:%s", nextRow, parts[1])] = true
	}

	return shifted
}

func shiftProtectedRowIndex(row, anchorWorksheetRow int, insert bool) (int, bool) {
	if insert {
		// The anchor is the index of the new row: the row that used to live
		// there moves down together with its protection.
		if row >= anchorWorksheetRow {
			return row + 1, true
		}
		return row, true
	}

	if row == anchorWorksheetRow {
		return 0, false
	}
	if row > anchorWorksheetRow {
		return row - 1, true
	}
	return row, true
}
