CREATE TABLE udon_bootstrap (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  code_hash text COLLATE "C" NOT NULL CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz NOT NULL
);
