# Devpost submission draft — AI in Finance: Investing & Financial Decisions
Deadline: 10 Jan 2027 23:45 ET. DRAFT ONLY — not submitted.

## Project name
RegimeBL — Regime-Conditional Black-Litterman Workbench

## Tagline
Fuse a quantitative HMM regime engine with qualitative FOMC + SEC MD&A
views in a Black-Litterman optimizer — where signal disagreement
automatically inflates Omega and shrinks back to the quant prior.

## Inspiration
Black-Litterman is mathematically built to blend a quantitative prior
with qualitative views weighted by confidence. We asked: can macro and
management language, scored point-in-time, add anything to a
regime-conditional portfolio — and can we test that honestly?

## What it does
Three layers, fully runnable in the browser + reproducible Python
pipelines:
1. **Quant regime engine** — expanding-window 3-state Gaussian HMM
   (returns, realized vol, VIX, 10Y-2Y spread) classifying Low-Vol
   Bull / Transitional / High-Vol Stress, producing regime-conditional
   covariance and equilibrium prior returns.
2. **Qualitative view engine** — every FOMC statement (64) and every
   10-K/10-Q MD&A (318) for 10 large US stocks, 2019-2026, fetched from
   federalreserve.gov and SEC EDGAR, cached with source URL, accession
   number and filing date, scored with a Loughran-McDonald-style
   lexicon, point-in-time demeaned against each source's own history.
   Tone maps to Black-Litterman views Q; leadership-vs-macro
   disagreement + hedging language inflates Omega.
3. **Regime-conditional optimizer** — BL posterior; max-Sharpe with
   turnover penalty in Bull/Transitional regimes, min-95%-CVaR with a
   defensive floor in Stress.

Universe: AAPL MSFT NVDA AMZN JPM UNH XOM CAT PG COST + SPY/TLT/GLD.
Real monthly data 2018-01..2026-11 (Yahoo adjusted closes, VIX,
Treasury 10Y-2Y). Strict walk-forward: weights from information through
month t-1 earn month t; 12 bps x2 transaction costs on turnover.

## Results (backtest 2020-01..2026-11, 83 months, net of costs)
| Strategy | CAGR | Vol | Sharpe | Sortino | MaxDD | Turnover/yr |
|---|---|---|---|---|---|---|
| SPY | 14.19% | 16.74% | 0.73 | 1.17 | -23.93% | 0.00x |
| 1/N | 20.65% | 15.31% | 1.15 | 2.06 | -20.26% | 0.18x |
| Static MVO | 26.27% | 21.63% | 1.08 | 1.94 | -30.61% | 0.24x |
| HMM quant-only | 16.41% | 13.05% | 1.04 | 1.85 | -23.59% | 0.72x |
| Full hybrid | 16.35% | 12.96% | 1.05 | 1.84 | -24.24% | 0.79x |

Honest headline: **the qualitative layer added approximately nothing**
(IR -0.04 vs quant-only). An earlier hand-curated corpus showed
17.06% CAGR / IR 0.54 — that gap vanished under a rule-based corpus,
which we report rather than hide. Regime defensiveness also trailed
1/N and static MVO in a mostly rising market.

## How we built it
TypeScript/React workbench (HMM, BL, optimizer, ablation implemented
from scratch in src/quant), Python pipelines for market data
(python/run_pipeline.py) and the qualitative corpus
(python/fetch_qualitative.py). Corpus rules were defined before
scoring; no document was selected or excluded for its content.
Reproduce: `bun install && bun run ablation`; `bun run build`.

## Challenges
EDGAR submission-history pagination and XOM's CIK change; MD&A
extraction across 318 heterogeneous filings; lexicon tone is
structurally negative (means ~-0.4), requiring point-in-time
expanding demeaning; avoiding look-ahead everywhere (filing dates,
lagged features, partial-month exclusion).

## Limitations
Lexicon scoring is crude (not FinBERT — no local torch/transformers in
our environment; labelled honestly). Analyst stream dropped: no free
point-in-time source. Survivorship-biased universe flatters static
MVO. Prices are as-downloaded adjusted closes, not vintage. View
magnitudes and demeaning scale are judgement calls. HMM probabilities
are overconfident. Educational project only — not investment advice,
no promised returns, no personal financial data.

## AI-use disclosure
Built with AI assistance: Google AI Studio (Gemini) generated the
initial app scaffold; Muse built the real-data/qualitative pipelines,
integration, evaluation and documentation. Team directed design,
universe and evaluation choices. All data public.

## What's next
FinBERT scoring of the cached corpus, analyst-revision stream if a
free point-in-time source appears, vintage price data, and
regime-probability calibration.
