-- The secret that decides the current run's balls. Server-side only: never selected for output.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS seed BYTEA;
ALTER TABLE matches ADD COLUMN IF NOT EXISTS seed_run INT;
