package model

import "time"

type AppRelease struct {
	ID              int64     `json:"id" db:"id"`
	Platform        string    `json:"platform" db:"platform"`
	Channel         string    `json:"channel" db:"channel"`
	VersionName     string    `json:"version_name" db:"version_name"`
	VersionCode     int       `json:"version_code" db:"version_code"`
	MinVersionCode  int       `json:"min_version_code" db:"min_version_code"`
	ForceUpdate     bool      `json:"force_update" db:"force_update"`
	Title           string    `json:"title" db:"title"`
	ReleaseNotes    string    `json:"release_notes" db:"release_notes"`
	FileName        string    `json:"file_name" db:"file_name"`
	FileSize        int64     `json:"file_size" db:"file_size"`
	SHA256          string    `json:"sha256" db:"sha256"`
	ObjectKey       string    `json:"-" db:"object_key"`
	DownloadCount   int64     `json:"download_count" db:"download_count"`
	IsActive        bool      `json:"is_active" db:"is_active"`
	PublishedBy     *int64    `json:"published_by,omitempty" db:"published_by"`
	PublishedByName string    `json:"published_by_name,omitempty"`
	PublishedAt     time.Time `json:"published_at" db:"published_at"`
	CreatedAt       time.Time `json:"created_at" db:"created_at"`
	UpdatedAt       time.Time `json:"updated_at" db:"updated_at"`
	DownloadURL     string    `json:"download_url"`
}

type AppUpdateCheckResponse struct {
	HasUpdate          bool        `json:"has_update"`
	ForceUpdate        bool        `json:"force_update"`
	CurrentVersionCode int         `json:"current_version_code"`
	Latest             *AppRelease `json:"latest"`
}

type InitAppReleaseUploadRequest struct {
	FileName    string `json:"file_name" binding:"required"`
	FileSize    int64  `json:"file_size" binding:"required"`
	TotalChunks int    `json:"total_chunks" binding:"required"`
}

type CompleteAppReleaseUploadRequest struct {
	Platform       string `json:"platform"`
	Channel        string `json:"channel"`
	VersionName    string `json:"version_name" binding:"required"`
	VersionCode    int    `json:"version_code" binding:"required"`
	MinVersionCode int    `json:"min_version_code"`
	ForceUpdate    bool   `json:"force_update"`
	Title          string `json:"title"`
	ReleaseNotes   string `json:"release_notes"`
	IsActive       *bool  `json:"is_active"`
	PushNotify     *bool  `json:"push_notify"`
}

type UpdateAppReleaseRequest struct {
	Title          *string `json:"title"`
	ReleaseNotes   *string `json:"release_notes"`
	MinVersionCode *int    `json:"min_version_code"`
	ForceUpdate    *bool   `json:"force_update"`
	IsActive       *bool   `json:"is_active"`
}
