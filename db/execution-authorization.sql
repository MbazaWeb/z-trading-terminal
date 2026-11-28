BEGIN;
ALTER TABLE private.execution_reservations
 ADD COLUMN IF NOT EXISTS worker_instance_id uuid,
 ADD COLUMN IF NOT EXISTS worker_generation bigint CHECK (worker_generation > 0),
 ADD COLUMN IF NOT EXISTS controls_revision bigint CHECK (controls_revision >= 0),
 ADD COLUMN IF NOT EXISTS order_payload jsonb,
 ADD COLUMN IF NOT EXISTS authorization_expires_at timestamptz;
COMMIT;
