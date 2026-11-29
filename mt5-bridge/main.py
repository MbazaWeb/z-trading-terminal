import os
import secrets
import threading
from contextlib import contextmanager
from pathlib import Path

import MetaTrader5 as mt5
from dotenv import load_dotenv
from fastapi import FastAPI, Header, HTTPException, Depends

load_dotenv(Path(__file__).resolve().parent.parent / ".env.local")

app = FastAPI(
    title="Z Trading MT5 Bridge",
    version="1.0.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None
)

KEY = os.getenv("MT5_BRIDGE_KEY", "").strip()
LOCK = threading.RLock()

def authenticate(
    x_bridge_key: str = Header(default="")
):
    if not KEY or len(KEY) < 32:
        raise HTTPException(503, "Bridge key not configured")

    if not secrets.compare_digest(
        x_bridge_key.encode(), KEY.encode()
    ):
        raise HTTPException(401, "Unauthorized")

_BROKER_CONTEXT = threading.local()

@contextmanager
def broker(*, allow_real=False):
    with LOCK:
        depth = getattr(_BROKER_CONTEXT, "depth", 0)
        if depth == 0 and not mt5.initialize():
            raise HTTPException(503, "MT5 unavailable")
        _BROKER_CONTEXT.depth = depth + 1
        try:
            account = mt5.account_info()

            if account is None:
                raise HTTPException(503, "No MT5 account")

            if account.trade_mode != mt5.ACCOUNT_TRADE_MODE_DEMO:
                if not allow_real or account.trade_mode != mt5.ACCOUNT_TRADE_MODE_REAL:
                    raise HTTPException(403, "Account mode not authorized")

            expected_login = os.getenv("MT5_LOGIN", "").strip()
            expected_server = os.getenv("MT5_SERVER", "").strip()

            if not expected_login or not expected_server:
                raise HTTPException(503, "Account binding missing")

            if str(account.login) != expected_login:
                raise HTTPException(403, "Account mismatch")

            if account.server != expected_server:
                raise HTTPException(403, "Server mismatch")

            yield account
        finally:
            _BROKER_CONTEXT.depth = depth
            if depth == 0:
                mt5.shutdown()

@app.get("/health", dependencies=[Depends(authenticate)])
def health():
    with broker() as account:
        return {
            "ok": True,
            "connected": True,
            "provider": "mt5",
            "mode": "demo",
            "server": account.server,
            "tradeAllowed": account.trade_allowed,
            "expertAllowed": account.trade_expert
        }

@app.get("/account", dependencies=[Depends(authenticate)])
def account_info():
    with broker() as account:
        return {
            "login": str(account.login),
            "server": account.server,
            "currency": account.currency,
            "balance": account.balance,
            "equity": account.equity,
            "margin": account.margin,
            "freeMargin": account.margin_free,
            "leverage": account.leverage,
            "tradeAllowed": account.trade_allowed,
            "accountType": "demo"
        }

@app.get("/symbols", dependencies=[Depends(authenticate)])
def symbols():
    with broker():
        items = mt5.symbols_get()

        if items is None:
            raise HTTPException(503, "Symbol lookup failed")

        return {
            "symbols": [
                {
                    "symbol": s.name,
                    "description": s.description,
                    "minVolume": s.volume_min,
                    "maxVolume": s.volume_max,
                    "volumeStep": s.volume_step,
                    "contractSize": s.trade_contract_size,
                    "tickSize": s.trade_tick_size,
                    "tradeMode": s.trade_mode
                }
                for s in items
                if s.trade_mode != mt5.SYMBOL_TRADE_MODE_DISABLED
            ]
        }

@app.get("/tick", dependencies=[Depends(authenticate)])
def tick(symbol: str):
    with broker():
        if not mt5.symbol_select(symbol, True):
            raise HTTPException(404, "Symbol unavailable")

        data = mt5.symbol_info_tick(symbol)

        if data is None or data.bid <= 0 or data.ask <= 0 or data.time <= 0:
            raise HTTPException(503, "Price unavailable")

        return {
            "symbol": symbol,
            "bid": data.bid,
            "ask": data.ask,
            "spread": data.ask - data.bid,
            "time": data.time
        }

@app.get("/positions", dependencies=[Depends(authenticate)])
def positions():
    with broker():
        items = mt5.positions_get()

        if items is None:
            raise HTTPException(503, "Position lookup failed")

        return {
            "positions": [
                {
                    "id": str(p.ticket),
                    "symbol": p.symbol,
                    "side": "buy" if p.type == 0 else "sell",
                    "volume": p.volume,
                    "openPrice": p.price_open,
                    "currentPrice": p.price_current,
                    "profit": p.profit,
                    "stopLoss": p.sl,
                    "takeProfit": p.tp,
                    "openedAt": p.time * 1000
                }
                for p in items
            ]
        }



@app.get("/recent-positions", dependencies=[Depends(authenticate)])
def recent_positions():
    from datetime import datetime, timedelta, timezone
    with broker():
        account = mt5.account_info()
        now = datetime.now(timezone.utc)
        active = mt5.positions_get()
        deals = mt5.history_deals_get(now - timedelta(days=30), now)
        if active is None or deals is None:
            raise HTTPException(503, "Trade history unavailable")
        active_ids = {p.identifier for p in active}
        rows = [{"id": str(p.identifier), "positionTicket": str(p.ticket), "stopLoss": p.sl, "takeProfit": p.tp, "symbol": p.symbol,
                 "side": "buy" if p.type == 0 else "sell", "volume": p.volume,
                 "openedAt": p.time * 1000, "closedAt": None, "status": "open",
                 "pnl": p.profit + p.swap} for p in active]
        ids = {d.position_id for d in deals if d.position_id and d.entry == mt5.DEAL_ENTRY_OUT}
        for pid in sorted(ids - active_ids)[:500]:
            history = mt5.history_deals_get(position=pid)
            if history is None:
                raise HTTPException(503, "Incomplete position history")
            fills = sorted([d for d in history if d.type in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL)], key=lambda d: (d.time_msc,d.ticket))
            if not fills or any(d.entry not in (mt5.DEAL_ENTRY_IN,mt5.DEAL_ENTRY_OUT) for d in fills):
                continue
            entries = [d for d in fills if d.entry == mt5.DEAL_ENTRY_IN]
            exits = [d for d in fills if d.entry == mt5.DEAL_ENTRY_OUT]
            if not entries or not exits or abs(sum(d.volume for d in entries)-sum(d.volume for d in exits))>1e-8:
                continue
            if exits[-1].time < (now-timedelta(days=30)).timestamp():
                continue
            rows.append({"id":str(pid),"symbol":entries[0].symbol,
                         "side":"buy" if entries[0].type==mt5.DEAL_TYPE_BUY else "sell",
                         "volume":sum(d.volume for d in entries),"openedAt":entries[0].time_msc,
                         "closedAt":exits[-1].time_msc,"status":"closed",
                         "pnl":sum(d.profit+d.commission+d.swap+d.fee for d in history)})
        rows.sort(key=lambda r:r["closedAt"] or r["openedAt"],reverse=True)
        return {"login":str(account.login),"server":account.server,"currency":account.currency,
                "rows":rows[:100],"historyDays":30}



