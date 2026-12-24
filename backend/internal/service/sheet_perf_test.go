package service

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"
	"github.com/xuri/excelize/v2"
	"yaerp/internal/model"
	"yaerp/internal/repo"
)

func buildLargeSheetPerfFixture(numRows, numCols int, withProtections bool) (json.RawMessage, json.RawMessage) {
	columns := make([]sheetColumnPayload, numCols)
	for c := 0; c < numCols; c++ {
		colType := "text"
		switch c {
		case 3:
			colType = "number"
		case 4:
			colType = "currency"
		case 5:
			colType = "formula"
		}
		columns[c] = sheetColumnPayload{
			Key:   fmt.Sprintf("col_%d", c+1),
			Name:  fmt.Sprintf("列%d", c+1),
			Type:  colType,
			Width: 140,
		}
	}
	columnsJSON, _ := json.Marshal(columns)

	cellData := make(map[string]map[string]any, numRows+1)
	header := make(map[string]any, numCols)
	for c := 0; c < numCols; c++ {
		header[strconv.Itoa(c)] = map[string]any{"v": columns[c].Name, "t": 1, "s": "hdr"}
	}
	cellData["0"] = header

	longURLPrefix := "https://item.taobao.com/item.htm?spm=a21n57.1.hoverItem.3.7a12523cXyZ9876&ns=1&abbucket=14&utparam=%7B%22aplus_abtest%22%3A%22abcdef0123456789abcdef0123456789%22%2C%22scene%22%3A%22erp_procurement_sourcing_benchmark%22%7D&skuId=5544332211&id="
	for r := 1; r <= numRows; r++ {
		rowMap := make(map[string]any, numCols)
		rowMap["0"] = map[string]any{"v": fmt.Sprintf("SKU-%05d", r), "t": 1, "s": "s1"}
		rowMap["1"] = map[string]any{"v": fmt.Sprintf("工业伺服电机配件-%05d", r), "t": 1, "s": "s1"}
		url := fmt.Sprintf("%s%09d", longURLPrefix, 800000000+r)
		rowMap["2"] = map[string]any{
			"v": "淘宝采购链接",
			"t": 1,
			"p": map[string]any{
				"id": "d",
				"body": map[string]any{
					"dataStream": "淘宝采购链接\r\n",
					"customRanges": []any{
						map[string]any{
							"rangeId":    fmt.Sprintf("hl_%d", r),
							"rangeType":  0,
							"startIndex": 0,
							"endIndex":   5,
							"properties": map[string]any{"url": url},
						},
					},
				},
			},
		}
		rowMap["3"] = map[string]any{"v": r%50 + 1, "t": 2, "s": "num"}
		rowMap["4"] = map[string]any{"v": float64(r)*1.25 + 10, "t": 2, "s": "cny"}
		rowMap["5"] = map[string]any{"f": fmt.Sprintf("=D%d*E%d", r+1, r+1), "v": float64(r%50+1) * (float64(r)*1.25 + 10), "t": 2, "s": "cny"}
		for c := 6; c < numCols; c++ {
			rowMap[strconv.Itoa(c)] = map[string]any{"v": fmt.Sprintf("备注-%d-%d", r, c), "t": 1}
		}
		cellData[strconv.Itoa(r)] = rowMap
	}

	payload := map[string]any{
		"structureRevision": 7,
		"univerStyles": map[string]any{
			"hdr": map[string]any{"bl": 1, "bg": map[string]any{"rgb": "#E2E8F0"}},
			"s1":  map[string]any{"vt": 2},
			"num": map[string]any{"n": map[string]any{"pattern": "#,##0"}},
			"cny": map[string]any{"n": map[string]any{"pattern": "¥#,##0.00"}},
		},
		"univerSheetData": map[string]any{
			"id":          "sheet-bench",
			"name":        "压测明细",
			"rowCount":    numRows + 20,
			"columnCount": numCols,
			"cellData":    cellData,
		},
	}
	if withProtections {
		payload["protections"] = protectionMaps{
			Rows: map[string]protectionOwner{},
			Columns: map[string]protectionOwner{
				"col_5": {OwnerID: 1, OwnerName: "admin", Hidden: true, EditableUserIDs: []int64{99}},
				"col_6": {OwnerID: 1, OwnerName: "admin", HideFormula: true, EditableUserIDs: []int64{99}},
			},
			Cells: map[string]protectionOwner{},
		}
	}
	configJSON, _ := json.Marshal(payload)
	return configJSON, columnsJSON
}

