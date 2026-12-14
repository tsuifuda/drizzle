ALTER TABLE lab_state ADD COLUMN vault_nonce TEXT;
UPDATE lab_state SET vault_nonce = lower(hex(randomblob(16)))
WHERE id = 1 AND NOT EXISTS (SELECT 1 FROM lab_device);
