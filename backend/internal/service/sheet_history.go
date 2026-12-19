package service

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

var ErrSheetHistoryDetailsDenied = errors.New("sheet history details denied")
var ErrSheetVersionRestoreDenied = errors.New("sheet version restore denied")

const (
	sheetVersionCoalesceWindow = 5 * time.Minute
	sheetVersionDiffCellLimit  = 500
	sheetVersionMaxRows        = 100000
)

type SheetHistoryService struct {
	historyRepo *repo.SheetHistoryRepo
	sheetRepo   *repo.SheetRepo
	permService *PermissionService
	normalized  normalizedSnapshotCache
	diffCache   versionDiffCache

	// pending serialises deferred history recording per sheet, so a mutation
	// only starts once the previous one of the same sheet has been recorded.
	pendingMu sync.Mutex
	pending   map[int64]*sync.Mutex

	sheetWriteLocker func(sheetID int64) func()
}

func (s *SheetHistoryService) SetSheetWriteLocker(locker func(sheetID int64) func()) {
	s.sheetWriteLocker = locker
}

const versionDiffCacheSize = 128

type versionDiffCacheKey struct {
	sheetID         int64
	versionID       int64
	currentChecksum string
}

type versionDiffCache struct {
	mu      sync.Mutex
	entries map[versionDiffCacheKey]*model.SheetVersionDiff
}

func (c *versionDiffCache) get(key versionDiffCacheKey) (*model.SheetVersionDiff, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		return nil, false
	}
	value, ok := c.entries[key]
	return value, ok
}

func (c *versionDiffCache) put(key versionDiffCacheKey, value *model.SheetVersionDiff) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[versionDiffCacheKey]*model.SheetVersionDiff)
	}
	if _, exists := c.entries[key]; !exists && len(c.entries) >= versionDiffCacheSize {
		for k := range c.entries {
			delete(c.entries, k)
			break
		}
	}
	c.entries[key] = value
}

func (s *SheetHistoryService) sheetLock(sheetID int64) *sync.Mutex {
	s.pendingMu.Lock()
	defer s.pendingMu.Unlock()
	if s.pending == nil {
		s.pending = make(map[int64]*sync.Mutex)
	}
	lock := s.pending[sheetID]
	if lock == nil {
		lock = &sync.Mutex{}
		s.pending[sheetID] = lock
	}
	return lock
}

// completeMutationLater records the mutation after the caller has answered.
// The sheet's lock is taken before returning, so a following prepareMutation
// waits until this one is recorded and versions stay in order.
func (s *SheetHistoryService) completeMutationLater(history *sheetMutationHistory) {
	if s == nil || history == nil || s.historyRepo == nil {
		return
	}
	lock := s.sheetLock(history.SheetID)
	lock.Lock()
	go func() {
		defer lock.Unlock()
		if err := s.completeMutation(history); err != nil {
			log.Printf("record history of sheet %d: %v", history.SheetID, err)
		}
	}()
}

// normalizedSheetSnapshot is a sheet snapshot decoded and canonicalised once.
// Normalising a large sheet is the expensive part of recording history, so a
// mutation keeps the result instead of redoing it for checksum, save and diff.
type normalizedSheetSnapshot struct {
	Normalized json.RawMessage
	Snapshot   *model.SheetVersionSnapshot
	Checksum   string

	// The parts the history diff compares, derived once: the state after one
	// save is the state before the next, so it is diffed twice.
	diffOnce      sync.Once
	diffRows      map[int]json.RawMessage
	diffConfigRaw json.RawMessage
}

func (n *normalizedSheetSnapshot) diffParts() (map[int]json.RawMessage, json.RawMessage) {
	n.diffOnce.Do(func() {
		n.diffRows = versionRowsForDiff(n.Snapshot)
		n.diffConfigRaw = configWithoutCells(n.Snapshot.Sheet.Config)
	})
	return n.diffRows, n.diffConfigRaw
}

func normalizeSheetSnapshot(raw json.RawMessage) (*normalizedSheetSnapshot, error) {
	normalized, snapshot, checksum, err := normalizeSheetVersionSnapshot(raw)
	if err != nil {
		return nil, err
	}
	return &normalizedSheetSnapshot{Normalized: normalized, Snapshot: snapshot, Checksum: checksum}, nil
}

const normalizedSnapshotCacheSize = 64

// normalizedSnapshotCache remembers the last normalised state of recently
// written sheets. The state after one mutation is the state before the next,
// so consecutive edits skip one of their two normalisations. Entries are keyed
// by a hash of the raw snapshot, so a sheet changed elsewhere simply misses.
type normalizedSnapshotCache struct {
	mu      sync.Mutex
	entries map[int64]normalizedSnapshotCacheEntry
}

