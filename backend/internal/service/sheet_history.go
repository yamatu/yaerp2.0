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
	sheetVersionCoalesceWindow        = 5 * time.Minute
	sheetVersionDiffCellLimit         = 500
	sheetVersionMaxRows               = 100000
	maxPendingSheetHistoryTransitions = 4
)

type SheetHistoryService struct {
	historyRepo *repo.SheetHistoryRepo
	sheetRepo   *repo.SheetRepo
	permService *PermissionService
	normalized  normalizedSnapshotCache
	diffCache   versionDiffCache

	// queues serialises deferred history recording per sheet in strict FIFO
	// order without blocking subsequent HTTP sheet saves while a previous
	// background snapshot normalization or DB write finishes.
	queueMu           sync.Mutex
	queues            map[int64]*sheetHistoryQueue
	lastSavedMu       sync.Mutex
	lastSavedChecksum map[int64]string

	sheetWriteLocker func(sheetID int64) func()
	// transitionRunner overrides recordSheetTransition in unit tests.
	transitionRunner func(tr *pendingSheetTransition) error
}

type pendingSheetTransition struct {
	userID     int64
	sheetID    int64
	beforeSnap model.SheetVersionSheetSnapshot
	afterSnap  model.SheetVersionSheetSnapshot
	source     string
	action     string
	summary    string
	coalesce   bool
	preparedAt time.Time
}

type sheetHistoryQueueItem struct {
	job        func()
	transition *pendingSheetTransition
}

type sheetHistoryQueue struct {
	mu      sync.Mutex
	cond    *sync.Cond
	running bool
	jobs    []sheetHistoryQueueItem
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

func (s *SheetHistoryService) sheetQueue(sheetID int64) *sheetHistoryQueue {
	s.queueMu.Lock()
	defer s.queueMu.Unlock()
	if s.queues == nil {
		s.queues = make(map[int64]*sheetHistoryQueue)
	}
	q := s.queues[sheetID]
	if q == nil {
		q = &sheetHistoryQueue{}
		q.cond = sync.NewCond(&q.mu)
		s.queues[sheetID] = q
	}
	return q
}

func (s *SheetHistoryService) enqueueSheetJob(sheetID int64, job func()) {
	if job == nil {
		return
	}
	q := s.sheetQueue(sheetID)
	q.mu.Lock()
	q.jobs = append(q.jobs, sheetHistoryQueueItem{job: job})
	if !q.running {
		q.running = true
		go s.drainSheetQueue(sheetID, q)
	}
	q.mu.Unlock()
}

func (s *SheetHistoryService) enqueueSheetTransition(
	userID, sheetID int64,
	beforeSheet *model.Sheet,
	afterSnap model.SheetVersionSheetSnapshot,
	source, action, summary string,
	coalesce bool,
	preparedAt time.Time,
) {
	q := s.sheetQueue(sheetID)
	q.mu.Lock()
	merged := false
	if n := len(q.jobs); n > 0 {
		if tail := q.jobs[n-1].transition; tail != nil {
			sameCoalescable := tail.userID == userID &&
				tail.coalesce && coalesce &&
				tail.source == source &&
				tail.action == action
			if sameCoalescable {
				// Coalesce rapid burst saves from the same user in place,
				// keeping the earliest beforeSnap and replacing afterSnap so
				// intermediate multi-MB snapshots are freed immediately.
				tail.afterSnap = afterSnap
				tail.summary = summary
				tail.preparedAt = preparedAt
				merged = true
			} else {
				pendingTransitions := 0
				for i := range q.jobs {
					if q.jobs[i].transition != nil {
						pendingTransitions++
					}
				}
				if pendingTransitions >= maxPendingSheetHistoryTransitions {
					// Cap retained multi-MB snapshots per sheet under extreme
					// multi-user burst load while preserving a continuous
					// beforeSnap -> latest afterSnap transition chain.
					tail.userID = userID
					tail.afterSnap = afterSnap
					tail.source = source
					tail.action = action
					tail.summary = summary
					tail.coalesce = coalesce
					tail.preparedAt = preparedAt
					merged = true
				}
			}
		}
	}
	if !merged {
		q.jobs = append(q.jobs, sheetHistoryQueueItem{
			transition: &pendingSheetTransition{
				userID:     userID,
				sheetID:    sheetID,
				beforeSnap: cloneSheetSnapshotMeta(beforeSheet),
				afterSnap:  afterSnap,
				source:     source,
				action:     action,
				summary:    summary,
				coalesce:   coalesce,
				preparedAt: preparedAt,
			},
		})
	}
	if !q.running {
		q.running = true
		go s.drainSheetQueue(sheetID, q)
	}
	q.mu.Unlock()
}

func (s *SheetHistoryService) drainSheetQueue(sheetID int64, q *sheetHistoryQueue) {
	defer func() {
		q.mu.Lock()
		q.running = false
		q.cond.Broadcast()
		q.mu.Unlock()
	}()
	for {
		q.mu.Lock()
		if len(q.jobs) == 0 {
			q.jobs = nil
			q.running = false
			q.cond.Broadcast()
			q.mu.Unlock()
			return
		}
		item := q.jobs[0]
		q.jobs[0] = sheetHistoryQueueItem{}
		q.jobs = q.jobs[1:]
		if len(q.jobs) == 0 {
			q.jobs = nil
		}
		q.mu.Unlock()
		s.runSheetHistoryItemSafe(sheetID, item)
	}
}

func (s *SheetHistoryService) runSheetHistoryItemSafe(sheetID int64, item sheetHistoryQueueItem) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("panic recovered in sheet history worker for sheet %d: %v", sheetID, r)
		}
	}()
	if item.transition != nil {
		tr := item.transition
		var err error
		if s.transitionRunner != nil {
			err = s.transitionRunner(tr)
		} else {
			err = s.recordSheetTransition(
				tr.userID, tr.sheetID, tr.beforeSnap, tr.afterSnap,
				tr.source, tr.action, tr.summary, tr.coalesce, tr.preparedAt,
			)
		}
		if err != nil {
			log.Printf("record async sheet transition for sheet %d: %v", tr.sheetID, err)
		}
		return
	}
	if item.job != nil {
		item.job()
	}
}

