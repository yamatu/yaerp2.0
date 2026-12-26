package service

import (
	"database/sql"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"github.com/DATA-DOG/go-sqlmock"

	"yaerp/internal/model"
	"yaerp/internal/repo"
)

func TestAddItemImageSyncsIntoInspectionPhotos(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := repo.NewTradeRepo(db)
	dirID := int64(42)

	mock.ExpectBegin()
	mock.ExpectExec(`INSERT INTO trade_item_images\(order_id,order_item_id,attachment_id,uploaded_by,created_at\)`).
		WithArgs(int64(10), int64(101), int64(9001), int64(7)).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectExec(`INSERT INTO trade_inspection_photos\(order_id,order_item_id,attachment_id,gallery_directory_id,note,photo_category,uploaded_by,created_at\)`).
		WithArgs(int64(10), int64(101), int64(9001), int64(7), &dirID, "").
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectCommit()

	if err := r.AddItemImageAndSyncInspection(10, 101, 9001, 7, &dirID, ""); err != nil {
		t.Fatalf("AddItemImageAndSyncInspection failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestCreateInspectionPhotoProductSyncsIntoItemImages(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := repo.NewTradeRepo(db)
	now := time.Now().UTC().Truncate(time.Second)
	itemID := int64(201)
	dirID := int64(88)
	photo := &model.TradeInspectionPhoto{
		OrderID:            20,
		OrderItemID:        &itemID,
		AttachmentID:       9101,
		GalleryDirectoryID: &dirID,
		Note:               "铭牌实拍",
		PhotoCategory:      model.TradePhotoCategoryProduct,
		UploadedBy:         5,
	}

	mock.ExpectBegin()
	mock.ExpectQuery(`INSERT INTO trade_inspection_photos\(`).
		WithArgs(int64(20), &itemID, int64(9101), &dirID, "铭牌实拍", "product", int64(5)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(501), now))
	mock.ExpectExec(`INSERT INTO trade_item_images\(order_id,order_item_id,attachment_id,uploaded_by,created_at\)`).
		WithArgs(int64(20), int64(201), int64(9101), int64(5)).
		WillReturnResult(sqlmock.NewResult(1, 1))
	mock.ExpectCommit()

	if err := r.CreateInspectionPhoto(photo); err != nil {
		t.Fatalf("CreateInspectionPhoto failed: %v", err)
	}
	if photo.ID != 501 || photo.PhotoCategory != model.TradePhotoCategoryProduct {
		t.Fatalf("unexpected photo after create: %+v", photo)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestCreateInspectionPhotoPackingDoesNotPolluteItemImages(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := repo.NewTradeRepo(db)
	now := time.Now().UTC().Truncate(time.Second)
	itemID := int64(201)
	photo := &model.TradeInspectionPhoto{
		OrderID:       20,
		OrderItemID:   &itemID,
		AttachmentID:  9202,
		Note:          "封箱外箱图",
		PhotoCategory: model.TradePhotoCategoryPacking,
		UploadedBy:    5,
	}

	// Strictly expect NO INSERT INTO trade_item_images when photo_category == 'packing'.
	mock.ExpectBegin()
	mock.ExpectQuery(`INSERT INTO trade_inspection_photos\(`).
		WithArgs(int64(20), &itemID, int64(9202), (*int64)(nil), "封箱外箱图", "packing", int64(5)).
		WillReturnRows(sqlmock.NewRows([]string{"id", "created_at"}).AddRow(int64(502), now))
	mock.ExpectCommit()

	if err := r.CreateInspectionPhoto(photo); err != nil {
		t.Fatalf("CreateInspectionPhoto packing failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestResolveInspectionPhotoTargetItemID(t *testing.T) {
	explicit := int64(302)
	singleActiveItems := []model.TradeOrderItem{
		{ID: 301, SKU: "3HAC021800-003", Quantity: 1},
		{ID: 302, SKU: "CANCELLED-SKU", Quantity: 2, CancelledQuantity: 2, CancelSettlement: model.TradeShortageSettlementRefunded},
	}
	multiActiveItems := []model.TradeOrderItem{
		{ID: 301, SKU: "SKU-A", Quantity: 1},
		{ID: 302, SKU: "SKU-B", Quantity: 2},
	}

	// 1. Product photo with omitted itemID on single-active-item order auto-binds to that item.
	got := resolveInspectionPhotoTargetItemID(singleActiveItems, nil, model.TradePhotoCategoryProduct)
	if got == nil || *got != 301 {
		t.Fatalf("expected auto-bound item 301, got %v", got)
	}

	// 2. Packing photo with omitted itemID MUST NOT auto-bind to single item.
	gotPacking := resolveInspectionPhotoTargetItemID(singleActiveItems, nil, model.TradePhotoCategoryPacking)
	if gotPacking != nil {
		t.Fatalf("packing photo must not auto-bind to item, got %d", *gotPacking)
	}

	// 3. Multi-active-item order with omitted itemID stays nil (does not guess).
	gotMulti := resolveInspectionPhotoTargetItemID(multiActiveItems, nil, model.TradePhotoCategoryProduct)
	if gotMulti != nil {
		t.Fatalf("multi-item order with omitted itemID should stay nil, got %d", *gotMulti)
	}

	// 4. Explicit itemID is always preserved.
	gotExplicit := resolveInspectionPhotoTargetItemID(multiActiveItems, &explicit, model.TradePhotoCategoryProduct)
	if gotExplicit == nil || *gotExplicit != 302 {
		t.Fatalf("expected explicit item 302, got %v", gotExplicit)
	}
}

func TestDeleteItemImageBidirectionalSyncAndPackingProtection(t *testing.T) {
	t.Run("deletes mirrored non-packing inspection photo when last item reference removed", func(t *testing.T) {
		db, mock, err := sqlmock.New()
		if err != nil {
			t.Fatalf("sqlmock.New: %v", err)
		}
		defer db.Close()

		r := repo.NewTradeRepo(db)
		mock.ExpectBegin()
		mock.ExpectQuery(`DELETE FROM trade_item_images WHERE id=\$1 AND order_id=\$2 AND order_item_id=\$3 RETURNING attachment_id`).
			WithArgs(int64(77), int64(10), int64(101)).
			WillReturnRows(sqlmock.NewRows([]string{"attachment_id"}).AddRow(int64(9001)))
		mock.ExpectQuery(`SELECT order_item_id FROM trade_item_images WHERE order_id=\$1 AND attachment_id=\$2`).
			WithArgs(int64(10), int64(9001)).
			WillReturnError(sql.ErrNoRows)
		mock.ExpectExec(`DELETE FROM trade_inspection_photos\s+WHERE order_id=\$1 AND attachment_id=\$2 AND COALESCE\(photo_category, 'product'\) <> 'packing'`).
			WithArgs(int64(10), int64(9001)).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()

		deleted, err := r.DeleteItemImage(10, 101, 77)
		if err != nil || !deleted {
			t.Fatalf("expected deleted=true, err=nil; got deleted=%v err=%v", deleted, err)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})

	t.Run("repoints inspection photo when another item in the same order still uses attachment", func(t *testing.T) {
		db, mock, err := sqlmock.New()
		if err != nil {
			t.Fatalf("sqlmock.New: %v", err)
		}
		defer db.Close()

		r := repo.NewTradeRepo(db)
		mock.ExpectBegin()
		mock.ExpectQuery(`DELETE FROM trade_item_images WHERE id=\$1 AND order_id=\$2 AND order_item_id=\$3 RETURNING attachment_id`).
			WithArgs(int64(77), int64(10), int64(101)).
			WillReturnRows(sqlmock.NewRows([]string{"attachment_id"}).AddRow(int64(9001)))
		mock.ExpectQuery(`SELECT order_item_id FROM trade_item_images WHERE order_id=\$1 AND attachment_id=\$2`).
			WithArgs(int64(10), int64(9001)).
			WillReturnRows(sqlmock.NewRows([]string{"order_item_id"}).AddRow(int64(102)))
		mock.ExpectExec(`UPDATE trade_inspection_photos\s+SET order_item_id=\$3`).
			WithArgs(int64(10), int64(9001), int64(102), int64(101)).
			WillReturnResult(sqlmock.NewResult(0, 1))
		mock.ExpectCommit()

		deleted, err := r.DeleteItemImage(10, 101, 77)
		if err != nil || !deleted {
			t.Fatalf("expected deleted=true, err=nil; got deleted=%v err=%v", deleted, err)
		}
		if err := mock.ExpectationsWereMet(); err != nil {
			t.Fatalf("unmet expectations: %v", err)
		}
	})
}

func TestDeleteInspectionPhotoBidirectionalSyncRemovesItemImages(t *testing.T) {
	db, mock, err := sqlmock.New()
	if err != nil {
		t.Fatalf("sqlmock.New: %v", err)
	}
	defer db.Close()

	r := repo.NewTradeRepo(db)
	mock.ExpectBegin()
	mock.ExpectQuery(`DELETE FROM trade_inspection_photos WHERE id=\$1 AND order_id=\$2 RETURNING attachment_id`).
		WithArgs(int64(501), int64(10)).
		WillReturnRows(sqlmock.NewRows([]string{"attachment_id"}).AddRow(int64(9001)))
	mock.ExpectExec(`DELETE FROM trade_item_images WHERE order_id=\$1 AND attachment_id=\$2`).
		WithArgs(int64(10), int64(9001)).
		WillReturnResult(sqlmock.NewResult(0, 1))
	mock.ExpectCommit()

	if err := r.DeleteInspectionPhoto(10, 501); err != nil {
		t.Fatalf("DeleteInspectionPhoto failed: %v", err)
	}
	if err := mock.ExpectationsWereMet(); err != nil {
		t.Fatalf("unmet expectations: %v", err)
	}
}

func TestInspectionStageBlockerCountsBothInspectionAndItemImages(t *testing.T) {
	modules := model.AllTradeModules()
	baseItem := model.TradeOrderItem{
		ID: 1, LineNo: 1, SKU: "3HAC021800-003", Quantity: 1,
		ReceivedQuantity: 1, AcceptedQuantity: 1,
	}

	// 1. Zero photos in both buckets -> blocked.
	noPhotos := &model.TradeOrder{
		ID: 1, Stage: model.TradeStageInspection,
		Items: []model.TradeOrderItem{baseItem},
	}
	if blockers := tradeOrderAdvanceBlockersWith(noPhotos, modules); len(blockers) != 1 || !strings.Contains(blockers[0], "照片") {
		t.Fatalf("expected photo blocker when neither bucket has photos, got %v", blockers)
	}

	// 2. Photo only in items[].images -> unblocked!
	itemWithPhoto := baseItem
	itemWithPhoto.Images = []model.TradeItemImage{{ID: 10, OrderItemID: 1, AttachmentID: 901}}
	itemOnly := &model.TradeOrder{
		ID: 2, Stage: model.TradeStageInspection,
		Items: []model.TradeOrderItem{itemWithPhoto},
	}
	if blockers := tradeOrderAdvanceBlockersWith(itemOnly, modules); len(blockers) != 0 {
		t.Fatalf("expected 0 blockers when item has synced images, got %v", blockers)
	}

	// 3. Photo in inspection_photos -> unblocked!
	inspOnly := &model.TradeOrder{
		ID: 3, Stage: model.TradeStageInspection,
		Items:            []model.TradeOrderItem{baseItem},
		InspectionPhotos: []model.TradeInspectionPhoto{{ID: 20, AttachmentID: 902, PhotoCategory: model.TradePhotoCategoryProduct}},
	}
	if blockers := tradeOrderAdvanceBlockersWith(inspOnly, modules); len(blockers) != 0 {
		t.Fatalf("expected 0 blockers when inspection_photos has photo, got %v", blockers)
	}
}

func TestDedupeTradeImagesByAttachmentID(t *testing.T) {
	items := dedupeTradeItemImages([]model.TradeItemImage{
		{ID: 1, AttachmentID: 500, Source: "inquiry"},
		{ID: 2, AttachmentID: 500, Source: "inspection"},
		{ID: 3, AttachmentID: 501, Source: "inquiry"},
	})
	if len(items) != 2 || items[0].AttachmentID != 500 || items[0].Source != "inquiry" || items[1].AttachmentID != 501 {
		t.Fatalf("unexpected deduped item images: %+v", items)
	}

	photos := dedupeTradeInspectionPhotos([]model.TradeInspectionPhoto{
		{ID: 10, AttachmentID: 500, PhotoCategory: "product"},
		{ID: 11, AttachmentID: 500, PhotoCategory: "product"},
		{ID: 12, AttachmentID: 502, PhotoCategory: "packing"},
	})
	if len(photos) != 2 || photos[0].AttachmentID != 500 || photos[1].AttachmentID != 502 {
		t.Fatalf("unexpected deduped inspection photos: %+v", photos)
	}
}

func TestMigration095SyncPhotosIdempotencyAndSafety(t *testing.T) {
	migPath := filepath.Join("..", "..", "migrations", "095_sync_item_and_inspection_photos.sql")
	raw, err := os.ReadFile(migPath)
	if err != nil {
		t.Fatalf("read migration 095: %v", err)
	}
	sqlText := string(raw)

	// Must use actual table names trade_item_images and trade_inspection_photos.
	requiredPatterns := []struct {
		label   string
		pattern string
	}{
		{"safe helper index", `(?i)CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_trade_item_images_order_attachment`},
		{"backfill item->inspection", `(?i)INSERT\s+INTO\s+trade_inspection_photos`},
		{"dedupe item->inspection", `(?i)DISTINCT\s+ON\s*\(\s*ti\.order_id\s*,\s*ti\.attachment_id\s*\)`},
		{"not exists inspection guard", `(?i)NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+trade_inspection_photos`},
		{"on conflict inspection do nothing", `(?i)ON\s+CONFLICT\s*\(\s*order_id\s*,\s*attachment_id\s*\)\s+DO\s+NOTHING`},
		{"backfill inspection->item", `(?i)INSERT\s+INTO\s+trade_item_images`},
		{"product category filter", `(?i)COALESCE\s*\(\s*p\.photo_category\s*,\s*'product'\s*\)\s+IN\s*\(\s*'product'\s*,\s*''\s*\)`},
		{"single active item guard", `(?i)HAVING\s+COUNT\(\*\)\s*=\s*1`},
		{"not exists item image guard", `(?i)NOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+trade_item_images`},
		{"on conflict item image do nothing", `(?i)ON\s+CONFLICT\s*\(\s*order_item_id\s*,\s*attachment_id\s*\)\s+DO\s+NOTHING`},
		{"non-null uploaded_by fallback", `(?i)COALESCE\s*\(\s*ti\.uploaded_by\s*,\s*o\.owner_id\s*\)`},
	}
	for _, check := range requiredPatterns {
		if !regexp.MustCompile(check.pattern).MatchString(sqlText) {
			t.Errorf("migration 095 missing %s (pattern %s)", check.label, check.pattern)
		}
	}

	// Must never contain destructive DDL or DELETE statements.
	forbidden := []string{"DROP TABLE", "TRUNCATE", "DELETE FROM"}
	upper := strings.ToUpper(sqlText)
	for _, bad := range forbidden {
		if strings.Contains(upper, bad) {
			t.Errorf("migration 095 must not contain %q", bad)
		}
	}
}
