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
