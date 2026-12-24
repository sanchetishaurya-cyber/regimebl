#!/usr/bin/env python3
"""Build monthly dataset + summary JSON from cached daily data.

Output monthly points match the TS `MonthlyMarketPoint` interface
(src/quant/types.ts) exactly, so the app can consume
data/monthly_market.json in place of the synthetic generator:

  {date: "YYYY-MM", year, month, returns: {TICKER: simple monthly return},
   vix, yieldSpread10Y2Y, realizedVol21d, spyMomentum3m, macroRegimeNote}

Point-in-time rules (no look-ahead):
  * Monthly return = last trading day close / prior month last trading
    day close - 1. Only *complete* months are emitted (a month is complete
    once a later month has started in the data), so a partial current
    month never leaks into the backtest.
  * VIX / spread = last observation on or before month-end.
  * realizedVol21d = stdev of trailing 21 daily SPY log returns ending
    at month-end, annualised (x sqrt(252) x 100, in %).
  * spyMomentum3m = trailing 3 monthly SPY returns compounded (%),
    using only months <= current month.
"""
from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from config import DATA_DIR, DATASET_START, SURVIVORSHIP_NOTE, TICKERS


def main() -> int:
    prices = pd.read_csv(DATA_DIR / "prices_daily.csv", parse_dates=["date"], index_col="date")
    macro = pd.read_csv(DATA_DIR / "macro_daily.csv", parse_dates=["date"], index_col="date")
    prices = prices.sort_index()
    macro = macro.sort_index()

    # Daily simple + log returns (for validation / HMM features)
    daily_ret = prices.pct_change()
    daily_ret.to_csv(DATA_DIR / "returns_daily.csv", date_format="%Y-%m-%d")

    month_end_prices = prices.resample("M").last()  # last trading day in month
    monthly_ret = month_end_prices.pct_change()

    spy_log_ret = np.log(prices["SPY"] / prices["SPY"].shift(1))
    realized_vol = spy_log_ret.rolling(21).std() * np.sqrt(252) * 100

    # Complete months only: month-end strictly before the last price date's
    # month, or the data already contains a later month.
    last_date = prices.index.max()
    complete = [d for d in month_end_prices.index
                if d.strftime("%Y-%m") < last_date.strftime("%Y-%m")]
    # If data ends exactly at a month-end trading day, that month is complete too.
    if month_end_prices.index[-1].strftime("%Y-%m") == last_date.strftime("%Y-%m") \
            and last_date.day >= 28:
        complete.append(month_end_prices.index[-1])

    points = []
    # Seed trailing momentum with pre-2018 monthly SPY returns (burn-in
    # fetched from Sep 2017) so Jan-2018 spyMomentum3m is a true 3 months.
    spy_monthly = [float(r) for d, r in monthly_ret["SPY"].items()
                   if d < pd.Timestamp(DATASET_START) and pd.notna(r)]
    for d in complete:
        if d < pd.Timestamp(DATASET_START):
            continue
        rets = monthly_ret.loc[d]
        if rets[TICKERS].isna().any():
            print(f"skip {d:%Y-%m}: missing returns {rets[rets.isna()].index.tolist()}")
            continue
        spy_monthly.append(float(rets["SPY"]))
        last3 = spy_monthly[-3:]
        momentum = float(np.prod([1 + r for r in last3]) - 1) * 100
        vix_s = macro["vix"].loc[:d].dropna()
        spread_s = macro["yield_spread_10y2y"].loc[:d].dropna()
        rv = realized_vol.loc[:d].dropna()
        points.append({
            "date": d.strftime("%Y-%m"),
            "year": int(d.year),
            "month": int(d.month),
            "monthEndTradingDay": prices.loc[:d].index.max().strftime("%Y-%m-%d"),
            "returns": {t: round(float(rets[t]), 6) for t in TICKERS},
            "vix": round(float(vix_s.iloc[-1]), 2) if len(vix_s) else None,
            "yieldSpread10Y2Y": round(float(spread_s.iloc[-1]), 3) if len(spread_s) else None,
            "realizedVol21d": round(float(rv.iloc[-1]), 2) if len(rv) else None,
            "spyMomentum3m": round(momentum, 2),
            "macroRegimeNote": "Real data (see data/summary.json); regime is model-inferred, not labelled.",
        })

    (DATA_DIR / "monthly_market.json").write_text(json.dumps(points, indent=2))
    monthly_ret.loc[[pd.Timestamp(p["date"] + "-01") + pd.offsets.MonthEnd(0) for p in points]] \
        .to_csv(DATA_DIR / "returns_monthly.csv", date_format="%Y-%m-%d")

    manifest = json.loads((DATA_DIR / "manifest.json").read_text()) \
        if (DATA_DIR / "manifest.json").exists() else {}
    summary = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "universe": TICKERS,
        "daily": {
            "rows": int(len(prices)),
            "start": str(prices.index.min().date()),
            "end": str(prices.index.max().date()),
            "missing_by_ticker": {t: int(prices[t].isna().sum()) for t in TICKERS},
            "macro_rows": int(len(macro)),
            "macro_start": str(macro.index.min().date()),
            "macro_end": str(macro.index.max().date()),
            "vix_missing": int(macro["vix"].isna().sum()),
            "spread_missing": int(macro["yield_spread_10y2y"].isna().sum()),
        },
        "monthly": {
            "points": len(points),
            "start": points[0]["date"] if points else None,
            "end": points[-1]["date"] if points else None,
            "note": "Complete months only; current partial month excluded.",
        },
        "sources": manifest.get("series", []),
        "limitations": [
            SURVIVORSHIP_NOTE,
            "Price source per series is in sources[]: Yahoo/yfinance = dividend+split "
            "adjusted; Stooq fallback = split-adjusted close only, dividends "
            "excluded (returns slightly understated, esp. PG/XOM/TLT).",
            "Yield spread is U.S. Treasury daily par yield curve 10Yr-2Yr "
            "(FRED T10Y2Y equivalent; fred.stlouisfed.org timed out from "
            "this network 2026-12-24). Values as-downloaded, not vintage.",
            "VIX close is end-of-day; intraday stress spikes are not captured.",
            "No transaction-cost, borrow, tax, or corporate-action modelling "
            "in this data layer - costs belong in the backtest layer.",
            "Monthly aggregation discards intra-month path; HMM features use "
            "month-end snapshots plus trailing 21d realized vol only.",
        ],
    }
    (DATA_DIR / "summary.json").write_text(json.dumps(summary, indent=2))
    print(f"monthly_market.json: {len(points)} points "
          f"{summary['monthly']['start']}..{summary['monthly']['end']}")
    print(f"summary.json written; daily {summary['daily']['start']}..{summary['daily']['end']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
