-- LLM-written commentary templates, keyed by the exact outcome of a ball.
CREATE TABLE IF NOT EXISTS commentary_templates (
  id         SERIAL PRIMARY KEY,
  outcome    TEXT NOT NULL,
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (outcome, text)
);
