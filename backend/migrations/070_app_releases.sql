-- Mobile App OTA Release Management (Android APK / Future Clients)

CREATE TABLE IF NOT EXISTS app_releases (
    id                 BIGSERIAL PRIMARY KEY,
    platform           VARCHAR(32) NOT NULL DEFAULT 'android',
    channel            VARCHAR(32) NOT NULL DEFAULT 'stable',
    version_name       VARCHAR(64) NOT NULL,
    version_code       INT NOT NULL,
    min_version_code   INT NOT NULL DEFAULT 0,
    force_update       BOOLEAN NOT NULL DEFAULT FALSE,
    title              VARCHAR(200) NOT NULL DEFAULT '',
    release_notes      TEXT NOT NULL DEFAULT '',
    file_name          VARCHAR(256) NOT NULL,
    file_size          BIGINT NOT NULL,
    sha256             VARCHAR(64) NOT NULL,
    object_key         VARCHAR(512) NOT NULL,
    download_count     BIGINT NOT NULL DEFAULT 0,
    is_active          BOOLEAN NOT NULL DEFAULT TRUE,
    published_by       BIGINT REFERENCES users(id) ON DELETE SET NULL,
    published_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_releases_platform_active
    ON app_releases (platform, channel, is_active, version_code DESC, id DESC);