func TestFastTopLevelConfigScannersMatchFullUnmarshal(t *testing.T) {
	// Include decoy "sheetState" and "protections" strings inside cellData
	// BEFORE the real top-level fields to ensure the top-level scanner never
	// confuses nested cell text with top-level config metadata.
	padding := fmt.Sprintf(`{"v":"decoy \"sheetState\":{\"locked\":{\"id\":99}} \"protections\":{\"columns\":{\"col_1\":{\"ownerId\":99,\"hidden\":true}}} %s"}`, bytes.Repeat([]byte("A"), 4096))
	withDecoyOnly := json.RawMessage(`{"univerSheetData":{"cellData":{"1":{"0":` + padding + `}}}}`)

	state, err := readSheetLifecycleState(withDecoyOnly)
	if err != nil {
		t.Fatalf("readSheetLifecycleState(decoy only) failed: %v", err)
	}
	if state.Locked != nil || state.Archived != nil || state.Hidden != nil {
		t.Fatalf("decoy nested sheetState leaked into top-level state: %+v", state)
	}
	prots, legacy, err := readSheetProtections(withDecoyOnly)
	if err != nil {
		t.Fatalf("readSheetProtections(decoy only) failed: %v", err)
	}
	if hasAnyProtection(prots) || len(legacy) > 0 {
		t.Fatalf("decoy nested protections leaked: %+v %+v", prots, legacy)
	}
	if configHasProtectionFields(withDecoyOnly) {
		t.Fatalf("decoy nested strings triggered configHasProtectionFields")
	}

	// Real top-level fields AFTER a large univerSheetData blob.
	withTopLevel := json.RawMessage(`{"univerSheetData":{"cellData":{"1":{"0":` + padding + `}}},"sheetState":{"locked":{"id":7,"name":"admin","at":"2026-12-24T00:00:00Z"}},"protections":{"columns":{"col_5":{"ownerId":7,"ownerName":"admin","hidden":true}}},"lockedCells":{"2:col_1":true},"structureRevision":42}`)
	state, err = readSheetLifecycleState(withTopLevel)
	if err != nil || state.Locked == nil || state.Locked.ID != 7 {
		t.Fatalf("failed to parse top-level sheetState after large blob: state=%+v err=%v", state, err)
	}
	prots, legacy, err = readSheetProtections(withTopLevel)
	if err != nil || !prots.Columns["col_5"].Hidden || !legacy["2:col_1"] {
		t.Fatalf("failed to parse top-level protections after large blob: prots=%+v legacy=%+v err=%v", prots, legacy, err)
	}
	if !configHasProtectionFields(withTopLevel) {
		t.Fatalf("expected configHasProtectionFields=true")
	}
	if rev := SheetStructureRevision(withTopLevel); rev != 42 {
		t.Fatalf("SheetStructureRevision() = %d, want 42", rev)
	}
}

func TestMaskUniverSheetConfigRawPreservesVisibleAndMasksHidden(t *testing.T) {
	cfg, colsJSON := buildLargeSheetPerfFixture(300, 8, true)
	colKeys, err := parseColumnKeys(colsJSON)
	if err != nil {
		t.Fatal(err)
	}
	prots, _, err := readSheetProtections(cfg)
	if err != nil {
		t.Fatal(err)
	}

	// Whitelisted user (99) must hit the zero-copy fast path.
	whitelisted, err := maskUniverSheetConfig(cfg, colKeys, prots, fullAccessMatrix(), 99, false, nil)
	if err != nil {
		t.Fatalf("whitelisted mask failed: %v", err)
	}
	if !bytes.Equal(whitelisted, cfg) {
		t.Fatalf("whitelisted user should receive identical raw config")
	}

	// Regular user (2): col_5 masked (style preserved), col_6 formula stripped (cached value kept), col_3 URL preserved.
	masked, err := maskUniverSheetConfig(cfg, colKeys, prots, fullAccessMatrix(), 2, false, nil)
	if err != nil {
		t.Fatalf("maskUniverSheetConfig failed: %v", err)
	}
	var parsed struct {
		Sheet struct {
			CellData map[string]map[string]map[string]any `json:"cellData"`
		} `json:"univerSheetData"`
	}
	if err := json.Unmarshal(masked, &parsed); err != nil {
		t.Fatal(err)
	}
	row10 := parsed.Sheet.CellData["10"]
	if row10["0"]["v"] != "SKU-00010" {
		t.Fatalf("visible SKU changed: %#v", row10["0"])
	}
	if row10["2"]["p"] == nil {
		t.Fatalf("hyperlink document lost on visible column")
	}
	if row10["4"]["v"] != hiddenCellPlaceholder || row10["4"]["s"] != "cny" {
		t.Fatalf("hidden column col_5 not masked properly: %#v", row10["4"])
	}
	if _, hasF := row10["5"]["f"]; hasF || row10["5"]["v"] == nil {
		t.Fatalf("hidden formula column col_6 leaked formula or lost value: %#v", row10["5"])
	}
}

