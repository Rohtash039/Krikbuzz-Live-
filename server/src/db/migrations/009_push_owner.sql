-- Known only when the fan was signed in while subscribing; goes with their account.
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS user_id INT REFERENCES users(id) ON DELETE CASCADE;
