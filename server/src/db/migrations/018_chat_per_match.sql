-- Each match of a repeating channel has its own chat. Earlier lines are kept, for reports and
-- exports; they are only no longer shown.
ALTER TABLE chat ADD COLUMN IF NOT EXISTS run INT NOT NULL DEFAULT 1;
CREATE INDEX IF NOT EXISTS chat_run ON chat (match_id, run, id DESC);
DROP INDEX IF EXISTS chat_match; -- the new index does its work
