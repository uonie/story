-- Allow grants that share no modules: the member stays listed for the owner but the recipient sees nothing.
DO $$
DECLARE constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT c.conname FROM pg_constraint c
    WHERE c.contype='c' AND c.conrelid='udon_share_grant'::regclass AND pg_get_constraintdef(c.oid) ILIKE '%modules%'
  LOOP
    EXECUTE format('ALTER TABLE udon_share_grant DROP CONSTRAINT %I',constraint_name);
  END LOOP;
  FOR constraint_name IN
    SELECT c.conname FROM pg_constraint c
    WHERE c.contype='c' AND c.conrelid='udon_share_audit'::regclass AND pg_get_constraintdef(c.oid) ILIKE '%modules%'
  LOOP
    EXECUTE format('ALTER TABLE udon_share_audit DROP CONSTRAINT %I',constraint_name);
  END LOOP;
END $$;

ALTER TABLE udon_share_grant ADD CONSTRAINT udon_share_grant_modules_range CHECK (modules BETWEEN 0 AND 63);
ALTER TABLE udon_share_audit ADD CONSTRAINT udon_share_audit_modules_range CHECK (modules BETWEEN 0 AND 63);
