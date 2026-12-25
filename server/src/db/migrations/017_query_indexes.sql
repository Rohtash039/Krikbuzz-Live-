-- Found with scripts/explain.js on a large database.
-- A fan's own messages and alerts, for their data export and account deletion.
CREATE INDEX IF NOT EXISTS chat_user ON chat (user_id);
CREATE INDEX IF NOT EXISTS push_user ON push_subscriptions (user_id);
