-- Per-user channel preferences (personal alias/remark, mute, archive) and manual unread flag.
ALTER TABLE channel_members
    ADD COLUMN IF NOT EXISTS custom_name VARCHAR(128) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS remark TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS is_muted BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE channel_read_states
    ADD COLUMN IF NOT EXISTS manual_unread BOOLEAN NOT NULL DEFAULT FALSE;
