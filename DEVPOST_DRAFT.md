# Devpost Submission Draft — AI in Finance: Investing & Financial Decisions

> **STATUS: LOCAL DRAFT ONLY — DO NOT PUBLISH WITHOUT OWNER APPROVAL.**
> **Deadline:** 10 Jan 2027, 23:45 ET.

---

## Project Name
**RegimeBL — Regime-Conditional Black-Litterman Workbench**

## Tagline
Fuse a strictly causal HMM regime engine with point-in-time FinBERT-scored FOMC + SEC MD&A views in a Black-Litterman optimizer — where signal disagreement inflates Ω and shrinks automatically back to the quant prior.

## Try It Out Links
- **GitHub Repository (MIT License):** https://github.com/sanchetishaurya-cyber/regimebl
- **Live Interactive Workbench (GitHub Pages):** https://sanchetishaurya-cyber.github.io/regimebl/ *(verify live status before final submit)*

## Built With
`typescript`, `react`, `vite`, `tailwindcss`, `recharts`, `express`, `bun`, `python`, `pytorch`, `huggingface-transformers`, `finbert`, `sec-edgar`, `yahoo-finance`, `us-treasury-data`, `github-pages`

---

## Inspiration
Black-Litterman was mathematically designed to blend a quantitative equilibrium prior with qualitative views weighted by confidence. Yet many AI-in-finance projects silently leak future information (full-sample regime fitting, static end-of-sample market-cap weights, after-hours filing dates, or cherry-picked bullish excerpts) and ignore trading costs. We set out to build a transparent, reproducible workbench that asks an honest empirical question: **when every single model input is made strictly causal and scored point-in-time with open-source FinBERT, does qualitative text actually beat pure quant net of costs?**

---

## What It Does
RegimeBL is a 3-layer quantitative workbench (TypeScript/React browser app + zero-cost Python data/NLP pipelines, no paid APIs):

1. **Layer 1 — Causal HMM Regime Engine & Rolling Priors (`src/quant/hmm.ts`):** Fits a 3-state diagonal Gaussian HMM on a strictly expanding window `[0 .. t-1]` (21-day SPY realized vol, CBOE VIX, 3m SPY momentum, 10Y–2Y Treasury spread) with deterministic centroid relabeling (`Low-Vol Bull`, `Transitional`, `High-Vol Stress`). Equilibrium prior weights `w_prior` (trailing 36-month inverse-volatility, `1/N` fallback for `< 6` burn-in months) and asset SPY betas / `(GLD − TLT)` inflation sensitivities (trailing 36-month rolling OLS, shrunk toward neutral priors for `< 12` burn-in months) are **100% strictly causal** — eliminating ex-post 2026 weight leakage.
2. **Layer 2 — Point-in-Time Local FinBERT View Engine (`python/fetch_qualitative.py`, `src/quant/qualitative.ts`):** Downloads every FOMC statement (`64` docs, `0` failures) from `federalreserve.gov` and every Form 10-K/10-Q MD&A (`318` docs, `0` failures, `0/318` Table-of-Contents hits) from SEC EDGAR across `2019-01-01..2026-11-30`. Scores all 382 documents locally on CPU with free, open-source **FinBERT (`ProsusAI/finbert`, Apache 2.0; Dogu Araci, 2019)** plus a fixed Loughran-McDonald-style lexicon fallback (`--scorer lexicon`). Enforces `filingDate <= monthEndTradingDay` and exact `America/New_York` **16:00 ET `acceptanceDateTime`** cutoffs, applies causal expanding demeaning and age decay to both streams, and inflates Ωᵢᵢ above the canonical He-Litterman baseline `τ · Pᵢ Σₖ Pᵢᵀ` whenever signals disagree or hedge.
3. **Layer 3 — Regime-Conditional BL & CVaR Optimizer (`src/quant/blackLitterman.ts`, `src/quant/optimizer.ts`):** Solves the exact closed-form Black-Litterman posterior `(μ_BL, Σ_BL)`, switching between **Mean-Variance Utility** (`turnoverPenalty = 0.35`) in Bull/Transitional regimes and **95% CVaR minimization** (`TLT + GLD >= 42%`, equity cap `10%`) in High-Vol Stress, with a principled **`3%` one-way L1 no-trade band** (`rebalanceDeadband = 0.03`) that skips small jitter rebalances while never delaying Stress defensive floor enforcement.

