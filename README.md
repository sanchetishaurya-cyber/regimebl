<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/f5ab6fd7-3b2c-48cd-a8d6-44dd1aa3cdcc

## Run Locally

**Prerequisites:**  Node.js


1. Install dependencies:
   `npm install`
2. Set the `GEMINI_API_KEY` in [.env.local](.env.local) to your Gemini API key
3. Run the app:
   `npm run dev`

## Real data pipeline (Python)

Replaces the synthetic monthly dataset in `src/quant/dataset.ts` with real
market data. No paid APIs or API keys.

**Universe** (matches `UNIVERSE` in `src/quant/dataset.ts`): 10 liquid US
equities — AAPL, MSFT, NVDA, AMZN, JPM, UNH, XOM, CAT, PG, COST — plus SPY
(benchmark) and TLT/GLD (defensive rotation). **Survivorship bias:** this is
a fixed ex-post universe of today's large caps; delisted/shrunken firms are
absent and winners (e.g. NVDA) are over-represented. Treat backtest results
as an educational walk-forward illustration, not an unbiased estimate of a
strategy selectable in 2018.

**Sources**
- Prices + VIX: Yahoo Finance chart API, dividend/split-adjusted close
  (`adjclose`); yfinance and Stooq public CSV are automatic fallbacks
  (Stooq close excludes dividends — see `data/summary.json`).
- 10Y–2Y spread: U.S. Treasury daily par yield curve CSV (10 Yr − 2 Yr),
  the same underlying source as FRED `T10Y2Y`; FRED public CSV and then
  `^TNX − ^IRX` (10Y–3M, labelled as such) are fallbacks.
- Raw downloads are cached in `data/raw/` with per-series metadata
  (source, URL, fetched-at UTC, rows, date range, sha256) in
  `data/manifest.json`. Re-runs reuse the cache; `--force` re-downloads.

**Run**
```bash
python3 -m venv --system-site-packages .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python python/run_pipeline.py          # fetch -> build -> validate
.venv/bin/python python/fetch_prices.py --force  # refresh raw cache
```