@app.get("/candles", dependencies=[Depends(authenticate)])
def historical_candles(symbol: str, interval: str = "1m", limit: int = 200):
    import math
    import re
    import time
    frames = {"1m": mt5.TIMEFRAME_M1, "5m": mt5.TIMEFRAME_M5,
              "15m": mt5.TIMEFRAME_M15, "30m": mt5.TIMEFRAME_M30,
              "1h": mt5.TIMEFRAME_H1, "4h": mt5.TIMEFRAME_H4,
              "1d": mt5.TIMEFRAME_D1, "1w": mt5.TIMEFRAME_W1}
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,32}", symbol) or interval not in frames or not 1 <= limit <= 1000:
        raise HTTPException(400, "Unsupported chart request")
    with broker():
        if not mt5.symbol_select(symbol, True):
            raise HTTPException(404, "Symbol unavailable")
        info = mt5.symbol_info(symbol)
        if info is None or info.trade_mode == mt5.SYMBOL_TRADE_MODE_DISABLED:
            raise HTTPException(404, "Broker instrument unavailable")
        rates = mt5.copy_rates_from_pos(symbol, frames[interval], 1, limit)
        if rates is None or len(rates) == 0:
            raise HTTPException(503, "Historical candles unavailable")
        candles = []
        for r in rates:
            c = {"time": int(r["time"]) * 1000, "open": float(r["open"]),
                 "high": float(r["high"]), "low": float(r["low"]),
                 "close": float(r["close"]), "volume": int(r["tick_volume"])}
            if not all(math.isfinite(c[k]) and c[k] > 0 for k in ("open","high","low","close")) or c["low"] > min(c["open"],c["close"]) or c["high"] < max(c["open"],c["close"]) or c["volume"] < 0 or not 0 < c["time"] <= time.time()*1000 or (candles and c["time"] <= candles[-1]["time"]):
                raise HTTPException(503, "Invalid historical candles")
            candles.append(c)
        account = mt5.account_info()
        return {"symbol":symbol,"interval":interval,"login":str(account.login),
                "server":account.server,"candles":candles,"executable":False}


@app.get("/market", dependencies=[Depends(authenticate)])
def market(symbol: str):
    import time
    import math
    with broker():
        if not mt5.symbol_select(symbol, True):
            raise HTTPException(404, "Symbol unavailable")
        info = mt5.symbol_info(symbol)
        tick = mt5.symbol_info_tick(symbol)
        now = time.time()
        if info is None or tick is None or info.trade_mode != mt5.SYMBOL_TRADE_MODE_FULL:
            raise HTTPException(503, "Market unavailable")
        if not all(math.isfinite(x) for x in (tick.bid, tick.ask)) or not 0 < tick.bid <= tick.ask or not 0 <= now - tick.time <= 60:
            raise HTTPException(503, "Stale or invalid quote")
        rates = mt5.copy_rates_from_pos(symbol, mt5.TIMEFRAME_M1, 1, 150)
        if rates is None or len(rates) < 50:
            raise HTTPException(503, "Insufficient closed candles")
        candles = [{"time": int(r["time"]) * 1000, "open": float(r["open"]),
                    "high": float(r["high"]), "low": float(r["low"]),
                    "close": float(r["close"]), "volume": int(r["tick_volume"])} for r in rates]
        if not 0 <= now - candles[-1]["time"] / 1000 - 60 <= 120:
            raise HTTPException(503, "Stale candle history")
        return {"symbol": symbol, "bid": tick.bid, "ask": tick.ask,
                "observedAt": tick.time * 1000, "candles": candles,
                "volumeType": "tick_count", "provider": "mt5", "accountType": "demo"}

from pydantic import BaseModel, Field
from typing import Literal
import math
import time

class PreflightRequest(BaseModel):
    symbol: str = Field(pattern=r"^[A-Za-z0-9._-]{1,32}$")
    side: Literal["buy", "sell"]
    volume: float = Field(gt=0, allow_inf_nan=False)
    stopLoss: float = Field(gt=0, allow_inf_nan=False)
    takeProfit: float = Field(gt=0, allow_inf_nan=False)

@app.post("/preflight", dependencies=[Depends(authenticate)])
def preflight(order: PreflightRequest):
    with broker() as account:
        if not account.trade_allowed or not account.trade_expert:
            raise HTTPException(403, "Trading unavailable")
        if not mt5.symbol_select(order.symbol, True):
            raise HTTPException(404, "Symbol unavailable")
        info = mt5.symbol_info(order.symbol)
        tick = mt5.symbol_info_tick(order.symbol)
        if info is None or tick is None or info.trade_mode != mt5.SYMBOL_TRADE_MODE_FULL:
            raise HTTPException(503, "Market unavailable")
        if not all(math.isfinite(x) for x in (tick.bid, tick.ask)) or not 0 < tick.bid <= tick.ask or not 0 <= time.time() - tick.time <= 10:
            raise HTTPException(503, "Invalid or stale quote")
        if info.volume_step <= 0 or not info.volume_min <= order.volume <= info.volume_max:
            raise HTTPException(422, "Invalid volume")
        steps = (order.volume - info.volume_min) / info.volume_step
        if abs(steps - round(steps)) > 1e-7:
            raise HTTPException(422, "Invalid volume step")
        buy = order.side == "buy"
        kind = mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL
        entry = tick.ask if buy else tick.bid
        distance = tick.bid - order.stopLoss if buy else order.stopLoss - tick.ask
        reward = order.takeProfit - entry if buy else entry - order.takeProfit
        risk = entry - order.stopLoss if buy else order.stopLoss - entry
        if distance <= 0 or distance < info.trade_stops_level * info.point or reward < 1.5 * risk:
            raise HTTPException(422, "Invalid protective levels")
        margin = mt5.order_calc_margin(kind, order.symbol, order.volume, entry)
        pnl = mt5.order_calc_profit(kind, order.symbol, order.volume, entry, order.stopLoss)
        if margin is None or pnl is None or not all(math.isfinite(x) for x in (margin, pnl, account.equity, account.margin_free)) or margin <= 0 or pnl >= 0:
            raise HTTPException(503, "Broker calculation unavailable")
        if margin > account.margin_free * 0.8 or -pnl > account.equity * 0.02:
            raise HTTPException(422, "Broker risk limit exceeded")
        return {"symbol": order.symbol, "side": order.side, "volume": order.volume,
                "entry": entry, "margin": margin, "estimatedStopLoss": -pnl,
                "currency": account.currency, "observedAt": tick.time * 1000,
                "accountType": "demo", "executable": False}

@app.post("/order-check", dependencies=[Depends(authenticate)])
def order_check(order: PreflightRequest):
    # Read-only validation; never sends an order.
    with LOCK:
        estimate = preflight(order)
        with broker() as account:
            info = mt5.symbol_info(order.symbol)
            tick = mt5.symbol_info_tick(order.symbol)
            if info is None or tick is None or not account.trade_allowed or not account.trade_expert:
                raise HTTPException(503, "Trading unavailable")
            if not 0 <= time.time() - tick.time <= 10:
                raise HTTPException(503, "Stale quote")
            buy = order.side == "buy"
            entry = tick.ask if buy else tick.bid
            if not math.isfinite(entry) or entry <= 0 or entry != estimate["entry"]:
                raise HTTPException(409, "Quote changed; repeat preflight")
            kind = mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL
            request = {"action": mt5.TRADE_ACTION_DEAL, "symbol": order.symbol,
                       "volume": order.volume, "type": kind, "price": entry,
                       "sl": order.stopLoss, "tp": order.takeProfit,
                       "type_time": mt5.ORDER_TIME_GTC}
            if info.filling_mode & 1:
                request["type_filling"] = mt5.ORDER_FILLING_FOK
            elif info.filling_mode & 2:
                request["type_filling"] = mt5.ORDER_FILLING_IOC
            else:
                raise HTTPException(422, "Unsupported filling policy")
            result = mt5.order_check(request)
            if result is None or result.retcode != 0:
                raise HTTPException(422, "Broker order check rejected")
            return {**estimate, "brokerCheckPassed": True, "executable": False}

