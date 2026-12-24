-- Sign-in time bounds sliding session renewal. Existing sessions count from this migration.
ALTER TABLE udon_session ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();
