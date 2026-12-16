ALTER TABLE udon_account DROP CONSTRAINT udon_account_status_check;
ALTER TABLE udon_account ADD CONSTRAINT udon_account_status_check
  CHECK (status IN ('pending', 'approved', 'rejected') OR (status = 'disabled' AND role = 'member'));
