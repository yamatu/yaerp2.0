-- Channel message emoji reactions (toggleable per user & emoji).
CREATE TABLE IF NOT EXISTS channel_message_reactions (
    message_id BIGINT NOT NULL REFERENCES channel_messages(id) ON DELETE CASCADE,
    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji VARCHAR(32) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (message_id, user_id, emoji)
);

CREATE INDEX IF NOT EXISTS idx_channel_message_reactions_msg
    ON channel_message_reactions(message_id);
