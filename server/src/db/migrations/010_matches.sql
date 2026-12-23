-- Teams, players, tournaments and match history. A "matches" row is now either a channel (balls,
-- predictions and chat hang from it) or the record of one finished run of a repeating channel.
CREATE TABLE IF NOT EXISTS teams (
  id    SERIAL PRIMARY KEY,
  name  TEXT NOT NULL UNIQUE,
  code  TEXT NOT NULL,
  color TEXT NOT NULL,
  deep  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS players (
  id       SERIAL PRIMARY KEY,
  team_id  INT NOT NULL REFERENCES teams(id),
  name     TEXT NOT NULL,
  position INT NOT NULL, -- default batting order
  UNIQUE (team_id, name)
);

CREATE TABLE IF NOT EXISTS tournaments (
  id     SERIAL PRIMARY KEY,
  name   TEXT NOT NULL,
  season INT, -- set for the demo league, whose season follows from the run number
  UNIQUE (name, season)
);

ALTER TABLE matches
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'simulator' CHECK (source IN ('simulator', 'manual', 'provider')),
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'live'
    CHECK (status IN ('scheduled', 'live', 'innings_break', 'completed', 'abandoned')),
  ADD COLUMN IF NOT EXISTS repeats BOOLEAN NOT NULL DEFAULT false, -- a new match follows each one
  ADD COLUMN IF NOT EXISTS channel_id TEXT REFERENCES matches(id),
  ADD COLUMN IF NOT EXISTS tournament_id INT REFERENCES tournaments(id),
  ADD COLUMN IF NOT EXISTS team_a_id INT REFERENCES teams(id),
  ADD COLUMN IF NOT EXISTS team_b_id INT REFERENCES teams(id),
  ADD COLUMN IF NOT EXISTS winner_team_id INT REFERENCES teams(id), -- none for a tie or no result
  ADD COLUMN IF NOT EXISTS venue TEXT,
  ADD COLUMN IF NOT EXISTS max_overs INT NOT NULL DEFAULT 20,
  ADD COLUMN IF NOT EXISTS starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS result TEXT,
  ADD COLUMN IF NOT EXISTS scorecard JSONB,
  ADD COLUMN IF NOT EXISTS completed_at TIMESTAMPTZ;

UPDATE matches SET repeats = true WHERE id = 'demo';
CREATE UNIQUE INDEX IF NOT EXISTS matches_channel_run ON matches (channel_id, run) WHERE channel_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS matches_finished ON matches (completed_at DESC) WHERE completed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS matches_tournament ON matches (tournament_id) WHERE tournament_id IS NOT NULL;

-- The playing XI of a scheduled match, with names frozen as they were.
CREATE TABLE IF NOT EXISTS match_players (
  match_id  TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  team_id   INT NOT NULL REFERENCES teams(id),
  player_id INT NOT NULL REFERENCES players(id),
  name      TEXT NOT NULL,
  position  INT NOT NULL,
  PRIMARY KEY (match_id, player_id),
  UNIQUE (match_id, name)
);

-- One line per player per finished match. Super overs do not count.
CREATE TABLE IF NOT EXISTS player_match_stats (
  match_id      TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id     INT NOT NULL REFERENCES players(id),
  team_id       INT NOT NULL REFERENCES teams(id),
  batted        BOOLEAN NOT NULL,
  runs          INT NOT NULL,
  balls         INT NOT NULL,
  fours         INT NOT NULL,
  sixes         INT NOT NULL,
  dismissed     BOOLEAN NOT NULL,
  balls_bowled  INT NOT NULL,
  runs_conceded INT NOT NULL,
  wickets       INT NOT NULL,
  PRIMARY KEY (match_id, player_id)
);
CREATE INDEX IF NOT EXISTS player_match_stats_player ON player_match_stats (player_id);
