package model

import "time"

type GalleryOCRIndex struct {
	AttachmentID int64     `json:"attachment_id" db:"attachment_id"`
	Status       string    `json:"ocr_status" db:"status"`
	OCRText      string    `json:"ocr_text" db:"ocr_text"`
	SKUTokens    []string  `json:"ocr_skus" db:"sku_tokens"`
	SKUCompact   string    `json:"-" db:"sku_compact"`
	Brand        string    `json:"ocr_brand" db:"brand"`
	Summary      string    `json:"ocr_summary" db:"summary"`
	ModelUsed    string    `json:"ocr_model" db:"model_used"`
	ErrorMessage string    `json:"ocr_error,omitempty" db:"error_message"`
	UpdatedAt    time.Time `json:"ocr_updated_at" db:"updated_at"`
}

type GalleryOCRStatusSummary struct {
	Total           int64  `json:"total"`
	Indexed         int64  `json:"indexed"`
	Pending         int64  `json:"pending"`
	Processing      int64  `json:"processing"`
	Failed          int64  `json:"failed"`
	FilenameOnly    int64  `json:"filename_only"`
	VisionAvailable bool   `json:"vision_available"`
	VisionModel     string `json:"vision_model"`
	QueueDepth      int    `json:"queue_depth"`
}

type GalleryOCRUpdateRequest struct {
	SKUs    []string `json:"ocr_skus"`
	Brand   string   `json:"ocr_brand"`
	Summary string   `json:"ocr_summary"`
	OCRText string   `json:"ocr_text"`
}

type GalleryOCRBatchRequest struct {
	DirectoryID *int64 `json:"directory_id"`
	Force       bool   `json:"force"`
	Limit       int    `json:"limit"`
}

type GalleryOCRBatchResult struct {
	Queued          int    `json:"queued"`
	Skipped         int    `json:"skipped"`
	VisionAvailable bool   `json:"vision_available"`
	VisionModel     string `json:"vision_model"`
}
