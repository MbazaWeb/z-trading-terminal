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