from request_ledger import reserve_request, record_outcome
from uuid import UUID
import hashlib
import json

class SubmissionRequest(PreflightRequest):
    requestId: UUID

_AUTH_LOCK = threading.RLock()
_AUTH_CONN = None
_AUTH_DSN = None


@contextmanager
def authorization_connection(dsn, *, warmup=False):
    """Reuse a restricted session; never reconnect on the submission path."""
    global _AUTH_CONN, _AUTH_DSN
    import psycopg
    with _AUTH_LOCK:
        if _AUTH_CONN is not None and (_AUTH_CONN.closed or _AUTH_DSN != dsn):
            _AUTH_CONN.close()
            _AUTH_CONN = None
        if _AUTH_CONN is None:
            if not warmup:
                raise RuntimeError("Authorization connection not warmed")
            _AUTH_CONN = psycopg.connect(dsn, connect_timeout=30,
                                         sslmode="verify-full", autocommit=True)
            _AUTH_DSN = dsn
        try:
            with _AUTH_CONN.transaction():
                with _AUTH_CONN.cursor() as cur:
                    # Static SQL only: simple-query protocol batches setup in
                    # one round trip. Identity is checked on every transaction,
                    # including when a pooler assigns a different backend.
                    cur.execute(
                        "SET TRANSACTION READ ONLY; "
                        "SET LOCAL statement_timeout = 2000; "
                        "SELECT current_user",
                        prepare=False,
                    )
                    if not cur.nextset() or not cur.nextset():
                        raise RuntimeError("Authorization setup incomplete")
                    if cur.fetchone()[0] != "zt_bridge_reader":
                        raise PermissionError("Unexpected database identity")
                yield _AUTH_CONN
        except PermissionError:
            raise
        except Exception:
            _AUTH_CONN.close()
            _AUTH_CONN = None
            raise


@app.post("/authorization/warmup", dependencies=[Depends(authenticate)])
def warm_authorization():
    dsn = os.getenv("MT5_AUTHORIZATION_DATABASE_URL", "").strip()
    if not dsn:
        raise HTTPException(503, "Reservation database not configured")
    try:
        with authorization_connection(dsn, warmup=True) as conn:
            with conn.cursor() as cur:
                cur.execute("SELECT 1")
                if cur.fetchone()[0] != 1:
                    raise RuntimeError("Authorization database unavailable")
        return {"ok": True, "readOnly": True}
    except Exception:
        raise HTTPException(503, "Reservation verification unavailable") from None


def verify_submission_authorization(order: SubmissionRequest, account_id: str):
    from reservation_authorization import verify_reservation
    dsn = os.getenv("MT5_AUTHORIZATION_DATABASE_URL", "").strip()
    owner = os.getenv("ZT_OWNER_USER_ID", "").strip()
    if not dsn or not owner:
        raise HTTPException(503, "Reservation database not configured")
    try:
        with authorization_connection(dsn) as conn:
            verify_reservation(conn, order.requestId, owner, account_id,
                               order.model_dump())
    except PermissionError:
        raise HTTPException(403, "Reservation authorization denied") from None
    except Exception:
        raise HTTPException(503, "Reservation verification unavailable") from None


def submit_demo_order(order: SubmissionRequest):
    # Internal transport only. Do not expose as an HTTP endpoint until
    # aggregate risk, emergency stop and reconciliation are integrated.
    if os.getenv("REAL_TRADING_ENABLED") != "false" or os.getenv("MT5_DEMO_EXECUTION") != "true":
        raise HTTPException(403, "Demo execution disabled")
    ledger_setting = os.getenv("MT5_REQUEST_LEDGER_PATH", "")
    ledger = Path(ledger_setting)
    if not ledger_setting or not ledger.is_absolute() or not ledger.parent.is_dir():
        raise HTTPException(503, "Durable ledger not configured")
    with LOCK:
        checked = order_check(order)
        with broker() as account:
            tick = mt5.symbol_info_tick(order.symbol)
            info = mt5.symbol_info(order.symbol)
            if tick is None or info is None or not account.trade_allowed or not account.trade_expert:
                raise HTTPException(503, "Broker unavailable")
            buy = order.side == "buy"
            entry = tick.ask if buy else tick.bid
            if entry != checked["entry"] or not 0 <= time.time()-tick.time <= 5:
                raise HTTPException(409, "Quote changed")
            if mt5.positions_get() is None or mt5.orders_get() is None:
                raise HTTPException(503, "Exposure unavailable")
            def verify_portfolio():
                positions = mt5.positions_get()
                orders = mt5.orders_get()
                if positions is None or orders is None or orders:
                    raise HTTPException(409, "Exposure requires reconciliation")
                limit = int(os.getenv("MT5_MAX_OPEN_POSITIONS", "1"))
                if not 1 <= limit <= 10 or len(positions) >= limit:
                    raise HTTPException(409, "Concurrent position limit reached")
                if positions and account.margin_mode != mt5.ACCOUNT_MARGIN_MODE_RETAIL_HEDGING:
                    raise HTTPException(409, "Multiple positions require hedging account")
                if any(p.symbol == order.symbol for p in positions):
                    raise HTTPException(409, "Existing exposure in this market")
                risk = account_risk()
                costs_per_lot = float(os.getenv("AI_ESTIMATED_COSTS_PER_LOT", "0"))
                daily_limit = float(os.getenv("AI_DAILY_LOSS_LIMIT_ACCOUNT_CURRENCY", "0"))
                total = risk["openRisk"] + checked["estimatedStopLoss"] + costs_per_lot * (order.volume + sum(p.volume for p in positions))
                budget = min(risk["equity"] * 0.02, daily_limit + min(0, risk["dailyRealizedPnl"]))
                if not all(math.isfinite(v) for v in (total,budget,costs_per_lot)) or costs_per_lot <= 0 or total > budget:
                    raise HTTPException(422, "Aggregate portfolio risk limit exceeded")
                if checked["margin"] > risk["freeMargin"] * 0.8:
                    raise HTTPException(422, "Insufficient portfolio margin")
            verify_portfolio()
            request = {"action": mt5.TRADE_ACTION_DEAL, "symbol": order.symbol,
                       "volume": order.volume, "type": mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL,
                       "price": entry, "sl": order.stopLoss, "tp": order.takeProfit,
                       "type_time": mt5.ORDER_TIME_GTC, "comment": str(order.requestId).replace("-", "")[:24]}
            if not info.filling_mode & 1:
                raise HTTPException(422, "FOK filling required")
            request["type_filling"] = mt5.ORDER_FILLING_FOK
            check = mt5.order_check(request)
            if check is None or check.retcode != 0:
                raise HTTPException(422, "Broker rejected order check")
            # Internal transport: callers must enforce controller authorization.
            daily = float(os.getenv("AI_DAILY_LOSS_LIMIT_ACCOUNT_CURRENCY", "0"))
            costs = float(os.getenv("AI_ESTIMATED_COSTS_PER_LOT", "0")) * order.volume
            now = datetime.now(timezone.utc)
            deals = mt5.history_deals_get(now.replace(hour=0, minute=0, second=0, microsecond=0), now)
            if deals is None or not math.isfinite(daily) or daily <= 0 or not math.isfinite(costs) or costs <= 0:
                raise HTTPException(503, "Daily risk evidence unavailable")
            pnl = sum(d.profit + d.commission + d.swap + d.fee for d in deals
                      if d.type in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL))
            if any(d.type not in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL, mt5.DEAL_TYPE_BALANCE, mt5.DEAL_TYPE_CREDIT) for d in deals):
                raise HTTPException(503, "Unclassified account transaction")
            if not math.isfinite(pnl) or checked["estimatedStopLoss"] + costs > min(daily + min(0, pnl), account.equity * 0.02):
                raise HTTPException(422, "Daily risk limit exceeded")
            verify_submission_authorization(order, str(account.login))
            fingerprint = hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()
            reserve_request(ledger, str(order.requestId), f"{account.server}:{account.login}", fingerprint)
            broker_id = None
            try:
                verify_submission_authorization(order, str(account.login))
                verify_portfolio()
                if not 0 <= time.time()-tick.time <= 5:
                    raise HTTPException(409, "Quote expired during authorization")
                result = mt5.order_send(request)
                if (result is not None and result.retcode == mt5.TRADE_RETCODE_DONE
                    and result.order > 0 and result.deal > 0
                    and math.isclose(result.volume, order.volume, rel_tol=0, abs_tol=1e-8)):
                    confirmed = mt5.history_deals_get(ticket=result.order)
                    if confirmed is not None:
                        matches = [d for d in confirmed if d.ticket == result.deal
                                   and d.order == result.order and d.symbol == order.symbol
                                   and d.type == request["type"] and d.entry == mt5.DEAL_ENTRY_IN
                                   and math.isclose(d.volume, order.volume, rel_tol=0, abs_tol=1e-8)]
                        if len(matches) == 1:
                            broker_id = str(result.order)
            finally:
                record_outcome(ledger, str(order.requestId), broker_id)
            return {"status": "confirmed", "brokerOrderId": broker_id} if broker_id else {"status": "unknown"}

