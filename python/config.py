"""Shared configuration for the RegimeBL real-data pipeline.

Universe matches src/quant/dataset.ts UNIVERSE exactly so the summary JSON
can replace the synthetic monthly dataset without changing tickers:
10 liquid US equities across sectors + SPY (benchmark) + TLT/GLD (defensive).
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"

EQUITIES = ["AAPL", "MSFT", "NVDA", "AMZN", "JPM", "UNH", "XOM", "CAT", "PG", "COST"]
DEFENSIVE = ["SPY", "TLT", "GLD"]
TICKERS = EQUITIES + DEFENSIVE

# Fetch from Sep 2017 so Jan-2018 has prior month-end + trailing 3m momentum.
FETCH_START = "2017-09-01"
# Monthly dataset starts here (2018-2019 = HMM burn-in, backtest from 2020).
DATASET_START = "2018-01-01"

FRED_SERIES = "T10Y2Y"  # 10Y-2Y Treasury spread, percentage points, daily
FRED_URL = (
    "https://fred.stlouisfed.org/graph/fredgraph.csv"
    f"?id={FRED_SERIES}&cosd={FETCH_START}"
)
STOOQ_URL = "https://stooq.com/q/d/l/?s={symbol}&i=d"

SURVIVORSHIP_NOTE = (
    "Universe is fixed ex-post (today's liquid large caps + SPY/TLT/GLD). "
    "This introduces survivorship / selection bias: firms that delisted, "
    "shrank, or were acquired during 2018-2026 are absent, and winners "
    "(e.g. NVDA) are over-represented. Results are an educational "
    "walk-forward illustration, not an unbiased estimate of a strategy "
    "that could have been selected in 2018."
)
