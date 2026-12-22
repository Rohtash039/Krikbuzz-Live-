-- Messages retracted after a late moderation check stay on record, hidden from everyone.
ALTER TABLE chat ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
ALTER TABLE chat ADD COLUMN IF NOT EXISTS removed_reason TEXT;
