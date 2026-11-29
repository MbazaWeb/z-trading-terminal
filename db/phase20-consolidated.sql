BEGIN;

-- manual-execution-authorization
BEGIN;
ALTER TABLE private.execution_reservations
 ADD COLUMN IF NOT EXISTS authorization_kind text NOT NULL DEFAULT 'worker'
 CHECK (authorization_kind IN ('worker','manual'));
COMMIT;


-- ai-decision-events
CREATE TABLE IF NOT EXISTS private.ai_decision_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 user_id uuid NOT NULL,
 account_id text NOT NULL,
 symbol text NOT NULL,
 status text NOT NULL,
 reason text NOT NULL,
 evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE private.ai_decision_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ai_decision_events FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX IF NOT EXISTS ai_decision_events_scope_time
 ON private.ai_decision_events(user_id,account_id,created_at DESC);


-- position-exit-signals
CREATE TABLE IF NOT EXISTS private.position_exit_signals (
 user_id uuid NOT NULL,
 account_id text NOT NULL,
 position_id text NOT NULL,
 symbol text NOT NULL,
 candle_time bigint NOT NULL CHECK (candle_time > 0 AND candle_time % 60000 = 0),
 action text NOT NULL CHECK (action IN ('BUY','SELL','HOLD')),
 confidence double precision NOT NULL CHECK (confidence BETWEEN 0 AND 1),
 agreeing_strategies integer NOT NULL CHECK (agreeing_strategies >= 0),
 opposing_strategies integer NOT NULL CHECK (opposing_strategies >= 0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(user_id,account_id,position_id,symbol,candle_time)
);
ALTER TABLE private.position_exit_signals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.position_exit_signals FROM PUBLIC, anon, authenticated, service_role;


-- position-exit-authorizations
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


-- exit-settlements
CREATE TABLE IF NOT EXISTS private.exit_settlements (
 authorization_id uuid PRIMARY KEY REFERENCES private.position_exit_authorizations(id),
 account_id text NOT NULL,
 broker_server text NOT NULL,
 broker_deal_id text NOT NULL,
 closing_deal_net numeric NOT NULL,
 currency text NOT NULL,
 settled_at timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE(account_id,broker_server,broker_deal_id)
);
ALTER TABLE private.exit_settlements ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.exit_settlements FROM PUBLIC,anon,authenticated,service_role;


-- position-performance
CREATE TABLE IF NOT EXISTS private.position_performance (
 user_id uuid NOT NULL,
 account_id text NOT NULL,
 broker_server text NOT NULL,
 position_id text NOT NULL,
 symbol text NOT NULL,
 entry_deal_id text NOT NULL,
 exit_deal_id text NOT NULL,
 currency text NOT NULL,
 net_pnl numeric NOT NULL,
 opened_at timestamptz NOT NULL,
 settled_at timestamptz NOT NULL,
 strategy text NOT NULL DEFAULT 'UNATTRIBUTED',
 evidence jsonb NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(account_id,broker_server,position_id),
 UNIQUE(account_id,broker_server,entry_deal_id),
 UNIQUE(account_id,broker_server,exit_deal_id),
 CHECK(settled_at>=opened_at)
);
ALTER TABLE private.position_performance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.position_performance FROM PUBLIC,anon,authenticated,service_role;


-- execution-evidence
ALTER TABLE private.execution_reservations ADD COLUMN IF NOT EXISTS decision_evidence jsonb;


COMMIT;