type normalizedSnapshotCacheEntry struct {
	rawHash [sha256.Size]byte
	value   *normalizedSheetSnapshot
}

func (c *normalizedSnapshotCache) normalize(sheetID int64, raw json.RawMessage) (*normalizedSheetSnapshot, error) {
	rawHash := sha256.Sum256(raw)
	c.mu.Lock()
	entry, ok := c.entries[sheetID]
	c.mu.Unlock()
	if ok && entry.rawHash == rawHash {
		return entry.value, nil
	}
	value, err := normalizeSheetSnapshot(raw)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	if c.entries == nil {
		c.entries = make(map[int64]normalizedSnapshotCacheEntry)
	}
	if _, exists := c.entries[sheetID]; !exists && len(c.entries) >= normalizedSnapshotCacheSize {
		for key := range c.entries {
			delete(c.entries, key)
			break
		}
	}
	c.entries[sheetID] = normalizedSnapshotCacheEntry{rawHash: rawHash, value: value}
	c.mu.Unlock()
	return value, nil
}

type sheetMutationHistory struct {
	UserID     int64
	SheetID    int64
	Before     *normalizedSheetSnapshot
	Source     string
	Action     string
	Summary    string
	Coalesce   bool
	OldValue   any
	NewValue   any
	Metadata   any
	PreparedAt time.Time
}

func NewSheetHistoryService(historyRepo *repo.SheetHistoryRepo, sheetRepo *repo.SheetRepo, permService *PermissionService) *SheetHistoryService {
	return &SheetHistoryService{historyRepo: historyRepo, sheetRepo: sheetRepo, permService: permService}
}

func (s *SheetHistoryService) prepareMutation(userID, sheetID int64, source, action, summary string, coalesce bool) (*sheetMutationHistory, error) {
	if s == nil || s.historyRepo == nil {
		return nil, nil
	}
	// Wait for a deferred recording of the previous mutation of this sheet.
	lock := s.sheetLock(sheetID)
	lock.Lock()
	lock.Unlock() //nolint:staticcheck // only waits
	raw, err := s.historyRepo.LoadSheetSnapshot(sheetID)
	if err != nil {
		return nil, err
	}
	before, err := s.normalized.normalize(sheetID, raw)
	if err != nil {
		return nil, err
	}
	if _, _, err := s.historyRepo.SaveSheetVersion(model.SheetVersionCapture{
		UserID: userID, SheetID: sheetID, Source: "baseline",
		Summary: "历史记录初始状态",
	}, before.Normalized, before.Checksum, sheetVersionCoalesceWindow); err != nil {
		return nil, err
	}
	return &sheetMutationHistory{
		UserID: userID, SheetID: sheetID, Before: before,
		Source: normalizeHistorySource(source), Action: action,
		Summary: strings.TrimSpace(summary), Coalesce: coalesce, PreparedAt: time.Now(),
	}, nil
}

func (s *SheetHistoryService) completeMutation(history *sheetMutationHistory) error {
	if s == nil || history == nil || s.historyRepo == nil {
		return nil
	}
	raw, err := s.historyRepo.LoadSheetSnapshot(history.SheetID)
	if err != nil {
		return err
	}
	after, err := s.normalized.normalize(history.SheetID, raw)
	if err != nil {
		return err
	}
	beforeChecksum, afterChecksum := history.Before.Checksum, after.Checksum
	if beforeChecksum == afterChecksum {
		return nil
	}

	version, changed, err := s.historyRepo.SaveSheetVersion(model.SheetVersionCapture{
		UserID: history.UserID, SheetID: history.SheetID, Source: history.Source,
		Summary: history.Summary, Coalesce: history.Coalesce,
	}, after.Normalized, after.Checksum, sheetVersionCoalesceWindow)
	if err != nil {
		return err
	}
	if !changed {
		return nil
	}

	metadata := metadataMap(history.Metadata)
	beforeRows, beforeConfig := history.Before.diffParts()
	afterRows, afterConfig := after.diffParts()
	diff := diffSheetVersionParts(history.Before.Snapshot, after.Snapshot, beforeRows, afterRows, beforeConfig, afterConfig, 100)
	metadata["changed_cells"] = diff.ChangedCells
	metadata["added_rows"] = diff.AddedRows
	metadata["removed_rows"] = diff.RemovedRows
	metadata["modified_rows"] = diff.ModifiedRows
	metadata["field_changes"] = compactFieldChanges(diff.FieldChanges, operationFieldValueLimit)
	metadata["cell_changes"] = diff.CellChanges
	metadata["cell_changes_limited"] = diff.CellChangesLimited
	if history.OldValue == nil && history.NewValue == nil && len(diff.CellChanges) == 1 {
		history.OldValue = diff.CellChanges[0].OldValue
		history.NewValue = diff.CellChanges[0].NewValue
	}
	metadata["version_id"] = version.ID
	metadata["version_number"] = version.VersionNumber
	metadata["before_checksum"] = beforeChecksum
	metadata["after_checksum"] = afterChecksum
	metadata["duration_ms"] = time.Since(history.PreparedAt).Milliseconds()
	return s.recordOperation(model.OperationEvent{
		UserID: history.UserID, SheetID: history.SheetID,
		ResourceType: "sheet", ResourceID: history.SheetID,
		Action: history.Action, Source: history.Source, Summary: history.Summary,
		OldValue: history.OldValue, NewValue: history.NewValue, Metadata: metadata,
	})
}