@app.get("/risk-specs", dependencies=[Depends(authenticate)])
def risk_specs(symbol: str):
    with broker() as account:
        if not mt5.symbol_select(symbol, True):
            raise HTTPException(404, "Symbol unavailable")
        info = mt5.symbol_info(symbol)
        if info is None or info.trade_mode != mt5.SYMBOL_TRADE_MODE_FULL:
            raise HTTPException(503, "Symbol unavailable")
        values = {"tickSize": info.trade_tick_size,
                  "lossTickValue": info.trade_tick_value_loss,
                  "minVolume": info.volume_min, "maxVolume": info.volume_max,
                  "volumeStep": info.volume_step, "point": info.point,
                  "contractSize": info.trade_contract_size}
        if not all(math.isfinite(v) and v > 0 for v in values.values()):
            raise HTTPException(503, "Invalid broker specifications")
        if info.volume_max < info.volume_min or info.trade_stops_level < 0:
            raise HTTPException(503, "Invalid broker constraints")
        return {**values, "symbol": symbol, "currency": account.currency,
                "login": str(account.login), "server": account.server,
                "minStopDistance": info.trade_stops_level * info.point,
                "observedAt": int(time.time() * 1000), "accountType": "demo"}

@app.get("/account-risk", dependencies=[Depends(authenticate)])
def account_risk():
    from datetime import datetime, timezone
    with broker() as account:
        now = datetime.now(timezone.utc)
        start = now.replace(hour=0, minute=0, second=0, microsecond=0)
        deals = mt5.history_deals_get(start, now)
        positions = mt5.positions_get()
        orders = mt5.orders_get()
        if deals is None or positions is None or orders is None:
            raise HTTPException(503, "Account risk history unavailable")
        if orders:
            raise HTTPException(409, "Pending orders require risk reconciliation")
        pnl = 0.0
        for deal in deals:
            if deal.type in (mt5.DEAL_TYPE_BUY, mt5.DEAL_TYPE_SELL):
                pnl += deal.profit + deal.commission + deal.swap + deal.fee
            elif deal.type not in (mt5.DEAL_TYPE_BALANCE, mt5.DEAL_TYPE_CREDIT):
                raise HTTPException(503, "Unclassified account transaction")
        exposure = 0.0
        for p in positions:
            tick = mt5.symbol_info_tick(p.symbol)
            if tick is None or not 0 <= time.time()-tick.time <= 10 or not math.isfinite(p.sl) or p.sl <= 0:
                raise HTTPException(503, "Unprotected position or stale quote")
            if p.type not in (mt5.POSITION_TYPE_BUY, mt5.POSITION_TYPE_SELL):
                raise HTTPException(503, "Unsupported position")
            buy = p.type == mt5.POSITION_TYPE_BUY
            price = tick.bid if buy else tick.ask
            if not math.isfinite(price) or price <= 0 or (buy and p.sl >= price) or (not buy and p.sl <= price):
                raise HTTPException(503, "Invalid position protection")
            loss = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY if buy else mt5.ORDER_TYPE_SELL,
                                         p.symbol, p.volume, price, p.sl)
            if loss is None or not math.isfinite(loss) or loss >= 0:
                raise HTTPException(503, "Position risk unavailable")
            exposure += -loss
        if not all(math.isfinite(v) for v in (pnl, exposure, account.equity, account.margin_free)):
            raise HTTPException(503, "Invalid account risk")
        return {"login": str(account.login), "server": account.server,
                "currency": account.currency, "accountType": "demo",
                "equity": account.equity, "freeMargin": account.margin_free,
                "dailyRealizedPnl": pnl, "openRisk": exposure,
                "openPositions": len(positions), "pendingOrders": len(orders),
                "dayStart": start.isoformat(), "observedAt": int(now.timestamp()*1000),
                "executable": False}


from reconciliation import match_deals
from datetime import datetime, timezone, timedelta

@app.get("/recovery-candidate", dependencies=[Depends(authenticate)])
def recovery_candidate(requestId: UUID, symbol: str, side: str):
    if side not in ("buy", "sell"):
        raise HTTPException(422, "Invalid side")
    # Diagnostic only: never changes the ledger or authorizes submission.
    with broker() as account:
        now = datetime.now(timezone.utc)
        deals = mt5.history_deals_get(now - timedelta(days=7), now)
        result = match_deals(str(requestId), deals, expected_symbol=symbol,
                             expected_type=mt5.DEAL_TYPE_BUY if side == "buy" else mt5.DEAL_TYPE_SELL)
        return {**result, "login": str(account.login), "server": account.server,
                "accountType": "demo", "historyWindowDays": 7, "executable": False}


@app.get("/verified-account", dependencies=[Depends(authenticate)])
def verified_account():
    # Read-only identity discovery. Existing execution routes remain demo-only.
    with broker(allow_real=True) as account:
        return {"login": str(account.login), "server": account.server,
                "accountType": "real" if account.trade_mode == mt5.ACCOUNT_TRADE_MODE_REAL else "demo",
                "currency": account.currency, "balance": account.balance,
                "equity": account.equity, "freeMargin": account.margin_free,
                "tradeAllowed": bool(account.trade_allowed), "executable": False}