**Outputs (`data/`)**
- `prices_daily.csv` / `.parquet` — daily adjusted closes, 13 tickers
- `returns_daily.csv`, `returns_monthly.csv`
- `macro_daily.csv` / `.parquet` — VIX + 10Y–2Y spread (union calendar;
  each series is NaN on the other's holidays, never forward-filled raw)
- `monthly_market.json` — monthly points matching the TS
  `MonthlyMarketPoint` interface (complete months only, 2018-01 onward;
  2018–2019 is HMM burn-in, backtest from 2020)
- `summary.json` — coverage, missing counts, sources, limitations
- `manifest.json` — fetch provenance with timestamps and hashes

**No look-ahead:** monthly return = month-end close / prior month-end
close − 1; VIX/spread = last observation on or before month-end;
realized vol = trailing 21 trading days ending at month-end; 3m momentum
uses only months ≤ current month. The partial current month is excluded.

## Real-data ablation results (wired into the app)

The app now loads **real** monthly data (`loadRealMarketDataset()` in
`src/quant/dataset.ts`, bundled from `src/data/realMonthlyMarket.json` =
`data/monthly_market.json`). The seeded synthetic generator remains only as
clearly-labelled demo fallback (`generateSyntheticMarketDataset()`).

Walk-forward, expanding window: weights chosen with information through
month t−1 earn month t returns; HMM/features/qualitative filing dates are
all lagged the same way. Backtest 2020-01..2026-11 (83 months; 2018–2019
burn-in), 12 bps ×2 on one-way turnover. Reproduce: `bun install && bun run ablation`
(writes `data/ablation_real.json`).

| Strategy | CAGR | Vol | Sharpe | Sortino | MaxDD | Calmar | Ann. turnover | Net total |
|---|---|---|---|---|---|---|---|---|
| 1. Baseline (SPY) | 14.19% | 16.74% | 0.73 | 1.17 | −23.93% | 0.59 | 0.00x | 150.44% |
| 1b. Baseline (1/N) | 20.65% | 15.31% | 1.15 | 2.06 | −20.26% | 1.02 | 0.18x | 266.29% |
| 2. Static MVO | 26.27% | 21.63% | 1.08 | 1.94 | −30.61% | 0.86 | 0.24x | 401.99% |
| 3. HMM Quant-Only | 16.41% | 13.05% | 1.04 | 1.85 | −23.59% | 0.70 | 0.72x | 186.12% |
| 4. Full Hybrid (HMM + Qual BL) | 16.35% | 12.96% | 1.05 | 1.84 | −24.24% | 0.67 | 0.79x | 185.10% |

**Honest read:** with the real corpus (below) the hybrid is essentially
**indistinguishable from HMM quant-only** (16.35% vs 16.41% CAGR, Sharpe
1.05 vs 1.04, IR -0.04 vs quant, slightly lower vol, slightly worse
drawdown, higher turnover). It trails 1/N and static MVO badly on CAGR --
regime defensiveness cost return in a mostly rising market, and turnover
is ~4x the baselines. Static MVO's win is itself flattered by the
survivorship-biased universe (it concentrates in ex-post winners like
NVDA). The earlier hand-curated corpus produced a prettier hybrid
(17.06% CAGR, Sharpe 1.07, IR 0.54); that gap disappeared under a
rule-based corpus, which is exactly why the curated version is not
evidence. `bun run ablation` prints both, labelled.

## Qualitative corpus (real, cached, point-in-time)

`python/fetch_qualitative.py` builds the default corpus
(`data/qualitative_corpus.json`, bundled as
`src/data/qualitativeCorpus.json`). Corpus rules were defined before
scoring (full text in the script docstring):

- **Macro:** every FOMC statement (scheduled + emergency),
  2019-01-01..2026-11-30, from federalreserve.gov -- **64 statements,
  0 failures**.
- **Leadership:** every Form 10-K/10-Q (no /A amendments) filed in the
  same window for AAPL MSFT NVDA AMZN JPM UNH XOM CAT PG COST from SEC
  EDGAR (descriptive User-Agent, <=5 req/s, submission-history
  pagination, XOM predecessor CIK 34088 included) -- **318 MD&A
  documents, 0 extraction failures** (31-32 per ticker). Each record
  carries source URL, accession number, period-end date, filing date,
  excerpt, score counts and MD&A hash; extracted text is cached under
  `data/qualitative_cache/`.
- **Analyst stream: dropped.** No free, point-in-time, reproducible
  analyst-revision source exists without a paid key, so it was removed
  rather than fabricated. Disagreement -> Omega now comes from
  leadership-vs-macro tone spread plus hedging language.
- **Scorer:** Loughran-McDonald-*style* lexicon fallback (word lists in
  the script; not the licensed LM dictionary). **Not FinBERT:**
  torch/transformers are not installed in this environment and the
  model+runtime download was judged infeasible here, so the lexicon is
  used and labelled as such everywhere. Sentiment =
  (pos-neg)/(pos+neg); hedging = unc/(pos+neg+unc).
- **Tone demeaning:** raw lexicon tone is structurally negative
  (observed means: MD&A -0.42, FOMC -0.40), so scores are demeaned
  against each source's own expanding history using only strictly
  earlier documents (per-ticker for MD&A, pooled for FOMC), scaled x2.5,
  clipped to [-0.95, 0.95]. Chosen from the score distribution before
  any backtest was run.
- **Point-in-time:** weights earning month t use only documents with
  filing/publication date <= end of month t-1 (freshness window: macro
  4 months, leadership 6 months, exponential age decay). Views were
  active in 83/83 backtest months.
- **Omega mapping:** disagreement (stream spread + hedging +
  low confidence) inflates Omega_ii multiplicatively
  (`src/quant/qualitative.ts`), shrinking the BL posterior toward the
  HMM regime prior when sources disagree.

**Limitations:** lexicon scoring is crude (no negation/context, MD&A
boilerplate, heading-heuristic extraction capped at 90k chars);
demeaning scale (x2.5) and view magnitudes (+/-4-4.8% p.a.) are
judgement calls, not estimated; survivorship-biased universe; Yahoo
adjusted prices are as-downloaded, not point-in-time vintage; monthly
rebalancing discards intra-month path; HMM regime probabilities are
overconfident (latest month ~100% Stress). This is an educational
walk-forward illustration, **not investment advice** and not evidence
of a tradeable alpha -- on this sample the qualitative layer added
approximately nothing net of costs.

**AI-use disclosure:** this project was built with AI assistance
(Google AI Studio/Gemini generated the initial app scaffold; Muse
built the real-data and qualitative pipelines, integration and this
documentation). All data are public; no personal financial information
is used; no returns are promised.