func (s *SheetHistoryService) captureSnapshot(capture model.SheetVersionCapture, raw json.RawMessage) (*model.SheetVersion, bool, error) {
	value, err := s.normalized.normalize(capture.SheetID, raw)
	if err != nil {
		return nil, false, err
	}
	return s.historyRepo.SaveSheetVersion(capture, value.Normalized, value.Checksum, sheetVersionCoalesceWindow)
}

func (s *SheetHistoryService) CreateCheckpoint(userID, sheetID int64, summary string) (*model.SheetVersion, error) {
	canManage, err := s.canManageSheetHistory(userID, sheetID)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, ErrSheetHistoryDetailsDenied
	}
	snapshot, err := s.historyRepo.LoadSheetSnapshot(sheetID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(summary) == "" {
		summary = "手动保存检查点"
	}
	version, _, err := s.captureSnapshot(model.SheetVersionCapture{
		UserID: userID, SheetID: sheetID, Source: "checkpoint",
		Summary: summary, Force: true,
	}, snapshot)
	if err != nil {
		return nil, err
	}
	version.CanViewDetails = true
	version.CanRestore = true
	if err := s.recordOperation(model.OperationEvent{
		UserID: userID, SheetID: sheetID, ResourceType: "sheet", ResourceID: sheetID,
		Action: "sheet.version.checkpoint", Source: "web", Summary: summary,
		Metadata: map[string]any{"version_id": version.ID, "version_number": version.VersionNumber},
	}); err != nil {
		return nil, err
	}
	return version, nil
}

func (s *SheetHistoryService) ListVersions(userID, sheetID int64, page, size int) ([]model.SheetVersion, int64, error) {
	canView, canManage, err := s.sheetHistoryAccess(userID, sheetID)
	if err != nil {
		return nil, 0, err
	}
	if !canView {
		return nil, 0, ErrSheetPermissionDenied
	}
	page, size = normalizeHistoryPage(page, size, 50)
	versions, total, err := s.historyRepo.ListSheetVersions(sheetID, page, size)
	if err != nil {
		return nil, 0, err
	}
	for index := range versions {
		versions[index].CanViewDetails = canManage
		versions[index].CanRestore = canManage
		if !canManage {
			versions[index].Checksum = ""
		}
	}
	return versions, total, nil
}

func (s *SheetHistoryService) VersionDiff(userID, sheetID, versionID int64) (*model.SheetVersionDiff, error) {
	canManage, err := s.canManageSheetHistory(userID, sheetID)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, ErrSheetHistoryDetailsDenied
	}
	version, err := s.historyRepo.GetSheetVersion(sheetID, versionID)
	if err != nil {
		return nil, err
	}
	currentRaw, err := s.historyRepo.LoadSheetSnapshot(sheetID)
	if err != nil {
		return nil, err
	}
	currentNorm, err := s.normalized.normalize(sheetID, currentRaw)
	if err != nil {
		return nil, err
	}
	version.CanViewDetails = true
	version.CanRestore = true

	// Fast path 1: identical checksum means zero diff, skip decoding historical snapshot entirely.
	if version.Checksum != "" && version.Checksum == currentNorm.Checksum {
		version.Snapshot = nil
		return &model.SheetVersionDiff{
			Version:      *version,
			FieldChanges: make([]model.SheetVersionFieldChange, 0),
			CellChanges:  make([]model.SheetVersionCellChange, 0),
			ColumnLabels: extractSnapshotColumnLabels(currentNorm.Snapshot),
		}, nil
	}

	// Fast path 2: in-memory diff cache keyed by (sheetID, versionID, currentChecksum).
	cacheKey := versionDiffCacheKey{
		sheetID:         sheetID,
		versionID:       versionID,
		currentChecksum: currentNorm.Checksum,
	}
	if cached, ok := s.diffCache.get(cacheKey); ok {
		version.Snapshot = nil
		copied := *cached
		copied.Version = *version
		return &copied, nil
	}

	versionNorm, err := normalizeSheetSnapshot(version.Snapshot)
	if err != nil {
		return nil, err
	}
	version.Snapshot = nil
	oldRows, oldConfig := versionNorm.diffParts()
	newRows, newConfig := currentNorm.diffParts()
	diff := diffSheetVersionParts(versionNorm.Snapshot, currentNorm.Snapshot, oldRows, newRows, oldConfig, newConfig, sheetVersionDiffCellLimit)
	diff.FieldChanges = compactFieldChanges(diff.FieldChanges, operationFieldValueLimit)
	diff.Version = *version
	s.diffCache.put(cacheKey, diff)
	copied := *diff
	return &copied, nil
}

