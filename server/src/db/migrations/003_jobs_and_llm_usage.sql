-- A small durable queue. Finished jobs are deleted; ones that keep failing stay as 'failed'.
CREATE TABLE IF NOT EXISTS jobs (
  id         BIGSERIAL PRIMARY KEY,
  kind       TEXT NOT NULL,
  payload    JSONB NOT NULL,
  status     TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'failed')),
  attempts   INT NOT NULL DEFAULT 0,
  run_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  locked_at  TIMESTAMPTZ,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS jobs_due ON jobs (kind, run_at) WHERE status <> 'failed';

-- LLM calls per UTC day and task, so daily caps survive restarts.
CREATE TABLE IF NOT EXISTS llm_usage (
  day      DATE NOT NULL,
  task     TEXT NOT NULL,
  calls    INT NOT NULL DEFAULT 0,
  failures INT NOT NULL DEFAULT 0,
  rejected INT NOT NULL DEFAULT 0,
  PRIMARY KEY (day, task)
);
