CREATE TABLE udon_account (
  id uuid PRIMARY KEY,
  username text COLLATE "C" NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9._-]{3,64}$'),
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'member' CHECK (role IN ('member', 'admin')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  decided_by uuid REFERENCES udon_account(id),
  CHECK (status <> 'pending' OR role = 'member')
);

CREATE INDEX udon_pending_account ON udon_account (created_at, id) WHERE status = 'pending';

CREATE TABLE udon_session (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES udon_account(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);

CREATE INDEX udon_session_expiry ON udon_session (expires_at);
CREATE INDEX udon_session_account ON udon_session (account_id);

CREATE TABLE udon_workspace (
  account_id uuid PRIMARY KEY REFERENCES udon_account(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  snapshot jsonb NOT NULL CHECK (jsonb_typeof(snapshot) = 'object')
);
