package repo

import (
	"database/sql"
	"fmt"
	"strings"
	"time"

	"yaerp/internal/model"
)

type AppReleaseRepo struct {
	db *sql.DB
}

func NewAppReleaseRepo(db *sql.DB) *AppReleaseRepo {
	return &AppReleaseRepo{db: db}
}

func scanAppRelease(scanner interface{ Scan(dest ...any) error }) (*model.AppRelease, error) {
	var r model.AppRelease
	var publishedBy sql.NullInt64
	var publishedByName sql.NullString
	err := scanner.Scan(
		&r.ID, &r.Platform, &r.Channel, &r.VersionName, &r.VersionCode,
		&r.MinVersionCode, &r.ForceUpdate, &r.Title, &r.ReleaseNotes,
		&r.FileName, &r.FileSize, &r.SHA256, &r.ObjectKey, &r.DownloadCount,
		&r.IsActive, &publishedBy, &publishedByName, &r.PublishedAt, &r.CreatedAt, &r.UpdatedAt,
	)
	if err != nil {
		return nil, err
	}
	if publishedBy.Valid {
		v := publishedBy.Int64
		r.PublishedBy = &v
	}
	if publishedByName.Valid {
		r.PublishedByName = publishedByName.String
	}
	r.DownloadURL = fmt.Sprintf("/api/app/releases/%d/download", r.ID)
	return &r, nil
}

const appReleaseSelectCols = `
	r.id, r.platform, r.channel, r.version_name, r.version_code,
	r.min_version_code, r.force_update, r.title, r.release_notes,
	r.file_name, r.file_size, r.sha256, r.object_key, r.download_count,
	r.is_active, r.published_by, COALESCE(u.username, ''), r.published_at, r.created_at, r.updated_at
`

func (r *AppReleaseRepo) Create(rel *model.AppRelease) error {
	now := time.Now()
	if rel.PublishedAt.IsZero() {
		rel.PublishedAt = now
	}
	err := r.db.QueryRow(
		`INSERT INTO app_releases (
			platform, channel, version_name, version_code, min_version_code,
			force_update, title, release_notes, file_name, file_size,
			sha256, object_key, is_active, published_by, published_at, created_at, updated_at
		) VALUES (
			$1, $2, $3, $4, $5,
			$6, $7, $8, $9, $10,
			$11, $12, $13, $14, $15, $16, $17
		) RETURNING id`,
		rel.Platform, rel.Channel, rel.VersionName, rel.VersionCode, rel.MinVersionCode,
		rel.ForceUpdate, rel.Title, rel.ReleaseNotes, rel.FileName, rel.FileSize,
		rel.SHA256, rel.ObjectKey, rel.IsActive, rel.PublishedBy, rel.PublishedAt, now, now,
	).Scan(&rel.ID)
	if err != nil {
		return fmt.Errorf("create app release: %w", err)
	}
	rel.CreatedAt = now
	rel.UpdatedAt = now
	rel.DownloadURL = fmt.Sprintf("/api/app/releases/%d/download", rel.ID)
	return nil
}

func (r *AppReleaseRepo) GetByID(id int64) (*model.AppRelease, error) {
	row := r.db.QueryRow(
		`SELECT `+appReleaseSelectCols+`
		 FROM app_releases r
		 LEFT JOIN users u ON u.id = r.published_by
		 WHERE r.id = $1`, id,
	)
	rel, err := scanAppRelease(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get app release %d: %w", id, err)
	}
	return rel, nil
}

func (r *AppReleaseRepo) GetLatestActive(platform, channel string) (*model.AppRelease, error) {
	row := r.db.QueryRow(
		`SELECT `+appReleaseSelectCols+`
		 FROM app_releases r
		 LEFT JOIN users u ON u.id = r.published_by
		 WHERE r.platform = $1 AND r.channel = $2 AND r.is_active = TRUE
		 ORDER BY r.version_code DESC, r.id DESC
		 LIMIT 1`, platform, channel,
	)
	rel, err := scanAppRelease(row)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("get latest active app release: %w", err)
	}
	return rel, nil
}

func (r *AppReleaseRepo) List(platform string, limit int) ([]model.AppRelease, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var (
		rows *sql.Rows
		err  error
	)
	if strings.TrimSpace(platform) != "" {
		rows, err = r.db.Query(
			`SELECT `+appReleaseSelectCols+`
			 FROM app_releases r
			 LEFT JOIN users u ON u.id = r.published_by
			 WHERE r.platform = $1
			 ORDER BY r.version_code DESC, r.id DESC
			 LIMIT $2`, strings.TrimSpace(platform), limit,
		)
	} else {
		rows, err = r.db.Query(
			`SELECT `+appReleaseSelectCols+`
			 FROM app_releases r
			 LEFT JOIN users u ON u.id = r.published_by
			 ORDER BY r.version_code DESC, r.id DESC
			 LIMIT $1`, limit,
		)
	}
	if err != nil {
		return nil, fmt.Errorf("list app releases: %w", err)
	}
	defer rows.Close()

	list := make([]model.AppRelease, 0)
	for rows.Next() {
		rel, err := scanAppRelease(rows)
		if err != nil {
			return nil, fmt.Errorf("scan app release: %w", err)
		}
		list = append(list, *rel)
	}
	return list, rows.Err()
}

func (r *AppReleaseRepo) Update(id int64, req *model.UpdateAppReleaseRequest) error {
	setClauses := make([]string, 0, 6)
	args := make([]any, 0, 7)
	idx := 1

	if req.Title != nil {
		setClauses = append(setClauses, fmt.Sprintf("title = $%d", idx))
		args = append(args, strings.TrimSpace(*req.Title))
		idx++
	}
	if req.ReleaseNotes != nil {
		setClauses = append(setClauses, fmt.Sprintf("release_notes = $%d", idx))
		args = append(args, strings.TrimSpace(*req.ReleaseNotes))
		idx++
	}
	if req.MinVersionCode != nil {
		setClauses = append(setClauses, fmt.Sprintf("min_version_code = $%d", idx))
		args = append(args, *req.MinVersionCode)
		idx++
	}
	if req.ForceUpdate != nil {
		setClauses = append(setClauses, fmt.Sprintf("force_update = $%d", idx))
		args = append(args, *req.ForceUpdate)
		idx++
	}
	if req.IsActive != nil {
		setClauses = append(setClauses, fmt.Sprintf("is_active = $%d", idx))
		args = append(args, *req.IsActive)
		idx++
	}

	if len(setClauses) == 0 {
		return nil
	}

	setClauses = append(setClauses, fmt.Sprintf("updated_at = $%d", idx))
	args = append(args, time.Now())
	idx++
	args = append(args, id)

	res, err := r.db.Exec(
		fmt.Sprintf("UPDATE app_releases SET %s WHERE id = $%d", strings.Join(setClauses, ", "), idx),
		args...,
	)
	if err != nil {
		return fmt.Errorf("update app release %d: %w", id, err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return fmt.Errorf("app release %d not found", id)
	}
	return nil
}

func (r *AppReleaseRepo) IncrementDownloadCount(id int64) error {
	_, err := r.db.Exec(`UPDATE app_releases SET download_count = download_count + 1 WHERE id = $1`, id)
	return err
}

func (r *AppReleaseRepo) Delete(id int64) error {
	res, err := r.db.Exec(`DELETE FROM app_releases WHERE id = $1`, id)
	if err != nil {
		return fmt.Errorf("delete app release %d: %w", id, err)
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return fmt.Errorf("app release %d not found", id)
	}
	return nil
}