func TestDeriveDiffAndChangedUniverCellsFastPath(t *testing.T) {
	cfg, colsJSON := buildLargeSheetPerfFixture(500, 8, false)
	patched, mutated, err := ApplyRawCellPatchesToConfig(cfg, map[string]map[string]json.RawMessage{
		"12":  {"0": json.RawMessage(`{"v":"SKU-EDITED","t":1,"s":"s1"}`)},
		"250": {"3": json.RawMessage(`{"v":777,"t":2,"s":"num"}`)},
		"499": {"1": json.RawMessage(`null`)},
	}, nil)
	if err != nil || !mutated {
		t.Fatalf("ApplyRawCellPatchesToConfig failed: mutated=%v err=%v", mutated, err)
	}

	diffs := deriveDiffCellUpdates(10, cfg, patched, colsJSON, colsJSON)
	if len(diffs) != 3 {
		t.Fatalf("deriveDiffCellUpdates returned %d diffs, want 3: %+v", len(diffs), diffs)
	}

	curChanged, nextChanged := changedUniverCells(cfg, patched)
	if len(curChanged) != 3 || len(nextChanged) != 3 {
		t.Fatalf("changedUniverCells returned %d/%d changes, want 3", len(curChanged), len(nextChanged))
	}

	// Merge concurrent edits when only row 11 (ws row 12) was locally edited:
	// row 249 (ws row 250) and row 498 (ws row 499) must revert to server values.
	merged, err := mergeConcurrentCellValues(cfg, patched, colsJSON, []model.CellUpdate{
		{SheetID: 10, Row: 11, Col: "col_1", Value: json.RawMessage(`"SKU-EDITED"`)},
	})
	if err != nil {
		t.Fatalf("mergeConcurrentCellValues failed: %v", err)
	}
	mergedDiffs := deriveDiffCellUpdates(10, cfg, merged, colsJSON, colsJSON)
	if len(mergedDiffs) != 1 || mergedDiffs[0].Row != 11 || mergedDiffs[0].Col != "col_1" {
		t.Fatalf("unexpected merged diffs: %+v", mergedDiffs)
	}
}

func TestSnapshotDataRowsRawMatchesLegacySnapshotDataRows(t *testing.T) {
	cfg, colsJSON := buildLargeSheetPerfFixture(200, 8, false)
	cols, err := parseSheetColumns(colsJSON)
	if err != nil {
		t.Fatal(err)
	}

	legacyRows, legacyOK := snapshotDataRows(cfg, cols)
	rawRows, rawOK := snapshotDataRowsRaw(cfg, cols)
	if !legacyOK || !rawOK {
		t.Fatalf("expected both ok=true, got legacy=%v raw=%v", legacyOK, rawOK)
	}
	if len(legacyRows) != len(rawRows) {
		t.Fatalf("row count mismatch: legacy=%d raw=%d", len(legacyRows), len(rawRows))
	}
	for _, r := range legacyRows {
		expected, _ := json.Marshal(r.Data)
		got, exists := rawRows[r.RowIndex-1]
		if !exists {
			t.Fatalf("missing row %d in snapshotDataRowsRaw", r.RowIndex-1)
		}
		if !jsonValuesEqual(expected, got) {
			t.Fatalf("row %d mismatch:\nwant: %s\ngot:  %s", r.RowIndex-1, expected, got)
		}
	}
}

func TestNormalizeSheetVersionSnapshotStructMatchesRawJSON(t *testing.T) {
	cfg, colsJSON := buildLargeSheetPerfFixture(100, 6, false)
	snap := model.SheetVersionSnapshot{
		SchemaVersion: 1,
		Sheet: model.SheetVersionSheetSnapshot{
			Name:      "采购明细",
			SortOrder: 1,
			Columns:   colsJSON,
			Frozen:    json.RawMessage(`{"row":1,"col":0}`),
			Config:    cfg,
		},
		Rows: []model.SheetVersionRowSnapshot{
			{RowIndex: 2, Data: json.RawMessage(`{"col_2":"b","col_1":"a"}`)},
			{RowIndex: 0, Data: json.RawMessage(`{"col_1":1}`)},
		},
	}
	raw, err := json.Marshal(snap)
	if err != nil {
		t.Fatal(err)
	}

	normFromRaw, _, sumFromRaw, err := normalizeSheetVersionSnapshot(raw)
	if err != nil {
		t.Fatalf("normalizeSheetVersionSnapshot failed: %v", err)
	}
	snapCopy := snap
	snapCopy.Rows = append([]model.SheetVersionRowSnapshot(nil), snap.Rows...)
	normFromStruct, _, sumFromStruct, err := normalizeSheetVersionSnapshotStruct(&snapCopy)
	if err != nil {
		t.Fatalf("normalizeSheetVersionSnapshotStruct failed: %v", err)
	}
	if sumFromRaw != sumFromStruct || !bytes.Equal(normFromRaw, normFromStruct) {
		t.Fatalf("checksum/bytes mismatch: raw=%s struct=%s", sumFromRaw, sumFromStruct)
	}
}

func TestSheetHistoryQueuePreservesStrictFIFOOrder(t *testing.T) {
	svc := &SheetHistoryService{}
	var mu sync.Mutex
	order := make([]int, 0, 50)
	for i := 0; i < 50; i++ {
		val := i
		svc.enqueueSheetJob(773, func() {
			mu.Lock()
			order = append(order, val)
			mu.Unlock()
		})
	}
	svc.waitSheetJobs(773)
	if len(order) != 50 {
		t.Fatalf("executed %d jobs, want 50", len(order))
	}
	for i, got := range order {
		if got != i {
			t.Fatalf("out-of-order execution at %d: got %d", i, got)
		}
	}
}