func (s *SheetHistoryService) waitSheetJobs(sheetID int64) {
	s.queueMu.Lock()
	q := s.queues[sheetID]
	s.queueMu.Unlock()
	if q == nil {
		return
	}
	q.mu.Lock()
	for q.running || len(q.jobs) > 0 {
		q.cond.Wait()
	}
	q.mu.Unlock()
}

func (s *SheetHistoryService) getLastSavedChecksum(sheetID int64) string {
	s.lastSavedMu.Lock()
	defer s.lastSavedMu.Unlock()
	return s.lastSavedChecksum[sheetID]
}

func (s *SheetHistoryService) setLastSavedChecksum(sheetID int64, checksum string) {
	s.lastSavedMu.Lock()
	if s.lastSavedChecksum == nil {
		s.lastSavedChecksum = make(map[int64]string)
	}
	s.lastSavedChecksum[sheetID] = checksum
	s.lastSavedMu.Unlock()
}

// completeMutationLater records the mutation after the caller has answered,
// running on the sheet's ordered FIFO history queue.
func (s *SheetHistoryService) completeMutationLater(history *sheetMutationHistory) {
	if s == nil || history == nil || s.historyRepo == nil {
		return
	}
	s.enqueueSheetJob(history.SheetID, func() {
		if err := s.completeMutation(history); err != nil {
			log.Printf("record history of sheet %d: %v", history.SheetID, err)
		}
	})
}

func cloneSheetSnapshotMeta(src *model.Sheet) model.SheetVersionSheetSnapshot {
	if src == nil {
		return model.SheetVersionSheetSnapshot{}
	}
	cols := src.Columns
	if len(cols) == 0 {
		cols = json.RawMessage(`[]`)
	}
	frozen := src.Frozen
	if len(frozen) == 0 {
		frozen = json.RawMessage(`{"row":0,"col":0}`)
	}
	cfg := src.Config
	if len(cfg) == 0 {
		cfg = json.RawMessage(`{}`)
	}
	return model.SheetVersionSheetSnapshot{
		Name:      src.Name,
		SortOrder: src.SortOrder,
		Columns:   append(json.RawMessage(nil), cols...),
		Frozen:    append(json.RawMessage(nil), frozen...),
		Config:    append(json.RawMessage(nil), cfg...),
	}
}

