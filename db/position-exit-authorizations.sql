CREATE TABLE IF NOT EXISTS private.position_exit_authorizations (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 account_id text NOT NULL,
 broker_server text NOT NULL,
 position_id text NOT NULL,
 position_ticket text NOT NULL,
 symbol text NOT NULL,
 volume numeric NOT NULL CHECK(volume > 0),
 worker_instance_id uuid NOT NULL,
 worker_generation bigint NOT NULL CHECK(worker_generation > 0),
 controls_revision bigint NOT NULL CHECK(controls_revision >= 0),
 candle_time bigint NOT NULL CHECK(candle_time > 0 AND candle_time % 60000 = 0),
 reason text NOT NULL,
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','submitting','confirmed','unknown','rejected')),
 broker_deal_id text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at > created_at),
 CHECK(status <> 'confirmed' OR broker_deal_id IS NOT NULL),
 UNIQUE(user_id,account_id,broker_server,position_id,candle_time)
);
CREATE UNIQUE INDEX IF NOT EXISTS position_exit_one_unresolved
 ON private.position_exit_authorizations(account_id,broker_server,position_id)
 WHERE status IN ('reserved','submitting','unknown');
ALTER TABLE private.position_exit_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.position_exit_authorizations FROM PUBLIC, anon, authenticated, service_role;