**Universe & Data:** 10 US equities (`AAPL`, `MSFT`, `NVDA`, `AMZN`, `JPM`, `UNH`, `XOM`, `CAT`, `PG`, `COST`) + `SPY`, `TLT`, `GLD`. Real monthly data `2018-01..2026-11` (107 complete months; `2018–2019` burn-in, `2020-01..2026-11` = 83-month walk-forward backtest). All rebalanced strategies start from identical `1/N` holdings at `2020-01`, with turnover measured against **return-drifted pre-rebalance holdings** at `12 bps/side` (`24 bps` round-trip).

---

## Verified Results (`2020-01..2026-11`, 83 Months, Net of Costs)

Produced verbatim by `bun install && bun run ablation` (exit code `0`, saved in `data/ablation_real.json`):

| Strategy | CAGR | Ann. Vol | Sharpe | Sortino | MaxDD | Calmar | Ann. Turnover | Net Total | IR vs Quant |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Baseline (SPY) | 14.19% | 16.74% | 0.73 | 1.17 | −23.93% | 0.59 | 0.00x | 150.44% | — |
| 1b. Baseline (1/N) | 20.62% | 15.31% | 1.15 | 2.05 | −20.28% | 1.02 | 0.29x | 265.63% | — |
| 2. Static MVO | 25.15% | 21.67% | 1.04 | 1.85 | −31.37% | 0.80 | 0.37x | 371.99% | — |
| 3. HMM Quant-Only | 12.91% | 11.68% | 0.89 | 1.47 | −18.10% | 0.71 | 0.30x | 131.66% | — |
| 4. Full Hybrid (HMM + FinBERT BL) | 12.60% | 11.68% | 0.86 | 1.42 | −18.36% | 0.69 | 0.30x | 127.22% | −0.75 |

