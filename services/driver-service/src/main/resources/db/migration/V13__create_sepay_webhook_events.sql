CREATE TABLE IF NOT EXISTS sepay_webhook_events (
    event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    sepay_transaction_id BIGINT NOT NULL UNIQUE,
    reference_code VARCHAR(120),
    gateway VARCHAR(80),
    account_number VARCHAR(64),
    transfer_type VARCHAR(20) NOT NULL,
    transfer_amount NUMERIC(12, 0) NOT NULL,
    content TEXT,
    matched_settlement_id UUID REFERENCES driver_settlement(settlement_id),
    processing_status VARCHAR(30) NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_sepay_webhook_events_received ON sepay_webhook_events(received_at DESC);