func (s *SheetHistoryService) RestoreVersion(userID, sheetID, versionID int64, reason string) (*model.SheetVersion, error) {
	canManage, err := s.canManageSheetHistory(userID, sheetID)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, ErrSheetVersionRestoreDenied
	}
	targetVersion, err := s.historyRepo.GetSheetVersion(sheetID, versionID)
	if err != nil {
		return nil, err
	}
	_, targetSnapshot, _, err := normalizeSheetVersionSnapshot(targetVersion.Snapshot)
	if err != nil {
		return nil, err
	}
	if s.sheetWriteLocker != nil {
		unlock := s.sheetWriteLocker(sheetID)
		defer unlock()
	}
	// Wait for any deferred history recording on this sheet before loading the
	// pre-restore checkpoint so version ordering stays strictly linear.
	lock := s.sheetLock(sheetID)
	lock.Lock()
	lock.Unlock() //nolint:staticcheck // only waits
	currentSheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return nil, err
	}
	if err := applySheetLifecycleState(currentSheet); err != nil {
		return nil, err
	}
	if err := s.ensureRestoreAllowed(userID, currentSheet, targetSnapshot.Sheet.Config); err != nil {
		return nil, err
	}
	before, err := s.historyRepo.LoadSheetSnapshot(sheetID)
	if err != nil {
		return nil, err
	}
	if _, _, err := s.captureSnapshot(model.SheetVersionCapture{
		UserID: userID, SheetID: sheetID, Source: "checkpoint",
		Summary: "恢复版本前自动保存", Force: true,
	}, before); err != nil {
		return nil, err
	}
	// Restoring an old version would also restore its older structure
	// revision; move it past the current one so editors still holding the
	// pre-restore layout reload instead of saving over the restored sheet.
	nextRevision := SheetStructureRevision(currentSheet.Config)
	if targetRevision := SheetStructureRevision(targetSnapshot.Sheet.Config); targetRevision > nextRevision {
		nextRevision = targetRevision
	}
	if targetSnapshot.Sheet.Config, err = WithSheetStructureRevision(targetSnapshot.Sheet.Config, nextRevision+1); err != nil {
		return nil, err
	}
	if err := s.historyRepo.RestoreSheetSnapshot(sheetID, userID, targetSnapshot); err != nil {
		return nil, err
	}
	if strings.TrimSpace(reason) == "" {
		reason = fmt.Sprintf("恢复到版本 V%d", targetVersion.VersionNumber)
	}
	restored, err := s.historyRepo.LoadSheetSnapshot(sheetID)
	if err != nil {
		return nil, err
	}
	version, _, err := s.captureSnapshot(model.SheetVersionCapture{
		UserID: userID, SheetID: sheetID, Source: "restore", Summary: reason,
		Force: true, RestoredFromID: &targetVersion.ID,
	}, restored)
	if err != nil {
		return nil, err
	}
	version.CanViewDetails = true
	version.CanRestore = true
	version.RestoredFrom = &targetVersion.VersionNumber
	if err := s.recordOperation(model.OperationEvent{
		UserID: userID, SheetID: sheetID, ResourceType: "sheet", ResourceID: sheetID,
		Action: "sheet.version.restore", Source: "restore", Summary: reason,
		Metadata: map[string]any{
			"version_id": version.ID, "version_number": version.VersionNumber,
			"restored_from_id": targetVersion.ID, "restored_from_version": targetVersion.VersionNumber,
		},
	}); err != nil {
		return nil, err
	}
	return version, nil
}

func (s *SheetHistoryService) ensureRestoreAllowed(userID int64, currentSheet *model.Sheet, targetConfig json.RawMessage) error {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return err
	}
	if currentSheet.IsLocked && !isAdmin {
		return ErrSheetLocked
	}
	if currentSheet.IsArchived && !isAdmin {
		return ErrSheetArchived
	}
	if isAdmin {
		return nil
	}
	if err := ensureProtectionOwnership(currentSheet.Config, userID, "恢复工作表版本"); err != nil {
		return err
	}
	return ensureProtectionOwnership(targetConfig, userID, "恢复工作表版本")
}

