CREATE TABLE IF NOT EXISTS order_tracking_links (
    tracking_id UUID PRIMARY KEY,
    order_id UUID NOT NULL UNIQUE REFERENCES orders(order_id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS tenant_tracking_configs (
    tenant_id UUID PRIMARY KEY REFERENCES tenants(tenant_id) ON DELETE CASCADE,
    disclose_eta BOOLEAN NOT NULL DEFAULT FALSE,
    email_trigger VARCHAR(50),
    email_sender_name VARCHAR(255),
    email_body TEXT,
    email_subject VARCHAR(255),
    created_at TIMESTAMP NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
