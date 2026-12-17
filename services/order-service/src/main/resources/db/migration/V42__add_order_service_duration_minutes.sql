ALTER TABLE orders ADD COLUMN IF NOT EXISTS service_duration_minutes INTEGER NOT NULL DEFAULT 5;
ALTER TABLE order_import_rows ADD COLUMN IF NOT EXISTS service_duration_minutes INTEGER;

ALTER TABLE orders ALTER COLUMN service_duration_minutes SET DEFAULT 5;
UPDATE orders SET service_duration_minutes = 5 WHERE service_duration_minutes IS NULL;
ALTER TABLE orders ALTER COLUMN service_duration_minutes SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'orders'::regclass AND conname = 'orders_service_duration_minutes_check'
    ) THEN
        ALTER TABLE orders ADD CONSTRAINT orders_service_duration_minutes_check
            CHECK (service_duration_minutes >= 0);
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'order_import_rows'::regclass AND conname = 'order_import_rows_service_duration_minutes_check'
    ) THEN
        ALTER TABLE order_import_rows ADD CONSTRAINT order_import_rows_service_duration_minutes_check
            CHECK (service_duration_minutes >= 0);
    END IF;
END
$$;
