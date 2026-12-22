-- A login is a session, checked on every request, so it can be ended from the server.
CREATE TABLE IF NOT EXISTS sessions (
  id             UUID PRIMARY KEY,
  user_id        INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL,
  revoked_at     TIMESTAMPTZ,
  revoked_reason TEXT,
  user_agent     TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user_id);

-- Only hashes. A token is used once; an old one coming back means it was copied.
CREATE TABLE IF NOT EXISTS refresh_tokens (
  token_hash TEXT PRIMARY KEY,
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  used_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS refresh_tokens_session ON refresh_tokens (session_id);

ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_until TIMESTAMPTZ;
