CREATE TABLE udon_customer_share (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES udon_workspace(account_id) ON DELETE CASCADE,
  customer_id text NOT NULL CHECK (char_length(customer_id) BETWEEN 1 AND 100),
  UNIQUE (owner_id, customer_id)
);

CREATE TABLE udon_share_grant (
  id uuid PRIMARY KEY,
  share_id uuid NOT NULL REFERENCES udon_customer_share(id) ON DELETE CASCADE,
  recipient_id uuid NOT NULL REFERENCES udon_account(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('pending', 'accepted')),
  modules smallint NOT NULL CHECK (modules BETWEEN 1 AND 63),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  UNIQUE (share_id, recipient_id)
);

CREATE INDEX udon_share_grant_recipient ON udon_share_grant (recipient_id);

CREATE TABLE udon_share_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  share_id uuid NOT NULL,
  grant_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  recipient_id uuid NOT NULL,
  action text NOT NULL CHECK (action IN ('invite', 'accept', 'decline', 'scope', 'withdraw', 'revoke', 'leave', 'disable', 'delete')),
  modules smallint CHECK (modules BETWEEN 1 AND 63)
);