func (s *SheetHistoryService) ListSheetAuditLogs(userID, sheetID int64, filter model.OperationLogFilter) ([]model.OperationLog, int64, error) {
	canView, canManage, err := s.sheetHistoryAccess(userID, sheetID)
	if err != nil {
		return nil, 0, err
	}
	if !canView {
		return nil, 0, ErrSheetPermissionDenied
	}
	filter.SheetID = &sheetID
	filter.Page, filter.PageSize = normalizeHistoryPage(filter.Page, filter.PageSize, 50)
	logs, total, err := s.historyRepo.ListOperationLogs(filter)
	if err != nil {
		return nil, 0, err
	}
	compactOperationLogs(logs)
	if !canManage {
		for index := range logs {
			logs[index].OldValue = nil
			logs[index].NewValue = nil
			logs[index].Metadata = nil
			logs[index].IPAddress = ""
			logs[index].UserAgent = ""
		}
	}
	return logs, total, nil
}

func (s *SheetHistoryService) ListAllAuditLogs(userID int64, filter model.OperationLogFilter) ([]model.OperationLog, int64, error) {
	isAdmin, err := s.permService.IsAdmin(userID)
	if err != nil {
		return nil, 0, err
	}
	if !isAdmin {
		return nil, 0, ErrSheetHistoryDetailsDenied
	}
	filter.Page, filter.PageSize = normalizeHistoryPage(filter.Page, filter.PageSize, 100)
	logs, total, err := s.historyRepo.ListOperationLogs(filter)
	if err != nil {
		return nil, 0, err
	}
	compactOperationLogs(logs)
	return logs, total, nil
}

// compactOperationLogs keeps oversized before/after values out of history
// listings. The panel only shows short previews, and entries written before
// values were capped could carry a whole worksheet each.
func compactOperationLogs(logs []model.OperationLog) {
	for index := range logs {
		log := &logs[index]
		if len(log.OldValue) > operationFieldValueLimit {
			log.OldValue = omittedFieldValue
		}
		if len(log.NewValue) > operationFieldValueLimit {
			log.NewValue = omittedFieldValue
		}
		if len(log.Metadata) <= operationFieldValueLimit*4 {
			continue
		}
		var metadata map[string]json.RawMessage
		if json.Unmarshal(log.Metadata, &metadata) != nil {
			continue
		}
		var changes []model.SheetVersionFieldChange
		if raw, ok := metadata["field_changes"]; !ok || json.Unmarshal(raw, &changes) != nil {
			continue
		}
		encoded, err := json.Marshal(compactFieldChanges(changes, operationFieldValueLimit))
		if err != nil {
			continue
		}
		metadata["field_changes"] = encoded
		if compacted, err := json.Marshal(metadata); err == nil {
			log.Metadata = compacted
		}
	}
}

func (s *SheetHistoryService) recordOperation(event model.OperationEvent) error {
	oldValue, err := marshalOptionalJSON(event.OldValue)
	if err != nil {
		return err
	}
	newValue, err := marshalOptionalJSON(event.NewValue)
	if err != nil {
		return err
	}
	metadata, err := marshalDefaultJSON(event.Metadata, `{}`)
	if err != nil {
		return err
	}
	var userID *int64
	if event.UserID > 0 {
		value := event.UserID
		userID = &value
	}
	var sheetID *int64
	if event.SheetID > 0 {
		value := event.SheetID
		sheetID = &value
	}
	resourceID := event.ResourceID
	if resourceID <= 0 {
		resourceID = event.SheetID
	}
	var resourceIDPtr *int64
	if resourceID > 0 {
		resourceIDPtr = &resourceID
	}
	resourceType := strings.TrimSpace(event.ResourceType)
	if resourceType == "" {
		resourceType = "sheet"
	}
	return s.historyRepo.CreateOperationLog(&model.OperationLog{
		UserID: userID, SheetID: sheetID, ResourceType: resourceType, ResourceID: resourceIDPtr,
		Action: event.Action, Source: normalizeHistorySource(event.Source), Summary: event.Summary,
		OldValue: oldValue, NewValue: newValue, Metadata: metadata,
		RequestID: event.RequestID, IPAddress: event.IPAddress, UserAgent: event.UserAgent,
	})
}

func (s *SheetHistoryService) sheetHistoryAccess(userID, sheetID int64) (bool, bool, error) {
	matrix, err := s.permService.GetPermissionMatrix(sheetID, userID)
	if err != nil {
		return false, false, err
	}
	canManage, err := s.canManageSheetHistory(userID, sheetID)
	if err != nil {
		return false, false, err
	}
	return matrix.Sheet.CanView, canManage, nil
}

