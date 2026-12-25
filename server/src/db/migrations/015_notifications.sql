-- What each browser wants to hear about. A subscription from before keeps what it had:
-- wickets of one match.
ALTER TABLE push_subscriptions
  ADD COLUMN IF NOT EXISTS events TEXT[] NOT NULL DEFAULT '{wicket}',
  ADD COLUMN IF NOT EXISTS teams INT[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS quiet_from SMALLINT, -- minutes after midnight in tz
  ADD COLUMN IF NOT EXISTS quiet_to SMALLINT,
  ADD COLUMN IF NOT EXISTS tz TEXT,
  ADD COLUMN IF NOT EXISTS lang TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN IF NOT EXISTS last_sent_at TIMESTAMPTZ;
ALTER TABLE push_subscriptions ALTER COLUMN match_id DROP NOT NULL; -- following teams only
CREATE INDEX IF NOT EXISTS push_match ON push_subscriptions (match_id);
CREATE INDEX IF NOT EXISTS push_teams ON push_subscriptions USING GIN (teams);