def authenticate_execution(x_execution_key: str = Header(default="")):
    key = os.getenv("MT5_EXECUTION_KEY", "").strip()
    if len(key) < 32 or secrets.compare_digest(key.encode(), KEY.encode()):
        raise HTTPException(503, "Independent execution credential required")
    if not secrets.compare_digest(x_execution_key.encode(), key.encode()):
        raise HTTPException(403, "Execution authorization required")
    if os.getenv("MT5_DEMO_EXECUTION") != "true" or os.getenv("REAL_TRADING_ENABLED") != "false":
        raise HTTPException(403, "Execution release disabled")


@app.post("/submit-demo", dependencies=[Depends(authenticate), Depends(authenticate_execution)])
def submit_demo_endpoint(order: SubmissionRequest):
    if (os.getenv("MT5_SUBMISSION_ENDPOINT_ENABLED") != "true"
        or (os.getenv("ZT_WORKER_EXECUTION_ENABLED") != "true" and os.getenv("MT5_MANUAL_EXECUTION_ENABLED") != "true")
        or os.getenv("MT5_DEMO_EXECUTION") != "true"
        or os.getenv("REAL_TRADING_ENABLED") != "false"):
        raise HTTPException(403, "Submission endpoint disabled")
    # The transport independently verifies the persisted reservation twice.
    # Keep release disabled in the environment until integration tests pass.
    try:
        return submit_demo_order(order)
    except HTTPException:
        raise
    except Exception:
        # Never retry an ambiguous broker operation here.
        raise HTTPException(503, "Submission outcome requires reconciliation") from None


def authenticate_recovery(x_execution_key: str = Header(default="")):
    key = os.getenv("MT5_EXECUTION_KEY", "").strip()
    if len(key) < 32 or secrets.compare_digest(key.encode(), KEY.encode()):
        raise HTTPException(503, "Independent recovery credential required")
    if not secrets.compare_digest(x_execution_key.encode(), key.encode()):
        raise HTTPException(403, "Recovery authorization required")
    if os.getenv("REAL_TRADING_ENABLED") != "false":
        raise HTTPException(403, "Demo recovery only")


@app.post("/reconcile-demo", dependencies=[Depends(authenticate), Depends(authenticate_recovery)])
def reconcile_demo(requestId: UUID):
    from reservation_authorization import load_recovery_reservation
    from reconciliation import verify_recovery_deal
    from request_ledger import confirm_recovered_request
    dsn = os.getenv("MT5_AUTHORIZATION_DATABASE_URL", "").strip()
    owner = os.getenv("ZT_OWNER_USER_ID", "").strip()
    setting = os.getenv("MT5_REQUEST_LEDGER_PATH", "")
    ledger = Path(setting)
    if not dsn or not owner or not setting or not ledger.is_absolute() or not ledger.is_file():
        raise HTTPException(503, "Recovery configuration unavailable")
    with broker() as account:
        try:
            with authorization_connection(dsn) as conn:
                reservation = load_recovery_reservation(conn, requestId, owner, str(account.login))
            order = reservation["order"]
            now = datetime.now(timezone.utc)
            start = reservation["createdAt"]
            if start > now or now - start > timedelta(days=7):
                return {"status": "unresolved"}
            deals = mt5.history_deals_get(start, now)
            result = verify_recovery_deal(str(requestId), deals,
                expected_symbol=order["symbol"],
                expected_type=mt5.DEAL_TYPE_BUY if order["side"] == "buy" else mt5.DEAL_TYPE_SELL,
                expected_volume=order["volume"])
            if result["status"] != "verified_candidate":
                return {"status": "unresolved"}
            broker_id = result["brokerOrderId"]
            if reservation["brokerOrderId"] not in (None, broker_id):
                return {"status": "unresolved"}
            confirm_recovered_request(ledger, str(requestId),
                                      f"{account.server}:{account.login}", broker_id)
            return {"status": "confirmed", "requestId": str(requestId),
                    "brokerOrderId": broker_id, "login": str(account.login),
                    "server": account.server, "accountType": "demo"}
        except PermissionError:
            raise HTTPException(403, "Recovery reservation denied") from None
        except Exception:
            raise HTTPException(503, "Recovery evidence unavailable") from None


@app.post("/close-demo", dependencies=[Depends(authenticate), Depends(authenticate_execution)])
def close_demo(positionTicket: str, expectedVolume: float, expectedIdentifier: str):
    return close_position(positionTicket, expectedVolume, expectedIdentifier, automatic=False)


def close_position(positionTicket: str, expectedVolume: float, expectedIdentifier: str, automatic: bool, authorization_id=None):
    import math
    import time
    if os.getenv("MT5_AUTO_EXIT_ENABLED" if automatic else "MT5_MANUAL_CLOSE_ENABLED") != "true":
        raise HTTPException(403, "Manual closing disabled")
    if not all(v.isascii() and v.isdecimal() and 0 < int(v) < 2**64 for v in (positionTicket, expectedIdentifier)) or not math.isfinite(expectedVolume) or expectedVolume <= 0:
        raise HTTPException(400, "Invalid position confirmation")
    with broker() as account:
        if not account.trade_allowed or not account.trade_expert:
            raise HTTPException(403, "Broker trading unavailable")
        rows = mt5.positions_get(ticket=int(positionTicket))
        if rows is None:
            raise HTTPException(503, "Position lookup unavailable")
        if len(rows) != 1:
            raise HTTPException(409, "Position no longer available")
        p = rows[0]
        if str(p.identifier) != expectedIdentifier or abs(p.volume-expectedVolume)>1e-9:
            raise HTTPException(409, "Position changed; refresh confirmation")
        if p.type not in (mt5.POSITION_TYPE_BUY, mt5.POSITION_TYPE_SELL):
            raise HTTPException(409, "Unsupported position type")
        spec = mt5.symbol_info(p.symbol)
        tick = mt5.symbol_info_tick(p.symbol)
        if spec is None or tick is None or not (spec.filling_mode & 1) or not 0 <= time.time()-tick.time <= 5:
            raise HTTPException(409, "Fresh FOK closing quote unavailable")
        sell = p.type == mt5.POSITION_TYPE_BUY
        price = tick.bid if sell else tick.ask
        if not math.isfinite(price) or price <= 0:
            raise HTTPException(409, "Invalid closing quote")
        request = {"action":mt5.TRADE_ACTION_DEAL,"position":p.ticket,"symbol":p.symbol,
                   "volume":p.volume,"type":mt5.ORDER_TYPE_SELL if sell else mt5.ORDER_TYPE_BUY,
                   "price":price,"deviation":10,"type_filling":mt5.ORDER_FILLING_FOK}
        check = mt5.order_check(request)
        if check is None or check.retcode != 0:
            raise HTTPException(409, "Broker close preflight rejected")
        latest = mt5.positions_get(ticket=p.ticket)
        if latest is None or len(latest)!=1 or latest[0].identifier!=p.identifier or latest[0].volume!=p.volume or latest[0].type!=p.type or time.time()-tick.time>5:
            raise HTTPException(409, "Position or quote changed")
        if automatic:
            verify_auto_exit(authorization_id, account, p)
        request["comment"] = "ztc" + secrets.token_hex(10)
        journal, mutation = reserve_position_mutation(account, p, "close", {**request, "exitSource":"automatic" if automatic else "manual", **({"exitAuthorizationId":str(authorization_id)} if automatic else {})})
        if not 0 <= time.time()-tick.time <= 5:
            return {"status":"unknown","positionTicket":positionTicket}
        try:
            if automatic:
                verify_auto_exit(authorization_id, account, p)
                if not 0 <= time.time()-tick.time <= 5:
                    return {"status":"unknown","positionTicket":positionTicket}
            result = mt5.order_send(request)
            if result is None or result.retcode != mt5.TRADE_RETCODE_DONE or not result.deal:
                return {"status":"unknown","positionTicket":positionTicket}
            deals = mt5.history_deals_get(ticket=result.deal)
            remaining = mt5.positions_get(ticket=p.ticket)
            if deals is None or len(deals)!=1 or remaining is None or len(remaining)!=0:
                return {"status":"unknown","positionTicket":positionTicket}
            d=deals[0]
            if d.position_id!=p.identifier or d.entry!=mt5.DEAL_ENTRY_OUT or d.symbol!=p.symbol or abs(d.volume-p.volume)>1e-9 or d.type!=(mt5.DEAL_TYPE_SELL if sell else mt5.DEAL_TYPE_BUY):
                return {"status":"unknown","positionTicket":positionTicket}
            evidence={"status":"confirmed","positionTicket":positionTicket,"dealId":str(d.ticket)}
            confirm_position_mutation(journal, mutation, evidence)
            return evidence
        except Exception:
            return {"status":"unknown","positionTicket":positionTicket}


