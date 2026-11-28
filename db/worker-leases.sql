BEGIN;
CREATE SCHEMA IF NOT EXISTS private;
CREATE TABLE IF NOT EXISTS private.worker_leases (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 instance_id uuid NOT NULL,
 generation bigint NOT NULL DEFAULT 1 CHECK (generation > 0),
 heartbeat_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL
);
ALTER TABLE private.worker_leases ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.worker_leases FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
