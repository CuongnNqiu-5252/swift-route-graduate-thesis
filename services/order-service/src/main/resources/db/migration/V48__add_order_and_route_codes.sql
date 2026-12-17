CREATE SEQUENCE order_code_seq START WITH 100001;
CREATE SEQUENCE route_code_seq START WITH 100001;

ALTER TABLE orders ADD COLUMN order_code VARCHAR(24);
ALTER TABLE dispatch_plans ADD COLUMN route_code VARCHAR(24);

UPDATE orders SET order_code = 'DH-' || nextval('order_code_seq');
UPDATE dispatch_plans SET route_code = 'TD-' || nextval('route_code_seq');

ALTER TABLE orders
    ALTER COLUMN order_code SET DEFAULT ('DH-' || nextval('order_code_seq')),
    ALTER COLUMN order_code SET NOT NULL,
    ADD CONSTRAINT uq_orders_tenant_order_code UNIQUE (tenant_id, order_code);

ALTER TABLE dispatch_plans
    ALTER COLUMN route_code SET DEFAULT ('TD-' || nextval('route_code_seq')),
    ALTER COLUMN route_code SET NOT NULL,
    ADD CONSTRAINT uq_dispatch_plans_tenant_route_code UNIQUE (tenant_id, route_code);
