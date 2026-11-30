-- V46: Remove COD (Cash-on-Delivery) workflow tables, columns, indexes, and constraints.

DROP INDEX IF EXISTS idx_orders_driver_cod_custody;
DROP INDEX IF EXISTS idx_orders_cod_batch;
DROP INDEX IF EXISTS idx_orders_cod_status;

ALTER TABLE orders
    DROP CONSTRAINT IF EXISTS orders_cod_amount_check,
    DROP CONSTRAINT IF EXISTS orders_cod_status_check,
    DROP COLUMN IF EXISTS cod_handover_batch_id,
    DROP COLUMN IF EXISTS cod_collected_at,
    DROP COLUMN IF EXISTS cod_status,
    DROP COLUMN IF EXISTS cod_amount;

ALTER TABLE order_import_rows
    DROP COLUMN IF EXISTS cod_amount;

DROP TABLE IF EXISTS cod_handover_batches CASCADE;