// recordSheetTransitionAsync records a sheet save's version history and audit
// log completely off the HTTP hot path using the in-memory before/after sheet
// snapshots already held by the caller. This avoids:
//   - blocking HTTP saves on previous background history jobs,
//   - re-reading multi-megabyte sheets.config from PostgreSQL twice per save,
//   - synchronous full-snapshot canonicalization and baseline DB transactions.
func (s *SheetHistoryService) recordSheetTransitionAsync(
	userID int64,
	beforeSheet, afterSheet *model.Sheet,
	source, action, summary string,
	coalesce bool,
) {
	if s == nil || (s.historyRepo == nil && s.transitionRunner == nil) || beforeSheet == nil || afterSheet == nil {
		return
	}
	sheetID := afterSheet.ID
	afterSnap := cloneSheetSnapshotMeta(afterSheet)
	preparedAt := time.Now()
	normSource := normalizeHistorySource(source)
	trimmedSummary := strings.TrimSpace(summary)

	s.enqueueSheetTransition(
		userID, sheetID, beforeSheet, afterSnap,
		normSource, action, trimmedSummary, coalesce, preparedAt,
	)
}

func (s *SheetHistoryService) recordSheetTransition(
	userID, sheetID int64,
	beforeSheet, afterSheet model.SheetVersionSheetSnapshot,
	source, action, summary string,
	coalesce bool,
	preparedAt time.Time,
) error {
	rows, err := s.historyRepo.LoadSheetRowsSnapshot(sheetID)
	if err != nil {
		return err
	}
	before, err := s.normalized.normalizeStruct(sheetID, beforeSheet, rows)
	if err != nil {
		return err
	}
	if s.getLastSavedChecksum(sheetID) != before.Checksum {
		if _, _, err := s.historyRepo.SaveSheetVersion(model.SheetVersionCapture{
			UserID: userID, SheetID: sheetID, Source: "baseline",
			Summary: "历史记录初始状态",
		}, before.Normalized, before.Checksum, sheetVersionCoalesceWindow); err != nil {
			return err
		}
		s.setLastSavedChecksum(sheetID, before.Checksum)
	}
	after, err := s.normalized.normalizeStruct(sheetID, afterSheet, rows)
	if err != nil {
		return err
	}
	if before.Checksum == after.Checksum {
		return nil
	}
	version, changed, err := s.historyRepo.SaveSheetVersion(model.SheetVersionCapture{
		UserID: userID, SheetID: sheetID, Source: source,
		Summary: summary, Coalesce: coalesce,
	}, after.Normalized, after.Checksum, sheetVersionCoalesceWindow)
	if err != nil {
		return err
	}
	s.setLastSavedChecksum(sheetID, after.Checksum)
	if !changed {
		return nil
	}
	return s.recordMutationDiffOperation(&sheetMutationHistory{
		UserID: userID, SheetID: sheetID, Before: before,
		Source: source, Action: action, Summary: summary,
		Coalesce: coalesce, PreparedAt: preparedAt,
	}, after, version)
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
	c.put(sheetID, rawHash, value)
	return value, nil
}

func hashSheetState(sheet model.SheetVersionSheetSnapshot, rows []model.SheetVersionRowSnapshot) [sha256.Size]byte {
	h := sha256.New()
	var buf [16]byte
	_, _ = h.Write([]byte(sheet.Name))
	_, _ = h.Write([]byte{0})
	_, _ = h.Write(strconv.AppendInt(buf[:0], int64(sheet.SortOrder), 10))
	_, _ = h.Write([]byte{0})
	_, _ = h.Write(sheet.Columns)
	_, _ = h.Write([]byte{0})
	_, _ = h.Write(sheet.Frozen)
	_, _ = h.Write([]byte{0})
	_, _ = h.Write(sheet.Config)
	_, _ = h.Write([]byte{0})
	for _, row := range rows {
		_, _ = h.Write(strconv.AppendInt(buf[:0], int64(row.RowIndex), 10))
		_, _ = h.Write([]byte{':'})
		_, _ = h.Write(row.Data)
		_, _ = h.Write([]byte{0})
	}
	var sum [sha256.Size]byte
	h.Sum(sum[:0])
	return sum
}