func (s *SheetHistoryService) canManageSheetHistory(userID, sheetID int64) (bool, error) {
	sheet, err := s.sheetRepo.GetSheet(sheetID)
	if err != nil {
		return false, err
	}
	workbook, err := s.sheetRepo.GetWorkbook(sheet.WorkbookID)
	if err != nil {
		return false, err
	}
	return s.permService.CanManageWorkbook(workbook, userID)
}

func normalizeSheetVersionSnapshot(raw json.RawMessage) (json.RawMessage, *model.SheetVersionSnapshot, string, error) {
	var snapshot model.SheetVersionSnapshot
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&snapshot); err != nil {
		return nil, nil, "", fmt.Errorf("decode sheet version snapshot: %w", err)
	}
	if snapshot.SchemaVersion != 1 {
		return nil, nil, "", fmt.Errorf("unsupported sheet version schema %d", snapshot.SchemaVersion)
	}
	if strings.TrimSpace(snapshot.Sheet.Name) == "" || utf8.RuneCountInString(snapshot.Sheet.Name) > 256 {
		return nil, nil, "", fmt.Errorf("invalid version sheet name")
	}
	metadataFields := []*json.RawMessage{&snapshot.Sheet.Columns, &snapshot.Sheet.Frozen, &snapshot.Sheet.Config}
	for _, field := range metadataFields {
		canonical, _, err := canonicalJSON(*field)
		if err != nil {
			return nil, nil, "", fmt.Errorf("invalid sheet metadata in version: %w", err)
		}
		*field = canonical
	}
	if len(snapshot.Rows) > sheetVersionMaxRows {
		return nil, nil, "", fmt.Errorf("sheet version exceeds %d rows", sheetVersionMaxRows)
	}
	seenRows := make(map[int]struct{}, len(snapshot.Rows))
	for index := range snapshot.Rows {
		row := &snapshot.Rows[index]
		if row.RowIndex < 0 || !json.Valid(row.Data) {
			return nil, nil, "", fmt.Errorf("invalid row in sheet version")
		}
		canonicalRow, rowValue, err := canonicalJSON(row.Data)
		if err != nil {
			return nil, nil, "", fmt.Errorf("invalid row %d in sheet version: %w", row.RowIndex, err)
		}
		if _, ok := rowValue.(map[string]any); !ok {
			return nil, nil, "", fmt.Errorf("row %d in sheet version must be an object", row.RowIndex)
		}
		row.Data = canonicalRow
		if _, exists := seenRows[row.RowIndex]; exists {
			return nil, nil, "", fmt.Errorf("duplicate row %d in sheet version", row.RowIndex)
		}
		seenRows[row.RowIndex] = struct{}{}
	}
	sort.Slice(snapshot.Rows, func(i, j int) bool { return snapshot.Rows[i].RowIndex < snapshot.Rows[j].RowIndex })
	normalized, err := json.Marshal(snapshot)
	if err != nil {
		return nil, nil, "", fmt.Errorf("normalize sheet version snapshot: %w", err)
	}
	digest := sha256.Sum256(normalized)
	return normalized, &snapshot, hex.EncodeToString(digest[:]), nil
}

func canonicalJSON(raw json.RawMessage) (json.RawMessage, any, error) {
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, nil, err
	}
	if err := decoder.Decode(&struct{}{}); err != io.EOF {
		if err == nil {
			return nil, nil, fmt.Errorf("multiple JSON values")
		}
		return nil, nil, err
	}
	canonical, err := json.Marshal(value)
	if err != nil {
		return nil, nil, err
	}
	return canonical, value, nil
}

func buildSheetVersionDiff(version, current *model.SheetVersionSnapshot, limit int) *model.SheetVersionDiff {
	return diffSheetVersionParts(version, current, versionRowsForDiff(version), versionRowsForDiff(current),
		configWithoutCells(version.Sheet.Config), configWithoutCells(current.Sheet.Config), limit)
}