func TestSheetHistoryQueueRecoversFromPanicWithoutDeadlock(t *testing.T) {
	svc := &SheetHistoryService{}
	var mu sync.Mutex
	ran := make([]int, 0, 4)

	svc.enqueueSheetJob(881, func() {
		mu.Lock()
		ran = append(ran, 1)
		mu.Unlock()
	})
	svc.enqueueSheetJob(881, func() {
		panic("simulated history panic")
	})
	svc.enqueueSheetJob(881, func() {
		mu.Lock()
		ran = append(ran, 3)
		mu.Unlock()
	})

	done := make(chan struct{})
	go func() {
		svc.waitSheetJobs(881)
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(3 * time.Second):
		t.Fatal("waitSheetJobs deadlocked after worker panic")
	}

	// Queue must remain reusable after a recovered panic.
	svc.enqueueSheetJob(881, func() {
		mu.Lock()
		ran = append(ran, 4)
		mu.Unlock()
	})
	svc.waitSheetJobs(881)

	mu.Lock()
	defer mu.Unlock()
	if len(ran) != 3 || ran[0] != 1 || ran[1] != 3 || ran[2] != 4 {
		t.Fatalf("executed jobs after panic = %v, want [1 3 4]", ran)
	}
}

func TestSheetHistoryQueueCoalescesBurstAndCapsBacklog(t *testing.T) {
	t.Run("same-user rapid burst coalesces into single transition", func(t *testing.T) {
		var mu sync.Mutex
		recorded := make([]*pendingSheetTransition, 0)
		svc := &SheetHistoryService{
			transitionRunner: func(tr *pendingSheetTransition) error {
				mu.Lock()
				recorded = append(recorded, tr)
				mu.Unlock()
				return nil
			},
		}

		started := make(chan struct{})
		release := make(chan struct{})
		svc.enqueueSheetJob(901, func() {
			close(started)
			<-release
		})
		<-started

		for i := 0; i < 20; i++ {
			before := &model.Sheet{ID: 901, Name: "Sheet1", Config: json.RawMessage(fmt.Sprintf(`{"rev":%d}`, i))}
			after := &model.Sheet{ID: 901, Name: "Sheet1", Config: json.RawMessage(fmt.Sprintf(`{"rev":%d}`, i+1))}
			svc.recordSheetTransitionAsync(10, before, after, "web", "sheet.update", fmt.Sprintf("save %d", i+1), true)
		}
		close(release)
		svc.waitSheetJobs(901)

		mu.Lock()
		defer mu.Unlock()
		if len(recorded) != 1 {
			t.Fatalf("expected 1 coalesced transition, got %d", len(recorded))
		}
		if string(recorded[0].beforeSnap.Config) != `{"rev":0}` {
			t.Fatalf("coalesced beforeSnap = %s, want {\"rev\":0}", recorded[0].beforeSnap.Config)
		}
		if string(recorded[0].afterSnap.Config) != `{"rev":20}` {
			t.Fatalf("coalesced afterSnap = %s, want {\"rev\":20}", recorded[0].afterSnap.Config)
		}
		if recorded[0].summary != "save 20" {
			t.Fatalf("coalesced summary = %q, want %q", recorded[0].summary, "save 20")
		}
	})

	t.Run("multi-user burst caps queued transitions and preserves end state", func(t *testing.T) {
		var mu sync.Mutex
		recorded := make([]*pendingSheetTransition, 0)
		svc := &SheetHistoryService{
			transitionRunner: func(tr *pendingSheetTransition) error {
				mu.Lock()
				recorded = append(recorded, tr)
				mu.Unlock()
				return nil
			},
		}

		started := make(chan struct{})
		release := make(chan struct{})
		svc.enqueueSheetJob(902, func() {
			close(started)
			<-release
		})
		<-started

		for i := 0; i < 15; i++ {
			before := &model.Sheet{ID: 902, Name: "Sheet1", Config: json.RawMessage(fmt.Sprintf(`{"rev":%d}`, i))}
			after := &model.Sheet{ID: 902, Name: "Sheet1", Config: json.RawMessage(fmt.Sprintf(`{"rev":%d}`, i+1))}
			// Distinct user IDs prevent same-user coalescing so the backlog cap is exercised.
			svc.recordSheetTransitionAsync(int64(100+i), before, after, "web", "sheet.update", fmt.Sprintf("u%d", i+1), true)
		}
		close(release)
		svc.waitSheetJobs(902)

		mu.Lock()
		defer mu.Unlock()
		if len(recorded) != maxPendingSheetHistoryTransitions {
			t.Fatalf("expected %d capped transitions, got %d", maxPendingSheetHistoryTransitions, len(recorded))
		}
		if string(recorded[0].beforeSnap.Config) != `{"rev":0}` {
			t.Fatalf("first beforeSnap = %s, want {\"rev\":0}", recorded[0].beforeSnap.Config)
		}
		last := recorded[len(recorded)-1]
		if string(last.afterSnap.Config) != `{"rev":15}` {
			t.Fatalf("last afterSnap = %s, want {\"rev\":15}", last.afterSnap.Config)
		}
		// Ensure the state chain stays continuous across capped transitions.
		for i := 1; i < len(recorded); i++ {
			if !bytes.Equal(recorded[i-1].afterSnap.Config, recorded[i].beforeSnap.Config) {
				t.Fatalf("discontinuity between transition %d (%s) and %d (%s)", i-1, recorded[i-1].afterSnap.Config, i, recorded[i].beforeSnap.Config)
			}
		}
	})
}

