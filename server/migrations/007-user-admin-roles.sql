-- Additive only: older code keeps working because both columns have defaults and its INSERTs name their columns.
ALTER TABLE udon_account ADD COLUMN is_owner boolean NOT NULL DEFAULT false;
ALTER TABLE udon_account ADD COLUMN remark text;
ALTER TABLE udon_account ADD CONSTRAINT udon_account_owner_check
  CHECK (NOT is_owner OR (role = 'admin' AND status = 'approved'));
ALTER TABLE udon_account ADD CONSTRAINT udon_account_remark_check
  CHECK (remark IS NULL OR (char_length(remark) BETWEEN 1 AND 64 AND remark = btrim(remark) AND remark !~ '[[:cntrl:]]'));
CREATE UNIQUE INDEX udon_single_owner ON udon_account ((true)) WHERE is_owner;
-- The first administrator (the bootstrap account) becomes the only owner.
UPDATE udon_account SET is_owner = true WHERE id = (
  SELECT id FROM udon_account WHERE role = 'admin' AND status = 'approved' ORDER BY created_at, id LIMIT 1
);