// diffSheetVersionParts is buildSheetVersionDiff with the rows and cell-free
// configs of both versions already derived.
func diffSheetVersionParts(version, current *model.SheetVersionSnapshot, oldRows, newRows map[int]json.RawMessage, oldConfig, newConfig json.RawMessage, limit int) *model.SheetVersionDiff {
	columnLabels := extractSnapshotColumnLabels(current)
	for key, label := range extractSnapshotColumnLabels(version) {
		if _, exists := columnLabels[key]; !exists {
			columnLabels[key] = label
		}
	}
	diff := &model.SheetVersionDiff{
		FieldChanges: make([]model.SheetVersionFieldChange, 0),
		CellChanges:  make([]model.SheetVersionCellChange, 0),
		ColumnLabels: columnLabels,
	}
	fields := []struct {
		name string
		old  any
		new  any
	}{
		{name: "name", old: version.Sheet.Name, new: current.Sheet.Name},
		{name: "sort_order", old: version.Sheet.SortOrder, new: current.Sheet.SortOrder},
		{name: "columns", old: version.Sheet.Columns, new: current.Sheet.Columns},
		{name: "frozen", old: version.Sheet.Frozen, new: current.Sheet.Frozen},
		{name: "config", old: oldConfig, new: newConfig},
	}
	for _, field := range fields {
		oldValue, _ := json.Marshal(field.old)
		newValue, _ := json.Marshal(field.new)
		// Both snapshots are normalised (canonical JSON), so equal values are
		// byte-identical; decoding a whole worksheet config to compare it was
		// the costliest step of every history entry.
		if bytes.Equal(oldValue, newValue) {
			continue
		}
		diff.FieldChanges = append(diff.FieldChanges, model.SheetVersionFieldChange{Field: field.name, OldValue: oldValue, NewValue: newValue})
	}

	rowIndexes := make([]int, 0, len(oldRows)+len(newRows))
	seen := make(map[int]struct{})
	for row := range oldRows {
		seen[row] = struct{}{}
		rowIndexes = append(rowIndexes, row)
	}
	for row := range newRows {
		if _, exists := seen[row]; !exists {
			rowIndexes = append(rowIndexes, row)
		}
	}
	sort.Ints(rowIndexes)
	for _, rowIndex := range rowIndexes {
		oldRow, oldExists := oldRows[rowIndex]
		newRow, newExists := newRows[rowIndex]
		switch {
		case !oldExists:
			diff.AddedRows++
		case !newExists:
			diff.RemovedRows++
		case jsonValuesEqual(oldRow, newRow):
			continue
		default:
			diff.ModifiedRows++
		}

		oldCells := rawObject(oldRow)
		newCells := rawObject(newRow)
		columns := make([]string, 0, len(oldCells)+len(newCells))
		columnSeen := make(map[string]struct{})
		for column := range oldCells {
			columnSeen[column] = struct{}{}
			columns = append(columns, column)
		}
		for column := range newCells {
			if _, exists := columnSeen[column]; !exists {
				columns = append(columns, column)
			}
		}
		sort.Strings(columns)
		for _, column := range columns {
			oldValue, oldCellExists := oldCells[column]
			newValue, newCellExists := newCells[column]
			if oldCellExists && newCellExists && jsonValuesEqual(oldValue, newValue) {
				continue
			}
			diff.ChangedCells++
			if len(diff.CellChanges) >= limit {
				diff.CellChangesLimited = true
				continue
			}
			kind := "modified"
			if !oldCellExists {
				kind = "added"
			} else if !newCellExists {
				kind = "removed"
			}
			diff.CellChanges = append(diff.CellChanges, model.SheetVersionCellChange{
				Row: rowIndex, Column: column, ColumnLabel: columnLabels[column], OldValue: oldValue, NewValue: newValue, Kind: kind,
			})
		}
	}
	return diff
}

func snapshotRowsByIndex(rows []model.SheetVersionRowSnapshot) map[int]json.RawMessage {
	result := make(map[int]json.RawMessage, len(rows))
	for _, row := range rows {
		result[row.RowIndex] = row.Data
	}
	return result
}

func extractSnapshotColumnLabels(snapshot *model.SheetVersionSnapshot) map[string]string {
	labels := make(map[string]string)
	if snapshot == nil {
		return labels
	}
	columns, _ := parseSheetColumns(snapshot.Sheet.Columns)
	for index, col := range columns {
		key := strings.TrimSpace(col.Key)
		name := strings.TrimSpace(col.Name)
		letter := spreadsheetColumnLetter(index)
		if name != "" && name != key {
			if key != "" {
				labels[key] = name
			}
			labels[letter] = name
		}
	}
	// Supplement from row 0 headers in Univer snapshot when present.
	if len(snapshot.Sheet.Config) > 0 {
		var configPayload struct {
			UniverSheetData struct {
				CellData map[string]map[string]struct {
					V any `json:"v"`
				} `json:"cellData"`
			} `json:"univerSheetData"`
		}
		if json.Unmarshal(snapshot.Sheet.Config, &configPayload) == nil {
			if headerRow, ok := configPayload.UniverSheetData.CellData["0"]; ok {
				for colIdxStr, cell := range headerRow {
					colIdx, err := strconv.Atoi(colIdxStr)
					if err != nil || colIdx < 0 {
						continue
					}
					text := strings.TrimSpace(fmt.Sprint(cell.V))
					if cell.V == nil || text == "" || text == "<nil>" {
						continue
					}
					letter := spreadsheetColumnLetter(colIdx)
					if _, exists := labels[letter]; !exists {
						labels[letter] = text
					}
					if colIdx < len(columns) {
						key := strings.TrimSpace(columns[colIdx].Key)
						if key != "" {
							if existing, exists := labels[key]; !exists || existing == key || existing == letter {
								labels[key] = text
							}
						}
					}
				}
			}
		}
	}
	return labels
}

