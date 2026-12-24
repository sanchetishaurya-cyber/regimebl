#!/usr/bin/env python3
"""Fetch real daily prices + VIX + 10Y-2Y spread. No paid APIs / keys.

Sources, in order:
  1. yfinance (if installed) - dividend/split-adjusted close (auto_adjust).
  2. Stooq public daily CSV  - close (split-adjusted; dividends NOT included,
     so total returns are slightly understated vs yfinance). Fallback only.
  3. FRED public CSV (no key) for T10Y2Y; fallback ^TNX-^IRX via same
     price sources if FRED is unreachable.

Raw downloads are cached verbatim in data/raw/ with a manifest entry
(source, URL/symbol, fetched_at UTC, sha256, rows, date range).
Re-runs reuse the cache unless --force is given, so the backtest is
reproducible against a fixed snapshot.

No look-ahead: every series is timestamped by its observation/trading
date; downstream monthly aggregation only uses observations <= month-end.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from config import DATA_DIR, FETCH_START, FRED_URL, RAW_DIR, STOOQ_URL, TICKERS

UA = {"User-Agent": "Mozilla/5.0 (RegimeBL student hackathon research)"}


def http_get(url: str, timeout: int = 60, retries: int = 3) -> bytes:
    last = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001 - report after retries
            last = e
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"GET failed after {retries} tries: {url}: {last}")


def fetch_yahoo_chart(symbol: str) -> pd.Series | None:
    """Yahoo Finance chart API (the endpoint yfinance wraps).

    Preferred here because yfinance's cookie/crumb handshake times out in
    some sandboxed networks while the chart endpoint works. Returns
    dividend/split-adjusted close when available, else close.
    """
    import urllib.parse

    p1 = int(pd.Timestamp(FETCH_START).timestamp())
    p2 = int(pd.Timestamp.now(tz="UTC").timestamp()) + 86400
    url = (
        "https://query1.finance.yahoo.com/v8/finance/chart/"
        f"{urllib.parse.quote(symbol)}?period1={p1}&period2={p2}"
        "&interval=1d&events=div,splits"
    )
    try:
        payload = json.loads(http_get(url, timeout=30, retries=2))
        result = payload["chart"]["result"][0]
        ts = result["timestamp"]
        ind = result["indicators"]
        closes = (ind.get("adjclose", [{}])[0].get("adjclose")
                  or ind["quote"][0]["close"])
    except Exception as e:  # noqa: BLE001
        print(f"  yahoo chart failed for {symbol}: {e}", file=sys.stderr)
        return None
    idx = pd.to_datetime(ts, unit="s", utc=True).tz_convert("America/New_York") \
        .normalize().tz_localize(None)
    s = pd.Series(closes, index=idx, name=symbol, dtype=float)
    return s[~s.index.duplicated(keep="last")].sort_index().dropna()


def fetch_yfinance(symbol: str) -> pd.Series | None:
    try:
        import yfinance as yf
    except ImportError:
        return None
    try:
        hist = yf.Ticker(symbol).history(start=FETCH_START, auto_adjust=True)
    except Exception as e:  # noqa: BLE001 - fall through to Stooq
        print(f"  yfinance failed for {symbol}: {e}", file=sys.stderr)
        return None
    if hist.empty or "Close" not in hist:
        return None
    s = hist["Close"].copy()
    s.index = pd.to_datetime(s.index).tz_localize(None).normalize()
    s = s[~s.index.duplicated(keep="last")].sort_index()
    s.name = symbol
    return s.dropna()


def stooq_symbol(symbol: str) -> str:
    if symbol.startswith("^"):
        return symbol.lower()  # ^vix, ^tnx, ^irx
    return f"{symbol.lower()}.us"


def fetch_stooq(symbol: str) -> tuple[pd.Series, bytes]:
    url = STOOQ_URL.format(symbol=stooq_symbol(symbol))
    raw = http_get(url)
    df = pd.read_csv(io.BytesIO(raw))
    if "Date" not in df.columns or "Close" not in df.columns or df.empty:
        raise RuntimeError(f"Stooq returned no usable data for {symbol}: {raw[:200]!r}")
    df["Date"] = pd.to_datetime(df["Date"])
    df = df[df["Date"] >= FETCH_START].sort_values("Date")
    s = pd.Series(df["Close"].values, index=df["Date"], name=symbol, dtype=float)
    return s[~s.index.duplicated(keep="last")].dropna(), raw


def fetch_series(symbol: str, manifest: list, force: bool) -> pd.Series:
    """Cache-first fetch of one daily close series."""
    cache = RAW_DIR / f"{symbol.replace('^', '')}.csv"
    meta_path = RAW_DIR / f"{symbol.replace('^', '')}.meta.json"
    if cache.exists() and meta_path.exists() and not force:
        meta = json.loads(meta_path.read_text())
        manifest.append({**meta, "cache_hit": True})
        df = pd.read_csv(cache, parse_dates=["date"])
        return pd.Series(df["close"].values, index=df["date"], name=symbol)

    source, raw = None, None
    s = fetch_yahoo_chart(symbol)
    if s is not None and len(s) > 100:
        source = "Yahoo Finance chart API (adjclose: dividend+split adjusted)"
    else:
        s = fetch_yfinance(symbol)
        if s is not None and len(s) > 100:
            source = "yfinance (adjusted close, auto_adjust=True)"
        else:
            s, raw = fetch_stooq(symbol)
            source = "Stooq daily CSV (close; split-adjusted, dividends excluded)"
    if s.empty:
        raise RuntimeError(f"No data for {symbol}")

    out = pd.DataFrame({"date": s.index.strftime("%Y-%m-%d"), "close": s.values})
    out.to_csv(cache, index=False)
    meta = {
        "symbol": symbol,
        "source": source,
        "url": STOOQ_URL.format(symbol=stooq_symbol(symbol)) if raw
               else f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}",
        "fetched_at_utc": datetime.now(timezone.utc).isoformat(),
        "rows": int(len(s)),
        "start": str(s.index.min().date()),
        "end": str(s.index.max().date()),
        "sha256_of_cached_csv": hashlib.sha256(cache.read_bytes()).hexdigest(),
        "cache_hit": False,
    }
    meta_path.write_text(json.dumps(meta, indent=2))
    manifest.append(meta)
    print(f"{symbol:6s} {meta['rows']:5d} rows  {meta['start']}..{meta['end']}  [{source}]")
    return s


def fetch_fred_spread(manifest: list, force: bool) -> pd.Series:
    cache = RAW_DIR / "T10Y2Y.csv"
    meta_path = RAW_DIR / "T10Y2Y.meta.json"
    if cache.exists() and meta_path.exists() and not force:
        meta = json.loads(meta_path.read_text())
        manifest.append({**meta, "cache_hit": True})
        df = pd.read_csv(cache, parse_dates=["date"])
        return pd.Series(df["spread"].values, index=df["date"], name="T10Y2Y")
    # Primary: U.S. Treasury daily par yield curve CSV (per year, no key).
    # This is the same underlying source FRED uses for T10Y2Y
    # (BC_10YEAR - BC_2YEAR); used first because fred.stlouisfed.org
    # timed out repeatedly from this network on 2026-12-24.
    try:
        frames = []
        for year in range(2017, datetime.now(timezone.utc).year + 1):
            url = (
                "https://home.treasury.gov/resource-center/data-chart-center/"
                f"interest-rates/daily-treasury-rates.csv/{year}/all"
                f"?type=daily_treasury_yield_curve&field_tdr_date_value={year}"
                "&page&_format=csv"
            )
            ydf = pd.read_csv(io.BytesIO(http_get(url, timeout=30, retries=2)))
            ydf = ydf.rename(columns={"Date": "date", "2 Yr": "y2", "10 Yr": "y10"})
            frames.append(ydf[["date", "y2", "y10"]])
        df = pd.concat(frames)
        df["date"] = pd.to_datetime(df["date"], errors="coerce")
        df["spread"] = pd.to_numeric(df["y10"], errors="coerce") - \
            pd.to_numeric(df["y2"], errors="coerce")
        df = df[["date", "spread"]].dropna().drop_duplicates("date").sort_values("date")
        df = df[df["date"] >= FETCH_START]
        if len(df) < 1000:
            raise RuntimeError(f"Treasury yield curve parsed only {len(df)} rows")
        source = "U.S. Treasury daily par yield curve (10 Yr - 2 Yr; FRED T10Y2Y equivalent)"
        url = "https://home.treasury.gov/resource-center/data-chart-center/interest-rates"
    except Exception as e_treasury:  # noqa: BLE001
        print(f"Treasury failed ({e_treasury}); trying FRED", file=sys.stderr)
        return _fetch_fred_or_fallback(manifest, force, cache, meta_path)
    return _write_spread(df, source, url, manifest, cache, meta_path)


def _write_spread(df, source, url, manifest, cache, meta_path) -> pd.Series:
    df_out = pd.DataFrame(
        {"date": pd.to_datetime(df["date"]).dt.strftime("%Y-%m-%d"), "spread": df["spread"].values}
    ).sort_values("date")
    df_out.to_csv(cache, index=False)
    meta = {
        "symbol": "T10Y2Y",
        "source": source,
        "url": url,
        "fetched_at_utc": datetime.now(timezone.utc).isoformat(),
        "rows": int(len(df_out)),
        "start": str(df_out["date"].min()),
        "end": str(df_out["date"].max()),
        "sha256_of_cached_csv": hashlib.sha256(cache.read_bytes()).hexdigest(),
        "cache_hit": False,
    }
    meta_path.write_text(json.dumps(meta, indent=2))
    manifest.append(meta)
    print(f"T10Y2Y {meta['rows']:5d} rows  {meta['start']}..{meta['end']}  [{source}]")
    return pd.Series(df_out["spread"].values, index=pd.to_datetime(df_out["date"]), name="T10Y2Y")


def _fetch_fred_or_fallback(manifest, force, cache, meta_path) -> pd.Series:
    try:
        raw = http_get(FRED_URL, timeout=30, retries=1)
        df = pd.read_csv(io.BytesIO(raw))
        # FRED graph CSV: observation_date,T10Y2Y (older: DATE,T10Y2Y); '.' = missing
        date_col, val_col = df.columns[0], df.columns[1]
        df = df.rename(columns={date_col: "date", val_col: "spread"})
        df["date"] = pd.to_datetime(df["date"], errors="coerce")
        df["spread"] = pd.to_numeric(df["spread"], errors="coerce")
        df = df.dropna().sort_values("date")
        if df.empty:
            raise RuntimeError("FRED CSV parsed empty")
        source, url = "FRED public CSV (T10Y2Y, no API key)", FRED_URL
    except Exception as e:  # noqa: BLE001
        print(f"FRED failed ({e}); falling back to ^TNX - ^IRX", file=sys.stderr)
        tnx = fetch_series("^TNX", manifest, force)
        irx = fetch_series("^IRX", manifest, force)
        spread = (tnx - irx).dropna()  # both quoted in percent
        df = pd.DataFrame({"date": spread.index, "spread": spread.values})
        source, url = ("Fallback: ^TNX - ^IRX (10Y-3M, NOT 10Y-2Y: ^IRX is "
                       "13-week bill)", "Yahoo ^TNX,^IRX")
    return _write_spread(df, source, url, manifest, cache, meta_path)

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--force", action="store_true", help="ignore cache, re-download")
    args = ap.parse_args()
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    manifest: list = []
    prices = {}
    for ticker in TICKERS:
        prices[ticker] = fetch_series(ticker, manifest, args.force)
    vix = fetch_series("^VIX", manifest, args.force)
    spread = fetch_fred_spread(manifest, args.force)

    price_df = pd.DataFrame(prices).sort_index()
    # Keep trading days where SPY traded; other tickers may have rare gaps
    # (kept as NaN here - never forward-filled in the raw daily file).
    price_df = price_df[price_df["SPY"].notna()]
    price_df.index.name = "date"
    price_df.to_csv(DATA_DIR / "prices_daily.csv", date_format="%Y-%m-%d")

    macro = pd.DataFrame({"vix": vix, "yield_spread_10y2y": spread}).sort_index()
    macro.index.name = "date"
    macro.to_csv(DATA_DIR / "macro_daily.csv", date_format="%Y-%m-%d")

    try:
        price_df.to_parquet(DATA_DIR / "prices_daily.parquet")
        macro.to_parquet(DATA_DIR / "macro_daily.parquet")
        parquet = True
    except Exception:  # pyarrow/fastparquet not installed - CSV/JSON suffice
        parquet = False

    manifest_doc = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "fetch_start": FETCH_START,
        "tickers": TICKERS,
        "parquet_written": parquet,
        "series": manifest,
    }
    (DATA_DIR / "manifest.json").write_text(json.dumps(manifest_doc, indent=2))
    print(f"\nprices_daily.csv {price_df.shape[0]} rows x {price_df.shape[1]} tickers "
          f"{price_df.index.min().date()}..{price_df.index.max().date()}")
    print(f"macro_daily.csv  {macro.shape[0]} rows "
          f"{macro.index.min().date()}..{macro.index.max().date()}")
    print(f"manifest.json written; parquet={parquet}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
