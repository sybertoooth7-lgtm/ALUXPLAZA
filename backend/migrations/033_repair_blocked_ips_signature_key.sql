-- 025_add_shield_feedback.sql was edited after it was first committed, to add
-- blocked_ips.signature_key. The runner tracks migrations by filename, so a
-- database that had already applied the first version of 025 never got the
-- column. This adds it there and does nothing everywhere else.
ALTER TABLE blocked_ips
  ADD COLUMN IF NOT EXISTS signature_key VARCHAR(255);