func rawObject(raw json.RawMessage) map[string]json.RawMessage {
	result := make(map[string]json.RawMessage)
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &result)
	}
	return result
}

// operationFieldValueLimit caps each before/after value kept in an operation
// log. The sheet config holds the whole worksheet, so storing it verbatim made
// every edit of a large sheet write megabytes of audit data.
const operationFieldValueLimit = 2048

var omittedFieldValue = json.RawMessage(`"（内容较大，已省略；可在版本历史中对比）"`)

// versionRowsForDiff returns a version's data rows keyed by 0-based data row.
// Sheets edited in the web editor keep their cells in the Univer snapshot, so
// those are compared; the rows table is only used for sheets without one.
// Comparing only the rows table reported "no cell changes" for most sheets.
func versionRowsForDiff(snapshot *model.SheetVersionSnapshot) map[int]json.RawMessage {
	columns, err := parseSheetColumns(snapshot.Sheet.Columns)
	if err == nil {
		if rows, ok := snapshotDataRows(snapshot.Sheet.Config, columns); ok {
			result := make(map[int]json.RawMessage, len(rows))
			for _, row := range rows {
				if encoded, err := json.Marshal(row.Data); err == nil {
					result[row.RowIndex-1] = encoded
				}
			}
			return result
		}
	}
	return snapshotRowsByIndex(snapshot.Rows)
}

// configWithoutCells drops the worksheet cells from a sheet config so a config
// field change means a format/protection change, not the cell edits that the
// cell diff already reports.
func configWithoutCells(config json.RawMessage) json.RawMessage {
	var payload map[string]json.RawMessage
	if json.Unmarshal(config, &payload) != nil {
		return config
	}
	var sheet map[string]json.RawMessage
	if raw, ok := payload["univerSheetData"]; !ok || json.Unmarshal(raw, &sheet) != nil || sheet == nil {
		return config
	}
	delete(sheet, "cellData")
	encodedSheet, err := json.Marshal(sheet)
	if err != nil {
		return config
	}
	payload["univerSheetData"] = encodedSheet
	encoded, err := json.Marshal(payload)
	if err != nil {
		return config
	}
	return encoded
}

func compactFieldChanges(changes []model.SheetVersionFieldChange, limit int) []model.SheetVersionFieldChange {
	result := make([]model.SheetVersionFieldChange, len(changes))
	for index, change := range changes {
		if len(change.OldValue) > limit {
			change.OldValue = omittedFieldValue
		}
		if len(change.NewValue) > limit {
			change.NewValue = omittedFieldValue
		}
		result[index] = change
	}
	return result
}

func jsonValuesEqual(left, right json.RawMessage) bool {
	// Rows of normalised snapshots are canonical JSON, so equal rows are
	// byte-identical and almost every row of a save is decided here.
	if bytes.Equal(left, right) {
		return true
	}
	var leftValue any
	var rightValue any
	if json.Unmarshal(left, &leftValue) != nil || json.Unmarshal(right, &rightValue) != nil {
		return false
	}
	return valuesEqual(leftValue, rightValue)
}

func valuesEqual(left, right any) bool {
	leftJSON, _ := json.Marshal(left)
	rightJSON, _ := json.Marshal(right)
	return bytes.Equal(leftJSON, rightJSON)
}

func normalizeHistorySource(source string) string {
	switch strings.ToLower(strings.TrimSpace(source)) {
	case "ai", "import", "sync", "restore", "checkpoint", "baseline", "system", "automation":
		return strings.ToLower(strings.TrimSpace(source))
	default:
		return "web"
	}
}

func metadataMap(value any) map[string]any {
	if value == nil {
		return make(map[string]any)
	}
	if result, ok := value.(map[string]any); ok {
		copyResult := make(map[string]any, len(result))
		for key, item := range result {
			copyResult[key] = item
		}
		return copyResult
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return make(map[string]any)
	}
	result := make(map[string]any)
	_ = json.Unmarshal(raw, &result)
	return result
}

func marshalOptionalJSON(value any) (json.RawMessage, error) {
	if value == nil {
		return nil, nil
	}
	return json.Marshal(value)
}

func marshalDefaultJSON(value any, fallback string) (json.RawMessage, error) {
	if value == nil {
		return json.RawMessage(fallback), nil
	}
	return json.Marshal(value)
}

func normalizeHistoryPage(page, size, maxSize int) (int, int) {
	if page < 1 {
		page = 1
	}
	if size < 1 {
		size = 20
	}
	if size > maxSize {
		size = maxSize
	}
	return page, size
}
