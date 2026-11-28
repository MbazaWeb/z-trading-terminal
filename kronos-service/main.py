import os
import sys
import secrets
import threading
from pathlib import Path
from contextlib import asynccontextmanager
from typing import Annotated
import numpy as np
import pandas as pd
from fastapi import FastAPI, HTTPException, Header
from pydantic import BaseModel, Field, FiniteFloat

LOCK = threading.Lock()
predictor = None

@asynccontextmanager
async def lifespan(app):
    global predictor
    key = os.environ.get("KRONOS_API_KEY", "")
    if len(key) < 32:
        raise RuntimeError("Configure KRONOS_API_KEY")
    sys.path.insert(0, str(Path(os.environ["KRONOS_REPO_PATH"]).resolve()))
    from model import Kronos, KronosTokenizer, KronosPredictor
    predictor = KronosPredictor(
        Kronos.from_pretrained("NeoQuasar/Kronos-small"),
        KronosTokenizer.from_pretrained("NeoQuasar/Kronos-Tokenizer-base"),
        device="cpu", max_context=512)
    yield
    predictor = None

app = FastAPI(lifespan=lifespan)

class Candle(BaseModel):
    timestamp: int
    open: FiniteFloat
    high: FiniteFloat
    low: FiniteFloat
    close: FiniteFloat

class ForecastRequest(BaseModel):
    candles: Annotated[list[Candle], Field(min_length=60, max_length=512)]

def authorize(key):
    if not secrets.compare_digest(key or "", os.environ["KRONOS_API_KEY"]):
        raise HTTPException(401, "Unauthorized")

@app.get("/health")
def health(x_kronos_key: str = Header(default="")):
    authorize(x_kronos_key)
    return {"ready": predictor is not None, "model": "Kronos-small", "advisoryOnly": True}

@app.post("/forecast")
def forecast(body: ForecastRequest, x_kronos_key: str = Header(default="")):
    authorize(x_kronos_key)
    rows = [c.model_dump() for c in body.candles]
    df = pd.DataFrame(rows)
    ts = df.pop("timestamp")
    if not (ts.diff().iloc[1:] == 60000).all():
        raise HTTPException(422, "Expected contiguous M1 candles in epoch milliseconds")
    if ((df <= 0).any().any() or
        (df.high < df[["open", "close", "low"]].max(axis=1)).any() or
        (df.low > df[["open", "close"]].min(axis=1)).any()):
        raise HTTPException(422, "Invalid OHLC")
    x = pd.to_datetime(ts, unit="ms", utc=True).dt.tz_localize(None)
    y = pd.Series(pd.date_range(x.iloc[-1] + pd.Timedelta(minutes=1), periods=15, freq="min"))
    if not LOCK.acquire(blocking=False):
        raise HTTPException(503, "Forecast service busy")
    try:
        result = predictor.predict(df=df, x_timestamp=x, y_timestamp=y,
                                   pred_len=15, T=1.0, top_p=0.9, sample_count=1)
        values = result[["open", "high", "low", "close"]]
        if len(values) != 15 or not np.isfinite(values.values).all() or (values <= 0).any().any():
            raise ValueError("Invalid forecast")
        return {"model": "Kronos-small", "inputLastTimestamp": int(ts.iloc[-1]),
                "forecast": values.to_dict("records"), "advisoryOnly": True}
    except Exception:
        raise HTTPException(503, "Forecast unavailable") from None
    finally:
        LOCK.release()
