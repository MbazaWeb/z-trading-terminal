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