@app.post("/protect-demo", dependencies=[Depends(authenticate), Depends(authenticate_execution)])
def protect_demo(positionTicket: str, expectedIdentifier: str, stopLoss: float, takeProfit: float):
    return modify_protection(positionTicket, expectedIdentifier, stopLoss, takeProfit, automatic=False)


def modify_protection(positionTicket: str, expectedIdentifier: str, stopLoss: float, takeProfit: float, automatic: bool, authorization_id=None):
    import math
    import time
    if automatic and (authorization_id is None or os.getenv("MT5_DEMO_EXECUTION")!="true"):
        raise HTTPException(403, "Automatic protection requires verified worker authorization")
    if os.getenv("REAL_TRADING_ENABLED") != "false":
        raise HTTPException(403, "Demo-only protection required")
    if os.getenv("MT5_AUTO_PROTECTION_ENABLED" if automatic else "MT5_MANUAL_PROTECTION_ENABLED") != "true":
        raise HTTPException(403, "Protection modification disabled")
    if not all(v.isascii() and v.isdecimal() and 0 < int(v) < 2**64 for v in (positionTicket, expectedIdentifier)) or not all(math.isfinite(v) and v > 0 for v in (stopLoss,takeProfit)):
        raise HTTPException(400, "Invalid protection request")
    with broker() as account:
        if not account.trade_allowed or not account.trade_expert:
            raise HTTPException(403, "Broker trading unavailable")
        rows=mt5.positions_get(ticket=int(positionTicket))
        if rows is None or len(rows)!=1 or str(rows[0].identifier)!=expectedIdentifier:
            raise HTTPException(409, "Position unavailable or changed")
        p=rows[0]
        spec=mt5.symbol_info(p.symbol)
        tick=mt5.symbol_info_tick(p.symbol)
        if spec is None or tick is None or not 0<=time.time()-tick.time<=5 or spec.trade_tick_size<=0:
            raise HTTPException(409, "Fresh broker specifications unavailable")
        step=spec.trade_tick_size
        if any(abs(v/step-round(v/step))>1e-6 for v in (stopLoss,takeProfit)):
            raise HTTPException(409, "Levels must align with broker tick size")
        distance=max(spec.trade_stops_level,spec.trade_freeze_level)*spec.point
        if p.type==mt5.POSITION_TYPE_BUY:
            valid=stopLoss<tick.bid-distance and takeProfit>tick.bid+distance and p.sl>0 and stopLoss>=p.sl
        elif p.type==mt5.POSITION_TYPE_SELL:
            valid=stopLoss>tick.ask+distance and takeProfit<tick.ask-distance and p.sl>0 and stopLoss<=p.sl
        else:
            valid=False
        if not valid:
            raise HTTPException(409, "Levels invalid or stop loss would increase risk")
        if automatic and (takeProfit != p.tp or stopLoss == p.sl):
            raise HTTPException(409, "Automatic protection must tighten SL and preserve TP")
        req={"action":mt5.TRADE_ACTION_SLTP,"position":p.ticket,"symbol":p.symbol,"sl":stopLoss,"tp":takeProfit}
        check=mt5.order_check(req)
        if check is None or check.retcode!=0:
            raise HTTPException(409, "Broker protection preflight rejected")
        latest=mt5.positions_get(ticket=p.ticket)
        if latest is None or len(latest)!=1 or latest[0].identifier!=p.identifier or latest[0].sl!=p.sl or latest[0].tp!=p.tp or latest[0].volume!=p.volume or latest[0].type!=p.type or time.time()-tick.time>5:
            raise HTTPException(409, "Position changed; refresh")
        payload=dict(req)
        if automatic:
            verify_auto_protection(authorization_id,account,p,stopLoss,takeProfit)
            payload["protectionAuthorizationId"]=str(authorization_id)
        journal, mutation = reserve_position_mutation(account, p, "protect", payload)
        if automatic:
            verify_auto_protection(authorization_id,account,p,stopLoss,takeProfit)
        if not 0 <= time.time()-tick.time <= 5:
            return {"status":"unknown","positionTicket":positionTicket}
        try:
            result=mt5.order_send(req)
            after=mt5.positions_get(ticket=p.ticket)
            if result is not None and result.retcode==mt5.TRADE_RETCODE_DONE and after is not None and len(after)==1 and after[0].identifier==p.identifier and abs(after[0].sl-stopLoss)<step/10 and abs(after[0].tp-takeProfit)<step/10:
                evidence={"status":"confirmed","positionTicket":positionTicket,"stopLoss":after[0].sl,"takeProfit":after[0].tp}
                confirm_position_mutation(journal, mutation, evidence)
                return evidence
        except Exception:
            pass
        return {"status":"unknown","positionTicket":positionTicket}


def reserve_position_mutation(account, position, kind, payload):
    from position_mutations import reserve
    import sqlite3
    setting=os.getenv("MT5_REQUEST_LEDGER_PATH","")
    if not setting:
        raise HTTPException(503,"Durable mutation journal not configured")
    try:
        return setting,reserve(setting,str(account.login),account.server,str(position.identifier),str(position.ticket),kind,payload)
    except sqlite3.IntegrityError:
        raise HTTPException(409,"Unresolved position mutation; reconcile before retrying") from None
    except Exception:
        raise HTTPException(503,"Durable mutation journal unavailable") from None

def confirm_position_mutation(path, mutation, evidence):
    from position_mutations import confirm
    confirm(path,mutation,evidence)


