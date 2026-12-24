#!/usr/bin/env python3
"""Validate cached RegimeBL data: coverage, gaps, sanity, no look-ahead."""
from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parent))
from config import DATA_DIR, TICKERS


def main() -> int:
    prices = pd.read_csv(DATA_DIR / "prices_daily.csv", parse_dates=["date"], index_col="date")
    macro = pd.read_csv(DATA_DIR / "macro_daily.csv", parse_dates=["date"], index_col="date")
    points = json.loads((DATA_DIR / "monthly_market.json").read_text())
    problems = []

    print(f"daily prices : {len(prices)} rows, {prices.index.min().date()}..{prices.index.max().date()}")
    for t in TICKERS:
        s = prices[t]
        print(f"  {t:5s} non-null={s.notna().sum():5d} missing={s.isna().sum():3d} "
              f"first={s.first_valid_index().date()} last={s.last_valid_index().date()} "
              f"last_close={s.dropna().iloc[-1]:.2f}")
        if s.isna().sum() > 5:
            problems.append(f"{t}: {s.isna().sum()} missing daily closes")
        if (s.dropna() <= 0).any():
            problems.append(f"{t}: non-positive close")
    dup = prices.index.duplicated().sum()
    if dup:
        problems.append(f"{dup} duplicate price dates")
    if not prices.index.is_monotonic_increasing:
        problems.append("price index not sorted")

    print(f"macro        : {len(macro)} rows, {macro.index.min().date()}..{macro.index.max().date()} "
          f"vix_missing={macro['vix'].isna().sum()} spread_missing={macro['yield_spread_10y2y'].isna().sum()}")
    vix = macro["vix"].dropna()
    print(f"  VIX range {vix.min():.1f}..{vix.max():.1f} (max {vix.idxmax().date()})")
    spread = macro["yield_spread_10y2y"].dropna()
    print(f"  T10Y2Y range {spread.min():.2f}..{spread.max():.2f} pp")

    print(f"monthly      : {len(points)} points, {points[0]['date']}..{points[-1]['date']}")
    months = pd.period_range(points[0]["date"], points[-1]["date"], freq="M")
    if len(months) != len(points):
        problems.append(f"monthly gaps: expected {len(months)} months, got {len(points)}")
    for p in points:
        if set(p["returns"]) != set(TICKERS):
            problems.append(f"{p['date']}: ticker set mismatch")
        if any(abs(r) > 0.60 for r in p["returns"].values()):
            problems.append(f"{p['date']}: |monthly return| > 60% - check splits/data")
        if p["vix"] is None or p["yieldSpread10Y2Y"] is None or p["realizedVol21d"] is None:
            problems.append(f"{p['date']}: missing macro feature")
        # No look-ahead: month-end trading day must lie inside that month
        if not p["monthEndTradingDay"].startswith(p["date"]):
            problems.append(f"{p['date']}: monthEndTradingDay {p['monthEndTradingDay']} outside month")
    # Spot-check one monthly return against daily closes
    p = points[-1]
    d = pd.Timestamp(p["monthEndTradingDay"])
    prev = prices.loc[:d].resample("M").last().iloc[-2]
    calc = prices.loc[d, "SPY"] / prev["SPY"] - 1
    print(f"  spot-check SPY {p['date']}: json={p['returns']['SPY']:.6f} recomputed={calc:.6f}")
    if abs(calc - p["returns"]["SPY"]) > 1e-6:
        problems.append("SPY monthly return spot-check mismatch")

    if problems:
        print("\nPROBLEMS:")
        for x in problems:
            print(" -", x)
        return 1
    print("\nAll validation checks passed.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
