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