@app.post("/reconcile-position-mutations", dependencies=[Depends(authenticate), Depends(authenticate_recovery)])
def reconcile_position_mutations():
    from position_mutations import pending, confirm
    from datetime import datetime, timezone
    path=os.getenv("MT5_REQUEST_LEDGER_PATH","")
    if not path:
        raise HTTPException(503,"Mutation journal unavailable")
    results=[]
    with broker() as account:
        for row in pending(path,str(account.login),account.server):
            evidence=None
            try:
                p=row["payload"]
                positions=mt5.positions_get()
                if positions is None:
                    raise ValueError("Position lookup unavailable")
                active=[v for v in positions if str(v.identifier)==row["identifier"]]
                if row["kind"]=="close" and not active and p.get("comment"):
                    deals=mt5.history_deals_get(position=int(row["identifier"]))
                    created=datetime.fromisoformat(row["createdAt"]).replace(tzinfo=timezone.utc).timestamp()
                    matches=[d for d in (deals or []) if d.comment==p["comment"] and d.time>=created
                             and d.entry==mt5.DEAL_ENTRY_OUT and str(d.position_id)==row["identifier"]
                             and d.symbol==p["symbol"] and d.type==p["type"] and abs(d.volume-p["volume"])<1e-9 and d.ticket>0]
                    if len(matches)==1:
                        evidence={"status":"confirmed","dealId":str(matches[0].ticket),"positionTicket":row["ticket"]}
                elif row["kind"]=="protect" and len(active)==1:
                    v=active[0]
                    if str(v.ticket)==row["ticket"] and v.symbol==p["symbol"] and abs(v.sl-p["sl"])<1e-9 and abs(v.tp-p["tp"])<1e-9:
                        evidence={"status":"confirmed","positionTicket":row["ticket"],"stopLoss":v.sl,"takeProfit":v.tp,"basis":"observed broker state"}
                if evidence:
                    confirm(path,row["id"],evidence)
            except Exception:
                evidence=None
            results.append({"id":row["id"],"positionTicket":row["ticket"],"status":"confirmed" if evidence else "unresolved"})
    return {"results":results}


@app.get("/portfolio-monitor", dependencies=[Depends(authenticate)])
def portfolio_monitor():
    with broker() as account:
        positions=mt5.positions_get()
        if positions is None:
            raise HTTPException(503,"Positions unavailable")
        rows=[]
        for p in positions:
            tick=mt5.symbol_info_tick(p.symbol)
            fresh=tick is not None and 0 <= time.time()-tick.time <= 10
            buy=p.type==mt5.POSITION_TYPE_BUY
            price=(tick.bid if buy else tick.ask) if fresh else None
            protected=bool(price and math.isfinite(p.sl) and p.sl>0 and
                           (p.sl<price if buy else p.sl>price))
            rows.append({"identifier":str(p.identifier),"ticket":str(p.ticket),
                         "symbol":p.symbol,"side":"buy" if buy else "sell","volume":p.volume,"floatingPnl":p.profit+p.swap,
                         "stopLoss":p.sl,"takeProfit":p.tp,"quoteFresh":fresh,"protected":protected})
        risk=None
        try:
            risk=account_risk()
        except HTTPException:
            pass
        return {"login":str(account.login),"server":account.server,"currency":account.currency,
                "equity":account.equity,"positions":rows,"risk":risk,
                "observedAt":int(time.time()*1000),"executable":False}


@app.get("/position-protection-inputs", dependencies=[Depends(authenticate)])
def position_protection_inputs():
    # Only single-entry positions with corroborated original order protection.
    with broker() as account:
        positions=mt5.positions_get()
        if positions is None:
            raise HTTPException(503,"Positions unavailable")
        rows=[]
        for p in positions:
            deals=mt5.history_deals_get(position=p.identifier)
            if deals is None or len(deals)!=1:
                continue
            d=deals[0]
            if d.entry!=mt5.DEAL_ENTRY_IN or d.symbol!=p.symbol or abs(d.volume-p.volume)>1e-9:
                continue
            orders=mt5.history_orders_get(ticket=d.order)
            if orders is None or len(orders)!=1:
                continue
            o=orders[0]
            buy=p.type==mt5.POSITION_TYPE_BUY
            if p.type not in (mt5.POSITION_TYPE_BUY,mt5.POSITION_TYPE_SELL) or o.symbol!=p.symbol or o.position_id!=p.identifier or d.type!=(mt5.DEAL_TYPE_BUY if buy else mt5.DEAL_TYPE_SELL):
                continue
            risk=(p.price_open-o.sl) if buy else (o.sl-p.price_open)
            tick=mt5.symbol_info_tick(p.symbol)
            spec=mt5.symbol_info(p.symbol)
            if not tick or not spec or o.sl<=0 or risk<=0 or spec.trade_tick_size<=0 or not 0<=time.time()-tick.time<=5:
                continue
            rows.append({"ticket":str(p.ticket),"identifier":str(p.identifier),"symbol":p.symbol,
                "side":"buy" if buy else "sell","entry":p.price_open,"bid":tick.bid,"ask":tick.ask,
                "stopLoss":p.sl,"takeProfit":p.tp,"initialRiskDistance":risk,
                "tickSize":spec.trade_tick_size,"minStopDistance":max(spec.trade_stops_level,spec.trade_freeze_level)*spec.point,
                "quoteAgeMs":int((time.time()-tick.time)*1000)})
        return {"login":str(account.login),"server":account.server,"positions":rows,"observedAt":int(time.time()*1000),"executable":False}


@app.post("/auto-protect-demo", dependencies=[Depends(authenticate), Depends(authenticate_execution)])
def auto_protect_demo(positionTicket: str, expectedIdentifier: str, authorizationId: UUID):
    if os.getenv("MT5_AUTO_PROTECTION_ENABLED")!="true":
        raise HTTPException(403,"Automatic protection disabled")
    with LOCK:
        inputs=position_protection_inputs()
        rows=[p for p in inputs["positions"] if p["ticket"]==positionTicket and p["identifier"]==expectedIdentifier]
        if len(rows)!=1:
            raise HTTPException(409,"Original risk evidence unavailable")
        p=rows[0]
        sign=1 if p["side"]=="buy" else -1
        price=p["bid"] if sign==1 else p["ask"]
        r=p["initialRiskDistance"]
        gain=sign*(price-p["entry"])
        cost=float(os.getenv("MT5_BREAK_EVEN_COST_DISTANCE","nan"))
        if not math.isfinite(cost) or cost<0 or gain<r:
            return {"status":"hold","reason":"Threshold or cost evidence unavailable"}
        be=p["entry"]+sign*cost
        desired=be if gain<2*r else (max(be,price-r) if sign==1 else min(be,price+r))
        step=p["tickSize"]
        distance=max(p["minStopDistance"]+step,step)
        bounded=min(desired,price-distance) if sign==1 else max(desired,price+distance)
        sl=(math.floor(bounded/step) if sign==1 else math.ceil(bounded/step))*step
        if sign*(sl-p["stopLoss"])<step*0.999999 or sign*(sl-be)<-step*1e-8:
            return {"status":"hold","reason":"No valid tighter stop"}
        return modify_protection(positionTicket,expectedIdentifier,sl,p["takeProfit"],automatic=True,authorization_id=authorizationId)


def verify_auto_exit(authorization_id, account, position):
    from exit_authorization import verify_exit
    if os.getenv("MT5_AUTO_EXIT_ENABLED")!="true":
        raise HTTPException(403,"Automatic exit disabled")
    try:
        with authorization_connection(os.getenv("MT5_AUTHORIZATION_DATABASE_URL","").strip()) as conn:
            verify_exit(conn,authorization_id,os.getenv("ZT_OWNER_USER_ID","").strip(),
                str(account.login),account.server,str(position.identifier),str(position.ticket),position.symbol,position.volume)
    except PermissionError:
        raise HTTPException(403,"Exit authorization denied") from None
    except Exception:
        raise HTTPException(503,"Exit authorization unavailable") from None

@app.post("/auto-close-demo", dependencies=[Depends(authenticate),Depends(authenticate_execution)])
def auto_close_demo(authorizationId: UUID, positionTicket: str, expectedVolume: float, expectedIdentifier: str):
    with LOCK:
        return close_position(positionTicket,expectedVolume,expectedIdentifier,automatic=True,authorization_id=authorizationId)


