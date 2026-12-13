-- Channel performance indexes, keyset pagination, trigram search, and read-state precision.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE channel_read_states
    ADD COLUMN IF NOT EXISTS last_read_message_id BIGINT NOT NULL DEFAULT 0;

-- 1. channel_messages hot-path: keyset pagination, active unread covering index, media-only index, trigram search
CREATE INDEX IF NOT EXISTS idx_channel_messages_channel_id_desc
    ON channel_messages (channel_id, id DESC);

CREATE INDEX IF NOT EXISTS idx_channel_messages_active_unread
    ON channel_messages (channel_id, created_at DESC, id DESC)
    INCLUDE (sender_id, sender_type)
    WHERE recalled_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_channel_messages_media
    ON channel_messages (channel_id, created_at DESC, id DESC)
    INCLUDE (attachment_id)
    WHERE recalled_at IS NULL AND attachment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_channel_messages_content_trgm
    ON channel_messages USING gin (content gin_trgm_ops)
    WHERE recalled_at IS NULL AND content IS NOT NULL AND content <> '';

CREATE INDEX IF NOT EXISTS idx_attachments_filename_trgm
    ON attachments USING gin (filename gin_trgm_ops)
    WHERE filename IS NOT NULL AND filename <> '';

DROP INDEX IF EXISTS idx_channel_messages_sender;
CREATE INDEX IF NOT EXISTS idx_channel_messages_sender_created
    ON channel_messages (sender_id, created_at DESC, id DESC)
    WHERE recalled_at IS NULL AND sender_id IS NOT NULL;

DROP INDEX IF EXISTS idx_channel_messages_reply;
CREATE INDEX IF NOT EXISTS idx_channel_messages_reply_partial
    ON channel_messages (reply_to_message_id)
    WHERE reply_to_message_id IS NOT NULL;

DROP INDEX IF EXISTS idx_channel_messages_assistant;
CREATE INDEX IF NOT EXISTS idx_channel_messages_assistant_partial
    ON channel_messages (assistant_id, channel_id, created_at DESC)
    WHERE assistant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_channel_messages_attachment_fk
    ON channel_messages (attachment_id)
    WHERE attachment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_channel_messages_workbook_fk
    ON channel_messages (linked_workbook_id)
    WHERE linked_workbook_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_channel_messages_sheet_fk
    ON channel_messages (linked_sheet_id)
    WHERE linked_sheet_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_channel_messages_forwarded_fk
    ON channel_messages (forwarded_from_message_id)
    WHERE forwarded_from_message_id IS NOT NULL;

-- 2. channel_members: drop redundant indexes, add user->channel covering index + partial pinned index
DROP INDEX IF EXISTS idx_channel_members_user;
DROP INDEX IF EXISTS idx_channel_members_pin_order;
CREATE INDEX IF NOT EXISTS idx_channel_members_user_channel
    ON channel_members (user_id, channel_id)
    INCLUDE (is_pinned, pin_sort_order, is_muted, is_archived, custom_name, remark, role);

CREATE INDEX IF NOT EXISTS idx_channel_members_user_pinned
    ON channel_members (user_id, pin_sort_order, channel_id)
    WHERE is_pinned = TRUE;

-- 3. channel_read_states: read receipts + covering user lookup
DROP INDEX IF EXISTS idx_channel_read_states_user;
CREATE INDEX IF NOT EXISTS idx_channel_read_states_user_covering
    ON channel_read_states (user_id, channel_id)
    INCLUDE (last_read_at, last_read_message_id, manual_unread);

CREATE INDEX IF NOT EXISTS idx_channel_read_states_channel_read
    ON channel_read_states (channel_id, last_read_at DESC, user_id);

-- 4. channel_message_reactions & translations: drop duplicates, optimize reaction ordering
DROP INDEX IF EXISTS idx_channel_message_reactions_msg;
CREATE INDEX IF NOT EXISTS idx_channel_message_reactions_msg_created
    ON channel_message_reactions (message_id, created_at ASC)
    INCLUDE (emoji, user_id);

DROP INDEX IF EXISTS idx_channel_message_translations_message;

-- 5. whatsapp_message_links latest receipt & account lookup
CREATE INDEX IF NOT EXISTS idx_whatsapp_message_links_msg_latest
    ON whatsapp_message_links (channel_message_id, id DESC)
    INCLUDE (ack, direction, updated_at)
    WHERE channel_message_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_whatsapp_message_links_account_ext
    ON whatsapp_message_links (whatsapp_account_id, whatsapp_message_id)
    WHERE whatsapp_account_id IS NOT NULL;
