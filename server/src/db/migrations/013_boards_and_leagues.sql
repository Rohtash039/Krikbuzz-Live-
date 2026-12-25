-- When a prediction was scored decides which day and week it counts towards. Corrections keep it.
ALTER TABLE predictions ADD COLUMN IF NOT EXISTS scored_at TIMESTAMPTZ;
UPDATE predictions SET scored_at = created_at WHERE status = 'scored' AND scored_at IS NULL;
CREATE INDEX IF NOT EXISTS predictions_scored ON predictions (match_id, scored_at) WHERE status = 'scored';
CREATE INDEX IF NOT EXISTS predictions_user ON predictions (user_id, id DESC);

CREATE TABLE IF NOT EXISTS leagues (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  code       TEXT NOT NULL UNIQUE,
  owner_id   INT NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS league_members (
  league_id INT NOT NULL REFERENCES leagues(id) ON DELETE CASCADE,
  user_id   INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (league_id, user_id)
);
CREATE INDEX IF NOT EXISTS league_members_user ON league_members (user_id);