@app.get("/exit-settlement", dependencies=[Depends(authenticate),Depends(authenticate_recovery)])
def exit_settlement(authorizationId: UUID):
    from position_mutations import confirmed_exit
    with broker() as account:
        row=confirmed_exit(os.getenv("MT5_REQUEST_LEDGER_PATH",""),str(account.login),account.server,authorizationId)
        if row is None:
            return {"status":"unresolved","authorizationId":str(authorizationId)}
        history=mt5.history_deals_get(position=int(row["identifier"]))
        deals=None if history is None else [d for d in history if str(d.ticket)==row["dealId"]]
        positions=mt5.positions_get()
        if deals is None or len(deals)!=1 or positions is None or any(str(p.identifier)==row["identifier"] for p in positions):
            return {"status":"unresolved","authorizationId":str(authorizationId)}
        d=deals[0]
        p=row["payload"]
        if str(d.ticket)!=row["dealId"] or str(d.position_id)!=row["identifier"] or d.entry!=mt5.DEAL_ENTRY_OUT or d.symbol!=p["symbol"] or d.type!=p["type"] or abs(d.volume-p["volume"])>1e-9 or d.comment!=p.get("comment"):
            return {"status":"unresolved","authorizationId":str(authorizationId)}
        net=sum(float(getattr(d,k)) for k in ("profit","commission","swap","fee"))
        if not math.isfinite(net):
            raise HTTPException(503,"Settlement amount unavailable")
        return {"status":"confirmed","authorizationId":str(authorizationId),"login":str(account.login),"server":account.server,
                "positionId":row["identifier"],"positionTicket":row["ticket"],"symbol":d.symbol,"volume":d.volume,
                "dealId":str(d.ticket),"closingDealNet":net,"currency":account.currency,"settledAt":int(d.time_msc)}


@app.get("/position-settlement", dependencies=[Depends(authenticate),Depends(authenticate_recovery)])
def position_settlement(positionId: str):
    if not positionId.isascii() or not positionId.isdecimal() or not 0<int(positionId)<2**64:
        raise HTTPException(400,"Invalid position identity")
    with broker() as account:
        positions=mt5.positions_get()
        deals=mt5.history_deals_get(position=int(positionId))
        if positions is None or not deals or any(str(p.identifier)==positionId for p in positions):
            return {"status":"unresolved","positionId":positionId}
        ordered=sorted(deals,key=lambda d:(d.time_msc,d.ticket))
        entries=[d for d in ordered if d.entry==mt5.DEAL_ENTRY_IN]
        exits=[d for d in ordered if d.entry==mt5.DEAL_ENTRY_OUT]
        if len(entries)!=1 or not exits or len(entries)+len(exits)!=len(ordered):
            return {"status":"unresolved","positionId":positionId}
        entry=entries[0]
        if entry.type not in (mt5.DEAL_TYPE_BUY,mt5.DEAL_TYPE_SELL) or len({d.ticket for d in ordered})!=len(ordered) or any(str(d.position_id)!=positionId or d.symbol!=entry.symbol or d.ticket<=0 or not math.isfinite(d.volume) or d.volume<=0 for d in ordered):
            return {"status":"unresolved","positionId":positionId}
        opposite=mt5.DEAL_TYPE_SELL if entry.type==mt5.DEAL_TYPE_BUY else mt5.DEAL_TYPE_BUY
        if any(d.type!=opposite or d.time_msc<entry.time_msc for d in exits) or not math.isclose(sum(d.volume for d in exits),entry.volume,rel_tol=0,abs_tol=1e-9):
            return {"status":"unresolved","positionId":positionId}
        amounts={k:math.fsum(float(getattr(d,k)) for d in ordered) for k in ("profit","commission","swap","fee")}
        if not all(math.isfinite(v) for v in amounts.values()):
            raise HTTPException(503,"Invalid settlement amounts")
        return {"status":"confirmed","completePosition":True,"account":str(account.login),"server":account.server,
                "positionId":positionId,"symbol":entry.symbol,"currency":account.currency,
                "entryDealId":str(entry.ticket),"entryOrderId":str(entry.order),"entrySide":"buy" if entry.type==mt5.DEAL_TYPE_BUY else "sell","entryVolume":float(entry.volume),"dealId":str(exits[-1].ticket),
                "exitDealIds":[str(d.ticket) for d in exits],"netPnl":math.fsum(amounts.values()),
                "amounts":amounts,"openedAt":int(entry.time_msc),"settledAt":int(exits[-1].time_msc),
                "durationMs":int(exits[-1].time_msc-entry.time_msc),"brokerExitReason":int(exits[-1].reason)}


@app.get("/position-protection-settlement", dependencies=[Depends(authenticate),Depends(authenticate_recovery)])
def position_protection_settlement(authorizationId: UUID):
    from position_mutations import confirmed_protection
    path=os.getenv("MT5_REQUEST_LEDGER_PATH","")
    if not path:
        raise HTTPException(503,"Mutation journal unavailable")
    with broker() as account:
        try:
            result=confirmed_protection(path,str(account.login),account.server,authorizationId)
        except Exception:
            raise HTTPException(503,"Protection settlement unavailable") from None
        if result is None:
            return {"authorizationId":str(authorizationId),"status":"unresolved"}
        positions=mt5.positions_get(ticket=int(result["ticket"]))
        if (positions is None or len(positions)!=1 or
            str(positions[0].identifier)!=result["identifier"] or
            positions[0].symbol!=result["symbol"] or
            positions[0].sl!=result["stopLoss"] or positions[0].tp!=result["takeProfit"]):
            return {"authorizationId":str(authorizationId),"status":"unresolved"}
        return {"authorizationId":str(authorizationId),"status":"confirmed"}


@app.get("/closed-position-identities", dependencies=[Depends(authenticate),Depends(authenticate_recovery)])
def closed_position_identities():
    from datetime import datetime, timezone, timedelta
    with broker() as account:
        now=datetime.now(timezone.utc)
        deals=mt5.history_deals_get(now-timedelta(days=30),now)
        positions=mt5.positions_get()
        if deals is None or positions is None:
            raise HTTPException(503,"Broker history unavailable")
        active={p.identifier for p in positions}
        closed={}
        for d in deals:
            if d.entry==mt5.DEAL_ENTRY_OUT and d.position_id>0 and d.position_id not in active:
                closed[d.position_id]=max(closed.get(d.position_id,0),d.time_msc)
        ids=[str(k) for k in sorted(closed,key=lambda k:(closed[k],k))]
        return {"login":str(account.login),"server":account.server,"positionIds":ids[:5000],"truncated":len(ids)>5000,"lookbackDays":30}


def verify_auto_protection(authorization_id, account, p, sl, tp):
    from protection_authorization import verify_protection
    try:
        with authorization_connection(os.getenv("MT5_AUTHORIZATION_DATABASE_URL","").strip()) as conn:
            verify_protection(conn,authorization_id,os.getenv("ZT_OWNER_USER_ID","").strip(),str(account.login),account.server,str(p.identifier),str(p.ticket),p.symbol,p.volume,"buy" if p.type==mt5.POSITION_TYPE_BUY else "sell",p.sl,sl,tp)
    except PermissionError:
        raise HTTPException(403,"Protection authorization denied") from None
    except Exception:
        raise HTTPException(503,"Protection authorization unavailable") from None
