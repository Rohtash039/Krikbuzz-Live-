-- Replies, reactions, reports, blocking, muting and slow mode.
ALTER TABLE chat ADD COLUMN IF NOT EXISTS reply_to INT REFERENCES chat(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS chat_replies ON chat (reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX IF NOT EXISTS chat_author ON chat (match_id, user_id, id DESC);

CREATE TABLE IF NOT EXISTS chat_reactions (
  message_id INT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction   TEXT NOT NULL,
  PRIMARY KEY (message_id, user_id, reaction)
);
CREATE TABLE IF NOT EXISTS chat_reports (
  message_id  INT NOT NULL REFERENCES chat(id) ON DELETE CASCADE,
  reporter_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ,
  PRIMARY KEY (message_id, reporter_id)
);
CREATE INDEX IF NOT EXISTS chat_reports_open ON chat_reports (message_id) WHERE resolved_at IS NULL;
CREATE TABLE IF NOT EXISTS user_blocks (
  blocker_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (blocker_id, blocked_id)
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS muted_until TIMESTAMPTZ;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS slow_mode_seconds INT NOT NULL DEFAULT 0; -- off