**Key empirical takeaways (reported honestly):**
- **Null / slightly negative qualitative alpha on mega-cap US equities:** Real, point-in-time FinBERT FOMC + MD&A views trailed HMM Quant-Only by `−31 bps/yr` (`12.60%` vs `12.91%` CAGR, Sharpe `0.86` vs `0.89`). Because canonical Ω shrinkage + the `3%` deadband keep tracking error very tight (`~0.4%` annualized), that small `−31 bps/yr` gap yields `IR −0.75`. An apples-to-apples run with the fixed lexicon gave nearly identical results (`12.45%` CAGR, Sharpe `0.86`, `IR −0.67`).
- **Anti-overfitting transparency (`bun run sensitivity`):** Across our full 17-setting sweep of turnover penalty (`0.18..1.00`), no-trade deadband (`0%..8%`), view alpha scale (`±1.5%..±4.8%`), and τ (`0.025..0.100`), 16 of 17 settings show negative IR (`−0.19` to `−0.84`). Only `deadband = 2%` showed a noisy `+0.08` blip between `0%` (`−0.60`) and `3%` (`−0.75`), which we explicitly refuse to cherry-pick.
- **What DID work — risk & turnover control:** Compared with passive SPY (`16.74%` vol, `−23.93%` MaxDD, `0.73` Sharpe) and Static MVO (`21.67%` vol, `−31.37%` MaxDD), our causal HMM + CVaR + `3%` deadband architecture cut volatility to **`11.68%`**, achieved the **lowest Max Drawdown of all five strategies (`−18.10%` / `−18.36%`)**, cut annualized turnover by ~60% (from `0.75–0.79x` to **`0.30x`**, matching `1/N`'s `0.29x`), and beat SPY on Sharpe (`0.89` / `0.86` vs `0.73`).

---

## How We Built It
- **Quant Core (`src/quant/`):** Pure TypeScript from scratch — Gaussian HMM (log-space Baum-Welch + causal forward filter), causal 36m inverse-vol prior weights & rolling betas, weighted shrinkage covariance, exact closed-form Black-Litterman posterior `(μ_BL, Σ_BL)`, projected-gradient MVO + 95% CVaR solver with no-trade deadband, plus one-command ablation (`bun run ablation`) and full sensitivity sweep (`bun run sensitivity`).
- **Interactive Workbench (`src/components/`, React + Vite + Recharts):** Live walk-forward ablation with interactive controls (cost bps, disagreement λ, stress floor, no-trade deadband, τ, view alpha scale), HMM regime inspector, FinBERT probability + EDGAR timestamp citation explorer, and BL prior-to-posterior (`Πₖ` → `μ_BL`) attribution ledger. Pre-captured screenshots in `docs/screenshots/` and timed walkthrough in `DEMO_SCRIPT.md`.
- **Zero-Cost Data & FinBERT Pipelines (`python/`):** Yahoo Finance, U.S. Treasury yields, Federal Reserve FOMC statements, SEC EDGAR 10-K/10-Q MD&As, and local CPU `ProsusAI/finbert` (Apache 2.0, Araci 2019).
- **Reproduce:** `bun install && bun run ablation && bun run sensitivity && bun run lint && bun run build`.

---

## Challenges & Quant Audit Bugs We Caught
1. **Hidden ~3.3%/yr ex-post `mktWeight` look-ahead:** Earlier static 2026 weights gave `NVDA = 9.0%` starting in 2020; replacing them with causal 36m inverse-vol prior weights (`NVDA = 3.1%` at `2019-12`) and rolling betas eliminated that leakage and lowered MaxDD from `−23.5%` to `−18.1%`.
2. **Undrifted portfolio turnover:** Turnover had previously been computed against stale beginning-of-prior-month targets (understating Static MVO turnover by ~49%: `0.24x` vs `0.48x`) and `1/N` hardcoded `0.015/mo` (`0.18x/yr` vs actual `0.29x/yr`).
3. **After-hours EDGAR leak:** Checking actual SEC `acceptanceDateTime` timestamps caught 3 in-backtest month-end filings accepted after 16:00 ET (`NVDA 2021-02-26` 17:03 EST, `NVDA 2022-08-31` 17:01 EDT, `MSFT 2025-04-30` 16:08 EDT); enforced exact `America/New_York` 16:00 ET cutoffs.
4. **MD&A TOC & lexicon bugs + free local FinBERT:** Fixed Table-of-Contents extraction (`187/318` → `0/318`), removed an accidental `"in"` preposition from the fallback negative lexicon (`382/382` → `0/382`), and ran real `ProsusAI/finbert` locally on CPU (~4.7 min for 382 docs, zero paid APIs).

---

## Limitations
- **Universe survivorship bias:** The 10-equity universe is still fixed ex-post from today's liquid mega-caps, inflating absolute returns (especially Static MVO at `25.15%`).
- **Inverse-vol prior vs. cap weights:** Causal 36m inverse-vol overweights lower-vol defensive assets (`TLT`, `GLD`, `PG`, `COST`) relative to true historical market-cap weights (unavailable for free).
- **Same-close execution & monthly bars:** Trades execute at month-end close using month-end close features (zero post-close lag beyond the 16:00 ET EDGAR cutoff) and omit intra-month path risk.
- **Flat transaction costs:** Linear `12 bps/side` (`24 bps` round-trip); no market impact, regime-dependent spreads, taxes, or borrow/cash-yield modeling.
- **HMM probability saturation & NLP scope:** Diagonal Gaussian HMM probabilities saturate near `0%/100%`; FinBERT scores up to 6 non-boilerplate MD&A chunks per filing and was pretrained on financial news rather than SEC/FOMC prose; Analyst stream was dropped for lack of a free point-in-time source; Yahoo adjusted closes are as-downloaded rather than vintage.
- **Educational prototype only:** Not investment advice; no returns are promised; no personal financial data is used.

---

## AI-Use Disclosure & Attribution
- **AI coding assistance (directed by the team):** Google AI Studio (Gemini) generated the initial React/TypeScript workbench scaffold and optional local extraction endpoint; AI coding assistants (Muse and Antigravity) built the real-data and FOMC/EDGAR pipelines, audited `src/quant` for look-ahead bias and turnover bugs, implemented strictly causal rolling priors/betas, integrated free local CPU `ProsusAI/finbert`, created the reproducible sensitivity sweep and screenshots, verified all ablations/builds, and drafted documentation.
- **Open-source & data attribution:** Code licensed under MIT (`LICENSE`). Financial sentiment model: `ProsusAI/finbert` (Apache 2.0; Dogu Araci, *FinBERT: Financial Sentiment Analysis with Pre-trained Language Models*, 2019). Public data from Federal Reserve, SEC EDGAR, U.S. Treasury, and Yahoo Finance (educational use).
- Every metric reported above was produced verbatim by running `bun run ablation` and `bun run sensitivity` on public data; no results were invented or tuned to look positive.

---

## What's Next
- Expand to a survivorship-free historical constituent universe with point-in-time market-cap weights and 1-day execution lag (`t+1` open/close).
- Add HMM emission-variance calibration (temperature scaling) to soften `0%/100%` regime probabilities.
- Test domain-adapted SEC/FOMC language models and integrate a free point-in-time earnings/revision feed if one becomes publicly available.
