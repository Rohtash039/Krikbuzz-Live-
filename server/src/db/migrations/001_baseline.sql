CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per match. The ball writer locks it, so prediction locking is atomic.
CREATE TABLE IF NOT EXISTS matches (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  run         INT NOT NULL DEFAULT 1,
  cur_innings INT NOT NULL DEFAULT 0,
  cur_over    INT NOT NULL DEFAULT 0,
  complete    BOOLEAN NOT NULL DEFAULT false,
  last_seq    INT NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS balls (
  match_id TEXT NOT NULL REFERENCES matches(id),
  seq      INT NOT NULL,
  run      INT NOT NULL,
  data     JSONB NOT NULL,
  PRIMARY KEY (match_id, seq)
);
CREATE INDEX IF NOT EXISTS balls_run ON balls (match_id, run);

-- LLM text keyed by a hash of the facts it was generated from. Never pruned.
CREATE TABLE IF NOT EXISTS commentary (
  hash       TEXT PRIMARY KEY,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS predictions (
  id         SERIAL PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users(id),
  match_id   TEXT NOT NULL REFERENCES matches(id),
  run        INT NOT NULL,
  innings    INT NOT NULL,
  over       INT NOT NULL,
  bucket     TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'scored', 'void')),
  points     INT NOT NULL DEFAULT 0,
  actual     INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, match_id, run, innings, over)
);
CREATE INDEX IF NOT EXISTS predictions_over ON predictions (match_id, run, innings, over);

CREATE TABLE IF NOT EXISTS chat (
  id         SERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INT NOT NULL REFERENCES users(id),
  name       TEXT NOT NULL,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_match ON chat (match_id, id DESC);

CREATE TABLE IF NOT EXISTS summaries (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  run        INT NOT NULL,
  innings    INT NOT NULL,
  data       JSONB NOT NULL,
  PRIMARY KEY (match_id, run, innings)
);

CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  match_id TEXT NOT NULL REFERENCES matches(id),
  data     JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value JSONB NOT NULL
);

INSERT INTO matches (id, name) VALUES ('demo', 'Krikbuzz Premier T20') ON CONFLICT DO NOTHING;
