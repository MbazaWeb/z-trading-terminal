BEGIN;
ALTER TABLE private.execution_reservations
 ADD COLUMN IF NOT EXISTS authorization_kind text NOT NULL DEFAULT 'worker'
 CHECK (authorization_kind IN ('worker','manual'));
COMMIT;
