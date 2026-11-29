BEGIN;
CREATE TABLE IF NOT EXISTS private.position_protection_authorizations (
 id uuid PRIMARY KEY,
 user_id uuid NOT NULL,
 account_id text NOT NULL,
 broker_server text NOT NULL,
 position_id text NOT NULL,
 position_ticket text NOT NULL,
 symbol text NOT NULL,
 volume numeric NOT NULL CHECK(volume>0),
 side text NOT NULL CHECK(side IN ('buy','sell')),
 previous_sl numeric NOT NULL CHECK(previous_sl>0),
 target_sl numeric NOT NULL CHECK(target_sl>0),
 take_profit numeric NOT NULL CHECK(take_profit>0),
 worker_instance_id uuid NOT NULL,
 worker_generation bigint NOT NULL CHECK(worker_generation>0),
 controls_revision bigint NOT NULL CHECK(controls_revision>=0),
 status text NOT NULL DEFAULT 'reserved' CHECK(status IN ('reserved','submitting','confirmed','unknown','rejected')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL,
 CHECK(expires_at>created_at),
 CHECK((side='buy' AND target_sl>previous_sl) OR (side='sell' AND target_sl<previous_sl))
);
CREATE UNIQUE INDEX IF NOT EXISTS protection_one_unresolved ON private.position_protection_authorizations(account_id,broker_server,position_id) WHERE status IN ('reserved','submitting','unknown');
ALTER TABLE private.position_protection_authorizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.position_protection_authorizations FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