func TestListWorkbooksFastPathLifecycleAndPermissions(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	sheetRepo := repo.NewSheetRepo(db)
	permRepo := repo.NewPermissionRepo(db)
	userRepo := repo.NewUserRepo(db)
	folderRepo := repo.NewFolderRepo(db)
	deptRepo := repo.NewDepartmentRepo(db)

	permSvc := NewPermissionService(permRepo, userRepo, sheetRepo, folderRepo, deptRepo)
	sheetSvc := NewSheetService(sheetRepo, permSvc, nil)

	const userID int64 = 42
	now := time.Now()

	// 1. IsAdmin(userID) -> GetUserRoles
	roleRows := func() *sqlmock.Rows {
		return sqlmock.NewRows([]string{"id", "name", "code", "description", "created_at"}).
			AddRow(int64(2), "员工", "employee", "", now)
	}
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code, r\.description, r\.created_at`).
		WithArgs(userID).
		WillReturnRows(roleRows())

	// 2. ListAllActiveWorkbooks(10000):
	//   101: HIDDEN workbook in shared folder 50   -> MUST NOT leak
	//   102: PUBLIC root workbook (other owner)    -> MUST be visible
	//   103: Visible workbook in shared folder 50  -> MUST be visible (fast path, no GetSearchSheets)
	//   104: Private root workbook (other owner)   -> MUST be hidden (fast path, no GetSearchSheets)
	//   105: Owned visible root workbook           -> MUST be visible
	//   106: Visible workbook in unshared folder 60 -> MUST be hidden (fast path, no GetSearchSheets)
	hiddenMeta := []byte(`{"workbookState":{"hidden":{"id":1,"name":"admin","at":"2026-01-01T00:00:00Z"}}}`)
	publicMeta := []byte(`{"workbookState":{"public":{"id":1,"name":"admin","at":"2026-01-01T00:00:00Z"}}}`)
	emptyMeta := []byte(`{}`)
	wbCols := []string{"id", "name", "description", "owner_id", "username", "folder_id", "metadata", "is_template", "status", "created_at", "updated_at"}
	mock.ExpectQuery(`SELECT w\.id, w\.name, w\.description, w\.owner_id, u\.username, w\.folder_id, w\.metadata, w\.is_template, w\.status, w\.created_at, w\.updated_at\s+FROM workbooks w`).
		WithArgs(10000).
		WillReturnRows(sqlmock.NewRows(wbCols).
			AddRow(int64(101), "Hidden In Shared Folder", nil, int64(99), "boss", int64(50), hiddenMeta, false, 1, now, now).
			AddRow(int64(102), "Public Root Workbook", nil, int64(99), "boss", nil, publicMeta, false, 1, now, now).
			AddRow(int64(103), "Shared Folder Workbook", nil, int64(99), "boss", int64(50), emptyMeta, false, 1, now, now).
			AddRow(int64(104), "Private Root Workbook", nil, int64(99), "boss", nil, emptyMeta, false, 1, now, now).
			AddRow(int64(105), "Owned Workbook", nil, userID, "alice", nil, emptyMeta, false, 1, now, now).
			AddRow(int64(106), "Unshared Folder Workbook", nil, int64(99), "boss", int64(60), emptyMeta, false, 1, now, now))

	// 3. Scope pre-filter: GetUserRoles (cached for rest of scope), GetUserDepartmentIDs, GetCandidateWorkbookIDsForUser
	mock.ExpectQuery(`SELECT r\.id, r\.name, r\.code, r\.description, r\.created_at`).
		WithArgs(userID).
		WillReturnRows(roleRows())
	mock.ExpectQuery(`SELECT department_id FROM department_members`).
		WithArgs(userID).
		WillReturnRows(sqlmock.NewRows([]string{"department_id"}).AddRow(int64(10)))
	mock.ExpectQuery(`SELECT DISTINCT s\.workbook_id\s+FROM sheets s`).
		WithArgs(userID, sqlmock.AnyArg(), sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"workbook_id"}))

	// 4. Workbook 101 is hidden -> skipped immediately (no folder/sheet queries).
	// 5. Workbook 102 is public -> CanViewWorkbook returns true without folder/sheet queries.
	// 6. Workbook 103 in folder 50 -> HasFolderViewAccess(50):
	folderCols := []string{"id", "name", "parent_id", "owner_id", "username", "created_at", "updated_at"}
	mock.ExpectQuery(`WITH RECURSIVE chain AS`).
		WithArgs(int64(50)).
		WillReturnRows(sqlmock.NewRows(folderCols).
			AddRow(int64(50), "Shared Team Folder", nil, int64(99), "boss", now, now))
	mock.ExpectQuery(`SELECT DISTINCT folder_id FROM folder_visibility`).
		WithArgs(sqlmock.AnyArg()).
		WillReturnRows(sqlmock.NewRows([]string{"folder_id"}).AddRow(int64(50)))
	mock.ExpectQuery(`SELECT access_level FROM folder_shares`).
		WithArgs(int64(50), userID).
		WillReturnRows(sqlmock.NewRows([]string{"access_level"}))

	// 7. Workbook 104 private root -> skipped immediately (no folder/sheet queries).
	// 8. Workbook 105 owned -> CanViewWorkbook returns true without folder/sheet queries.
	// 9. Workbook 106 in unshared folder 60 -> HasFolderViewAccess(60) (visibleFolderIDs cached!):
	mock.ExpectQuery(`WITH RECURSIVE chain AS`).
		WithArgs(int64(60)).
		WillReturnRows(sqlmock.NewRows(folderCols).
			AddRow(int64(60), "Secret Folder", nil, int64(99), "boss", now, now))
	mock.ExpectQuery(`SELECT access_level FROM folder_shares`).
		WithArgs(int64(60), userID).
		WillReturnRows(sqlmock.NewRows([]string{"access_level"}))

	got, total, err := sheetSvc.ListWorkbooks(userID, 1, 50)
	if err != nil {
		t.Fatalf("ListWorkbooks failed: %v", err)
	}
	if total != 3 || len(got) != 3 {
		t.Fatalf("got %d workbooks (total=%d), want 3: %+v", len(got), total, got)
	}
	wantIDs := []int64{102, 103, 105}
	for i, wantID := range wantIDs {
		if got[i].ID != wantID {
			t.Fatalf("workbooks[%d].ID = %d, want %d (full list: %+v)", i, got[i].ID, wantID, got)
		}
	}
	if !got[0].IsPublic {
		t.Fatalf("public root workbook 102 expected IsPublic=true")
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unexpected or missing SQL queries: %v", err)
	}
}

func TestExtractSheetImportHyperlinksFromXLSXZip(t *testing.T) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := f.GetSheetName(0)

	_ = f.SetCellValue(sheet, "A1", "型号")
	_ = f.SetCellValue(sheet, "B1", "采购链接")
	const rows = 1000
	for r := 2; r <= rows+1; r++ {
		_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", r), fmt.Sprintf("SKU-%04d", r-1))
		cell := fmt.Sprintf("B%d", r)
		_ = f.SetCellValue(sheet, cell, "淘宝链接")
		url := fmt.Sprintf("https://item.taobao.com/item.htm?id=%d&spm=a21n57.1.hoverItem.3&skuId=%d", 900000+r, r*17)
		_ = f.SetCellHyperLink(sheet, cell, url, "External")
	}

	var buf bytes.Buffer
	if err := f.Write(&buf); err != nil {
		t.Fatalf("write xlsx: %v", err)
	}
	rawZip := buf.Bytes()

	links, ok := extractSheetImportHyperlinks(rawZip, sheet)
	if !ok {
		t.Fatalf("expected extractSheetImportHyperlinks ok=true")
	}
	if len(links) != rows {
		t.Fatalf("extracted %d hyperlinks, want %d", len(links), rows)
	}
	wantLast := fmt.Sprintf("https://item.taobao.com/item.htm?id=%d&spm=a21n57.1.hoverItem.3&skuId=%d", 900000+rows+1, (rows+1)*17)
	if got := links[fmt.Sprintf("B%d", rows+1)]; got != wantLast {
		t.Fatalf("last hyperlink = %q, want %q", got, wantLast)
	}

	snap, err := buildWorkbookImportSheetSnapshotWithOptions(f, sheet, 0, workbookImportOptions{RawData: rawZip})
	if err != nil {
		t.Fatalf("buildWorkbookImportSheetSnapshotWithOptions failed: %v", err)
	}
	lastCell := snap.Worksheet.CellData[strconv.Itoa(rows)]["1"]
	hl := extractRichTextHyperlink(lastCell.P)
	if hl == nil || hl.URL != wantLast {
		t.Fatalf("imported hyperlink mismatch: %+v", hl)
	}
}

func TestSplitJSONObjectRawAndMarshalRawObjectMapEdgeCases(t *testing.T) {
	raw := []byte(` { "plain" : 123 , "escaped\"key" : {"nested":"a}b{c\"d\\e"}, "arr":[1,{"k":"]"}], "empty":{}, "中文键":"值&<>" } `)
	m, ok := splitJSONObjectRaw(raw)
	if !ok {
		t.Fatalf("splitJSONObjectRaw failed on valid object")
	}
	if len(m) != 5 {
		t.Fatalf("expected 5 keys, got %d: %#v", len(m), m)
	}
	if string(m["plain"]) != "123" || string(m[`escaped"key`]) != `{"nested":"a}b{c\"d\\e"}` || string(m["中文键"]) != `"值&<>"` {
		t.Fatalf("unexpected split values: %#v", m)
	}
	remarshaled, err := marshalRawObjectMapSorted(m)
	if err != nil {
		t.Fatalf("marshalRawObjectMapSorted failed: %v", err)
	}
	if !json.Valid(remarshaled) {
		t.Fatalf("remarshaled invalid JSON: %s", remarshaled)
	}
	var wantVal, gotVal any
	_ = json.Unmarshal(raw, &wantVal)
	_ = json.Unmarshal(remarshaled, &gotVal)
	wantBytes, _ := json.Marshal(wantVal)
	gotBytes, _ := json.Marshal(gotVal)
	if !bytes.Equal(wantBytes, gotBytes) {
		t.Fatalf("semantic mismatch:\nwant: %s\ngot:  %s", wantBytes, gotBytes)
	}

	// Malformed inputs must return ok=false so callers fall back cleanly.
	for _, bad := range []string{``, `[]`, `{`, `{"a":1`, `{"a":1} trailing`, `{"a":1,}`} {
		if _, ok := splitJSONObjectRaw([]byte(bad)); ok {
			t.Fatalf("expected ok=false for malformed input %q", bad)
		}
	}
}

func TestSheetExportStyleFastCachePreservesStyles(t *testing.T) {
	cfg, colsJSON := buildLargeSheetPerfFixture(500, 8, false)
	cols, _ := parseSheetColumns(colsJSON)
	styles, _ := extractUniverStyleMap(cfg)

	svc := &SheetService{}
	file := excelize.NewFile()
	defer func() { _ = file.Close() }()
	sheetName := file.GetSheetName(0)

	_, _, ok, err := svc.writeSheetExportSnapshot(file, sheetName, fullAccessMatrix(), styles, cfg, cols)
	if err != nil || !ok {
		t.Fatalf("writeSheetExportSnapshot failed: ok=%v err=%v", ok, err)
	}
	val, err := file.GetCellValue(sheetName, "A2")
	if err != nil || val != "SKU-00001" {
		t.Fatalf("exported A2 = %q err=%v", val, err)
	}
	hasLink, target, err := file.GetCellHyperLink(sheetName, "C2")
	if err != nil || !hasLink || target == "" {
		t.Fatalf("exported C2 hyperlink missing: has=%v target=%q err=%v", hasLink, target, err)
	}
	styleID, err := file.GetCellStyle(sheetName, "E2")
	if err != nil || styleID == 0 {
		t.Fatalf("expected non-zero style on E2, got %d err=%v", styleID, err)
	}
}

// ---------------------------------------------------------------------------
// Benchmarks (5,000-row realistic long-URL spreadsheets)
// ---------------------------------------------------------------------------

func BenchmarkSheetPerf_ReadLifecycleAndProtections_5000Rows(b *testing.B) {
	cfg, _ := buildLargeSheetPerfFixture(5000, 12, false)
	b.Run("OptimizedFastScanner", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, err := readSheetLifecycleState(cfg); err != nil {
				b.Fatal(err)
			}
			if _, _, err := readSheetProtections(cfg); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("LegacyFullUnmarshal", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			var meta struct {
				State       json.RawMessage `json:"sheetState"`
				Protections json.RawMessage `json:"protections"`
				LockedCells json.RawMessage `json:"lockedCells"`
			}
			if err := json.Unmarshal(cfg, &meta); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func BenchmarkSheetPerf_ApplyRawCellPatches_5000Rows(b *testing.B) {
	cfg, _ := buildLargeSheetPerfFixture(5000, 12, false)
	singlePatch := map[string]map[string]json.RawMessage{
		"2500": {"0": json.RawMessage(`{"v":"SKU-UPDATED","t":1,"s":"s1"}`)},
	}
	bulkPatch := make(map[string]map[string]json.RawMessage, 200)
	for r := 1; r <= 200; r++ {
		row := make(map[string]json.RawMessage, 10)
		for c := 0; c < 10; c++ {
			row[strconv.Itoa(c)] = json.RawMessage(fmt.Sprintf(`{"v":"bulk-%d-%d","t":1}`, r, c))
		}
		bulkPatch[strconv.Itoa(r)] = row
	}

	b.Run("SingleCellPatch", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, _, err := ApplyRawCellPatchesToConfig(cfg, singlePatch, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("Bulk2000CellsPatch", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, _, err := ApplyRawCellPatchesToConfig(cfg, bulkPatch, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func BenchmarkSheetPerf_MaskUniverSheetConfig_5000Rows(b *testing.B) {
	cfg, colsJSON := buildLargeSheetPerfFixture(5000, 12, true)
	colKeys, _ := parseColumnKeys(colsJSON)
	prots, _, _ := readSheetProtections(cfg)
	matrix := fullAccessMatrix()

	b.Run("OptimizedRawJSON_RestrictedUser", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, err := maskUniverSheetConfig(cfg, colKeys, prots, matrix, 2, false, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("OptimizedRawJSON_WhitelistedUser", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, err := maskUniverSheetConfig(cfg, colKeys, prots, matrix, 99, false, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("LegacyMapInterface_RestrictedUser", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, err := maskUniverSheetConfigFallback(cfg, colKeys, prots, matrix, 2, nil); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func BenchmarkSheetPerf_DeriveDiffAndMerge_5000Rows(b *testing.B) {
	cfg, colsJSON := buildLargeSheetPerfFixture(5000, 12, false)
	patched, _, _ := ApplyRawCellPatchesToConfig(cfg, map[string]map[string]json.RawMessage{
		"2500": {"0": json.RawMessage(`{"v":"SKU-UPDATED","t":1,"s":"s1"}`)},
	}, nil)
	localChanges := []model.CellUpdate{{SheetID: 1, Row: 2499, Col: "col_1", Value: json.RawMessage(`"SKU-UPDATED"`)}}

	b.Run("DeriveDiffCellUpdates", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			diffs := deriveDiffCellUpdates(1, cfg, patched, colsJSON, colsJSON)
			if len(diffs) != 1 {
				b.Fatalf("got %d diffs", len(diffs))
			}
		}
	})
	b.Run("ChangedUniverCells", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			c1, _ := changedUniverCells(cfg, patched)
			if len(c1) != 1 {
				b.Fatalf("got %d changed", len(c1))
			}
		}
	})
	b.Run("MergeConcurrentCellValues", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			if _, err := mergeConcurrentCellValues(cfg, patched, colsJSON, localChanges); err != nil {
				b.Fatal(err)
			}
		}
	})
}

func BenchmarkSheetPerf_VersionDiffRows_5000Rows(b *testing.B) {
	cfg, colsJSON := buildLargeSheetPerfFixture(5000, 12, false)
	cols, _ := parseSheetColumns(colsJSON)

	b.Run("OptimizedSnapshotDataRowsRaw", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			rows, ok := snapshotDataRowsRaw(cfg, cols)
			if !ok || len(rows) != 5000 {
				b.Fatalf("got ok=%v len=%d", ok, len(rows))
			}
		}
	})
	b.Run("LegacySnapshotDataRows", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			rows, ok := snapshotDataRows(cfg, cols)
			if !ok || len(rows) != 5000 {
				b.Fatalf("got ok=%v len=%d", ok, len(rows))
			}
		}
	})
}

func BenchmarkSheetPerf_ImportXLSXHyperlinks_2000Rows(b *testing.B) {
	f := excelize.NewFile()
	defer func() { _ = f.Close() }()
	sheet := f.GetSheetName(0)
	_ = f.SetCellValue(sheet, "A1", "型号")
	_ = f.SetCellValue(sheet, "B1", "品名")
	_ = f.SetCellValue(sheet, "C1", "淘宝链接")
	_ = f.SetCellValue(sheet, "D1", "单价")
	for r := 2; r <= 2001; r++ {
		_ = f.SetCellValue(sheet, fmt.Sprintf("A%d", r), fmt.Sprintf("SKU-%05d", r-1))
		_ = f.SetCellValue(sheet, fmt.Sprintf("B%d", r), fmt.Sprintf("产品-%05d", r-1))
		cell := fmt.Sprintf("C%d", r)
		_ = f.SetCellValue(sheet, cell, "链接")
		_ = f.SetCellHyperLink(sheet, cell, fmt.Sprintf("https://item.taobao.com/item.htm?id=%d&spm=a21n57", 700000+r), "External")
		_ = f.SetCellValue(sheet, fmt.Sprintf("D%d", r), float64(r)*1.5)
	}
	var buf bytes.Buffer
	_ = f.Write(&buf)
	rawZip := buf.Bytes()

	b.Run("OptimizedPreIndexedHyperlinks", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			snap, err := buildWorkbookImportSheetSnapshotWithOptions(f, sheet, 0, workbookImportOptions{RawData: rawZip})
			if err != nil || snap.RowCount != 2001 {
				b.Fatalf("err=%v rows=%d", err, snap.RowCount)
			}
		}
	})
	b.Run("LegacyPerCellGetCellHyperLink", func(b *testing.B) {
		b.ReportAllocs()
		for i := 0; i < b.N; i++ {
			snap, err := buildWorkbookImportSheetSnapshotWithOptions(f, sheet, 0, workbookImportOptions{})
			if err != nil || snap.RowCount != 2001 {
				b.Fatalf("err=%v rows=%d", err, snap.RowCount)
			}
		}
	})
}

func BenchmarkSheetPerf_ExportXLSX_3000Rows(b *testing.B) {
	cfg, colsJSON := buildLargeSheetPerfFixture(3000, 10, false)
	cols, _ := parseSheetColumns(colsJSON)
	styles, _ := extractUniverStyleMap(cfg)
	svc := &SheetService{}

	b.ReportAllocs()
	b.ResetTimer()
	for i := 0; i < b.N; i++ {
		file := excelize.NewFile()
		_, _, ok, err := svc.writeSheetExportSnapshot(file, file.GetSheetName(0), fullAccessMatrix(), styles, cfg, cols)
		_ = file.Close()
		if err != nil || !ok {
			b.Fatalf("export failed: ok=%v err=%v", ok, err)
		}
	}
}
