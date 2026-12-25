-- Leaderboards are kept up to date as picks are scored, so reading one never adds up the whole
-- predictions table. See core/totals.js, the only thing that writes these.
-- No foreign key to users: checking it on every rewrite made scoring a large over much slower.
-- Account deletion removes a fan's rows itself.
CREATE TABLE IF NOT EXISTS board_days (
  scope   TEXT NOT NULL,
  user_id INT  NOT NULL,
  day     DATE NOT NULL,
  points  INT  NOT NULL,
  exact   INT  NOT NULL,
  picks   INT  NOT NULL,
  PRIMARY KEY (scope, user_id, day)
);
CREATE INDEX IF NOT EXISTS board_days_user ON board_days (user_id);

CREATE TABLE IF NOT EXISTS board_totals (
  scope   TEXT NOT NULL,
  period  TEXT NOT NULL,
  user_id INT  NOT NULL,
  points  INT  NOT NULL,
  exact   INT  NOT NULL,
  picks   INT  NOT NULL,
  PRIMARY KEY (scope, period, user_id)
);
CREATE INDEX IF NOT EXISTS board_top ON board_totals (scope, period, points DESC, exact DESC, user_id);
CREATE INDEX IF NOT EXISTS board_totals_user ON board_totals (user_id);

-- The old board query's index. Kept, it can trap the planner: straight after an over is scored
-- it looks empty, and a lookup by fan then reads every row of the over, once per fan.
DROP INDEX IF EXISTS predictions_scored;

CREATE INDEX IF NOT EXISTS predictions_user_scored ON predictions (user_id, scored_at) WHERE status = 'scored';

-- Picks scored before this are added up once, at the next start.
INSERT INTO settings (key, value) VALUES ('boards_stale', 'true') ON CONFLICT DO NOTHING;