func (c *normalizedSnapshotCache) normalizeStruct(sheetID int64, sheet model.SheetVersionSheetSnapshot, rows []model.SheetVersionRowSnapshot) (*normalizedSheetSnapshot, error) {
	stateHash := hashSheetState(sheet, rows)
	c.mu.Lock()
	entry, ok := c.entries[sheetID]
	c.mu.Unlock()
	if ok && entry.rawHash == stateHash {
		return entry.value, nil
	}
	snapshot := &model.SheetVersionSnapshot{
		SchemaVersion: 1,
		Sheet:         sheet,
		Rows:          append([]model.SheetVersionRowSnapshot(nil), rows...),
	}
	normalized, normalizedSnap, checksum, err := normalizeSheetVersionSnapshotStruct(snapshot)
	if err != nil {
		return nil, err
	}
	value := &normalizedSheetSnapshot{Normalized: normalized, Snapshot: normalizedSnap, Checksum: checksum}
	c.put(sheetID, stateHash, value)
	return value, nil
}

func (c *normalizedSnapshotCache) put(sheetID int64, hash [sha256.Size]byte, value *normalizedSheetSnapshot) {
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
	c.entries[sheetID] = normalizedSnapshotCacheEntry{rawHash: hash, value: value}
	c.mu.Unlock()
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
	// Wait for any deferred recordings of this sheet so versions stay ordered.
	s.waitSheetJobs(sheetID)
	raw, err := s.historyRepo.LoadSheetSnapshot(sheetID)
	if err != nil {
		return nil, err
	}
	before, err := s.normalized.normalize(sheetID, raw)
	if err != nil {
		return nil, err
	}
	if s.getLastSavedChecksum(sheetID) != before.Checksum {
		if _, _, err := s.historyRepo.SaveSheetVersion(model.SheetVersionCapture{
			UserID: userID, SheetID: sheetID, Source: "baseline",
			Summary: "历史记录初始状态",
		}, before.Normalized, before.Checksum, sheetVersionCoalesceWindow); err != nil {
			return nil, err
		}
		s.setLastSavedChecksum(sheetID, before.Checksum)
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
	if history.Before.Checksum == after.Checksum {
		return nil
	}

	version, changed, err := s.historyRepo.SaveSheetVersion(model.SheetVersionCapture{
		UserID: history.UserID, SheetID: history.SheetID, Source: history.Source,
		Summary: history.Summary, Coalesce: history.Coalesce,
	}, after.Normalized, after.Checksum, sheetVersionCoalesceWindow)
	if err != nil {
		return err
	}
	s.setLastSavedChecksum(history.SheetID, after.Checksum)
	if !changed {
		return nil
	}
	return s.recordMutationDiffOperation(history, after, version)
}

func (s *SheetHistoryService) recordMutationDiffOperation(history *sheetMutationHistory, after *normalizedSheetSnapshot, version *model.SheetVersion) error {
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
	metadata["before_checksum"] = history.Before.Checksum
	metadata["after_checksum"] = after.Checksum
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
	version, changed, err := s.historyRepo.SaveSheetVersion(capture, value.Normalized, value.Checksum, sheetVersionCoalesceWindow)
	if err == nil {
		s.setLastSavedChecksum(capture.SheetID, value.Checksum)
	}
	return version, changed, err
}

func (s *SheetHistoryService) CreateCheckpoint(userID, sheetID int64, summary string) (*model.SheetVersion, error) {
	canManage, err := s.canManageSheetHistory(userID, sheetID)
	if err != nil {
		return nil, err
	}
	if !canManage {
		return nil, ErrSheetHistoryDetailsDenied
	}
	s.waitSheetJobs(sheetID)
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
	// Load lightweight metadata first so checksum matches and diff-cache hits
	// never transfer the multi-megabyte historical snapshot blob from Postgres.
	versionMeta, err := s.historyRepo.GetSheetVersionMeta(sheetID, versionID)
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
	versionMeta.CanViewDetails = true
	versionMeta.CanRestore = true

	// Fast path 1: identical checksum means zero diff, skip loading & decoding historical snapshot entirely.
	if versionMeta.Checksum != "" && versionMeta.Checksum == currentNorm.Checksum {
		return &model.SheetVersionDiff{
			Version:      *versionMeta,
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
		copied := *cached
		copied.Version = *versionMeta
		return &copied, nil
	}

	version, err := s.historyRepo.GetSheetVersion(sheetID, versionID)
	if err != nil {
		return nil, err
	}
	version.CanViewDetails = true
	version.CanRestore = true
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
	s.waitSheetJobs(sheetID)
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
	workbookID, err := s.sheetRepo.GetSheetWorkbookID(sheetID)
	if err != nil {
		return false, err
	}
	workbook, err := s.sheetRepo.GetWorkbook(workbookID)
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
	return normalizeSheetVersionSnapshotStruct(&snapshot)
}

func normalizeSheetVersionSnapshotStruct(snapshot *model.SheetVersionSnapshot) (json.RawMessage, *model.SheetVersionSnapshot, string, error) {
	if snapshot == nil {
		return nil, nil, "", fmt.Errorf("nil sheet version snapshot")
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
	if snapshot.Rows == nil {
		snapshot.Rows = []model.SheetVersionRowSnapshot{}
	}
	normalized, err := json.Marshal(snapshot)
	if err != nil {
		return nil, nil, "", fmt.Errorf("normalize sheet version snapshot: %w", err)
	}
	digest := sha256.Sum256(normalized)
	return normalized, snapshot, hex.EncodeToString(digest[:]), nil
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
	// Decode cellData as raw rows so only row "0" is decoded instead of all
	// 10,000+ rows in the snapshot.
	if len(snapshot.Sheet.Config) > 0 {
		var configPayload struct {
			UniverSheetData struct {
				CellData map[string]json.RawMessage `json:"cellData"`
			} `json:"univerSheetData"`
		}
		if json.Unmarshal(snapshot.Sheet.Config, &configPayload) == nil {
			if headerRaw, ok := configPayload.UniverSheetData.CellData["0"]; ok && len(headerRaw) > 0 {
				var headerRow map[string]struct {
					V any `json:"v"`
				}
				if json.Unmarshal(headerRaw, &headerRow) == nil {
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
		if rows, ok := snapshotDataRowsRaw(snapshot.Sheet.Config, columns); ok {
			return rows
		}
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

// snapshotDataRowsRaw extracts data rows from a Univer snapshot in a single
// typed decode pass, skipping styles, hyperlink customRanges, paragraphs, and
// document styles to cut memory and CPU on 5,000–10,000+ row sheets.
func snapshotDataRowsRaw(config json.RawMessage, columns []sheetColumnPayload) (map[int]json.RawMessage, bool) {
	if len(config) == 0 {
		return nil, false
	}
	type minimalDiffCell struct {
		V json.RawMessage `json:"v"`
		F string          `json:"f"`
		P *struct {
			Body *struct {
				DataStream string `json:"dataStream"`
			} `json:"body"`
		} `json:"p"`
	}
	var wrapper struct {
		Sheet *struct {
			CellData map[string]map[string]minimalDiffCell `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(config, &wrapper); err != nil {
		return nil, false
	}
	if wrapper.Sheet == nil {
		return nil, false
	}
	if len(columns) == 0 || len(wrapper.Sheet.CellData) == 0 {
		return make(map[int]json.RawMessage), true
	}

	colKeys := make([]string, len(columns))
	for i, col := range columns {
		colKeys[i] = col.Key
	}

	result := make(map[int]json.RawMessage, len(wrapper.Sheet.CellData))
	for rowKeyStr, rowMap := range wrapper.Sheet.CellData {
		rowIdx, err := strconv.Atoi(rowKeyStr)
		if err != nil || rowIdx <= 0 || len(rowMap) == 0 {
			continue
		}
		rowData := make(map[string]json.RawMessage, len(rowMap))
		for colKeyStr, cell := range rowMap {
			colIdx, err := strconv.Atoi(colKeyStr)
			if err != nil || colIdx < 0 || colIdx >= len(colKeys) {
				continue
			}
			colKey := colKeys[colIdx]
			vTrim := bytes.TrimSpace(cell.V)
			if len(vTrim) > 0 && !bytes.Equal(vTrim, []byte("null")) && !bytes.Equal(vTrim, []byte(`""`)) {
				rowData[colKey] = vTrim
				continue
			}
			if formula := strings.TrimSpace(cell.F); formula != "" {
				if !strings.HasPrefix(formula, "=") {
					formula = "=" + formula
				}
				if encoded, encErr := json.Marshal(formula); encErr == nil {
					rowData[colKey] = encoded
				}
				continue
			}
			if cell.P != nil && cell.P.Body != nil {
				if text := strings.TrimRight(cell.P.Body.DataStream, "\r\n"); text != "" {
					if encoded, encErr := json.Marshal(text); encErr == nil {
						rowData[colKey] = encoded
					}
				}
			}
		}
		if len(rowData) > 0 {
			if encoded, err := marshalRawObjectMapSorted(rowData); err == nil {
				result[rowIdx-1] = encoded
			}
		}
	}
	return result, true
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
