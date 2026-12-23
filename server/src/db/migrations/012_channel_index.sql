-- The once-a-second look for active matches must not scan the history, which grows all day.
CREATE INDEX IF NOT EXISTS matches_channels ON matches (status, completed_at) WHERE channel_id IS NULL;
