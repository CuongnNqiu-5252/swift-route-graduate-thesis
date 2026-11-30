ALTER TABLE delivery_attempts
    ADD COLUMN IF NOT EXISTS signature_public_id VARCHAR(255),
    ADD COLUMN IF NOT EXISTS actual_recipient_name VARCHAR(100);
