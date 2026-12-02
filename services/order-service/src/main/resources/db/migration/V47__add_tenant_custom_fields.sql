CREATE TABLE tenant_custom_fields (
    field_id UUID PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
    field_key VARCHAR(64) NOT NULL,
    label VARCHAR(120) NOT NULL,
    description TEXT,
    field_type VARCHAR(24) NOT NULL,
    display_type VARCHAR(32) NOT NULL,
    is_required BOOLEAN NOT NULL,
    is_active BOOLEAN NOT NULL,
    sort_order INTEGER NOT NULL,
    config JSONB NOT NULL DEFAULT '{}',
    version BIGINT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    UNIQUE (tenant_id, field_key)
);

ALTER TABLE orders ADD COLUMN custom_fields JSONB NOT NULL DEFAULT '{}';
CREATE INDEX idx_orders_custom_fields ON orders USING GIN (custom_fields);

CREATE TABLE custom_field_images (
    url VARCHAR(500) PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(tenant_id) ON DELETE CASCADE,
    field_id UUID NOT NULL REFERENCES tenant_custom_fields(field_id),
    public_id VARCHAR(255) NOT NULL,
    format VARCHAR(10) NOT NULL,
    bytes BIGINT NOT NULL,
    uploaded_at TIMESTAMPTZ NOT NULL,
    attached BOOLEAN NOT NULL DEFAULT FALSE
);

CREATE INDEX idx_custom_field_pending_uploads ON custom_field_images (uploaded_at) WHERE NOT attached;
