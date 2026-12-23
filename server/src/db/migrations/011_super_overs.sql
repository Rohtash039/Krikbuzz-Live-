-- How many super overs the current match has needed so far, so predictions for one can be taken.
ALTER TABLE matches ADD COLUMN IF NOT EXISTS super_overs INT NOT NULL DEFAULT 0;
