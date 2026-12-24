# RegimeBL — Regime-Conditional Black-Litterman Workbench

An interactive TypeScript/React quantitative research workbench and reproducible Python data/NLP pipeline that tests whether point-in-time macroeconomic (FOMC) and corporate leadership (SEC 10-K/10-Q MD&A) language improves a strictly causal regime-conditional Black-Litterman portfolio — and reports the honest empirical result.

- **Interactive Static Demo (GitHub Pages):** https://sanchetishaurya-cyber.github.io/regimebl/ *(deployed via `.github/workflows/deploy-pages.yml`; runs 100% client-side with zero API keys)*
- **License:** [MIT License](LICENSE) · **NLP Model Attribution:** [`ProsusAI/finbert`](https://huggingface.co/ProsusAI/finbert) (Apache 2.0; Dogu Araci, *FinBERT: Financial Sentiment Analysis with Pre-trained Language Models*, 2019)

> **Educational Research Prototype Only:** Built for the *AI in Finance: Investing & Financial Decisions* hackathon (deadline 10 Jan 2027). This project is **not investment advice**, uses only public data, uses no personal financial information, and makes no return guarantees.

---

## Screenshots

| Walk-Forward Ablation & Honest Rigor Summary | Layer 1 · Causal HMM Regimes & Priors |
|---|---|
| ![Walk-Forward Ablation Dashboard](docs/screenshots/01-ablation.png) | ![Layer 1 HMM Regimes](docs/screenshots/02-hmm-regimes.png) |
| **Layer 2 · Point-in-Time FinBERT Views & Ω Shrinkage** | **Layer 3 · Black-Litterman Posterior & CVaR Optimizer** |
| ![Layer 2 Qualitative FinBERT & Omega](docs/screenshots/03-qualitative-finbert.png) | ![Layer 3 BL & CVaR Optimizer](docs/screenshots/04-optimizer.png) |

---

## Architecture (3 Layers)

1. **Layer 1 — Causal HMM Regime Engine & Rolling Priors (`src/quant/hmm.ts`)**
   - Expanding-window 3-state diagonal Gaussian Hidden Markov Model trained via regularized Baum-Welch EM strictly on `[0 .. t-1]` at each rebalance date.
   - Four observable macro/market inputs: 21-day annualized SPY realized volatility, CBOE VIX close, negated 3-month SPY momentum, and negated 10Y–2Y Treasury yield spread.
   - Deterministic centroid relabeling (`Low-Vol Bull`, `Transitional`, `High-Vol Stress`) prevents label-switching across refits.
   - **Strictly causal equilibrium prior weights & betas (zero ex-post static `UNIVERSE` leakage):** Prior weights $w_{\text{prior}}$ use trailing 36-month inverse-volatility (`computeCausalPriorWeights`, falling back to `1/N` if `< 6` burn-in months; at `2020-01` backtest start, `24` full burn-in months are available). Asset SPY betas and `(GLD − TLT)` inflation-sensitivity proxies (`computeCausalAssetSensitivities`) are estimated via trailing 36-month rolling OLS (linearly shrunk toward neutral priors if `< 12` burn-in months). All rebalanced strategies start from identical `1/N` weights at `2020-01`.

2. **Layer 2 — Point-in-Time Qualitative View Engine (`src/quant/qualitative.ts`, `python/fetch_qualitative.py`)**
   - Ingests every FOMC statement (`64` statements, `0` failures) from `federalreserve.gov` and every Form 10-K/10-Q MD&A (`318` filings, `0` failures; 31–32 per equity, `0/318` Table-of-Contents hits) from SEC EDGAR across `2019-01-01..2026-11-30`.
   - Scored locally with free, open-source **FinBERT (`ProsusAI/finbert`, Apache 2.0, Araci 2019)** on CPU-only PyTorch (zero paid APIs, zero API keys), with a fixed Loughran-McDonald-style lexicon fallback (`--scorer lexicon`) and an optional local Express Gemini structured JSON extractor (`server.ts`, `gemini-2.5-flash`, only when `GEMINI_API_KEY` is set locally).
   - Strict point-in-time filtering: only documents with `filingDate <= monthEndTradingDay` and SEC EDGAR `acceptanceDateTime` strictly before `16:00 America/New_York` on the month-end close day enter month $t$ weights.
   - Maps causally expanding-demeaned, age-decayed tone (including age-decayed macro context) into Black-Litterman view returns $Q$ (`viewAlphaScale = ±3.0%` p.a. single-stock, `±2.5%` macro) and maps cross-stream disagreement + modal hedging + inverse confidence into view uncertainty $\Omega_{ii}$ above the canonical He-Litterman baseline $\tau P_i \Sigma_k P_i^T$, shrinking the posterior automatically back toward $\Pi_k$ when signals conflict.

3. **Layer 3 — Regime-Conditional Black-Litterman & CVaR Optimizer (`src/quant/blackLitterman.ts`, `src/quant/optimizer.ts`)**
   - Exact closed-form Black-Litterman posterior $(\mu_{\text{BL}}, \Sigma_{\text{BL}})$.
   - Switches objective by filtered regime: **Mean-Variance Utility** with smooth L1 turnover penalty (`turnoverPenalty = 0.35`) in Bull/Transitional regimes, and empirical **95% CVaR minimization** with a defensive floor (`TLT + GLD >= 42%`, equity cap `10%`) in High-Vol Stress.
   - Applies a principled **`3%` one-way L1 no-trade band** (`rebalanceDeadband = 0.03`) to skip small monthly jitter trades while always enforcing immediate rebalancing when the Stress defensive floor is breached.

---

## Quick Start & Reproduction

**Prerequisites:** [Bun](https://bun.sh/) (or Node.js 20+), plus Python 3.10+ only if regenerating raw data/NLP caches.

```bash
# 1. Install JS/TS dependencies
bun install

# 2. Run the 83-month walk-forward 4-way ablation (writes data/ablation_real.json)
bun run ablation

# 3. Run the full anti-overfitting parameter sensitivity sweep (turnover, deadband, view scale, tau)
bun run sensitivity

# 4. Type-check and build the production web bundle
bun run lint
bun run build

# 5. (Optional) Launch the interactive workbench locally
bun run dev
```

Demo narration and capture checklist: see [`DEMO_SCRIPT.md`](DEMO_SCRIPT.md) and pre-captured screenshots in `docs/screenshots/`.

---

## Verified Walk-Forward Ablation Results

Reproduced verbatim via `bun install && bun run ablation` (exit code `0`, writes `data/ablation_real.json`).

- **Market data:** Real monthly returns `2018-01..2026-11` (107 complete months; `2018-01..2019-12` burn-in).
- **Backtest window:** `2020-01..2026-11` (**83 monthly periods**).
- **Causality & execution:** Weights formed with information available through the `16:00 ET` close of `monthEndTradingDay` of month $t-1$ earn month $t$ returns.
- **Turnover & costs:** Measured against **return-drifted pre-rebalance holdings** for all rebalanced strategies (including `1/N`) at `12 bps/side` (`24 bps` round-trip, i.e. `12 bps × 2` on one-way turnover). Risk-free rate assumption = `2.5%` p.a.

### Default Corpus: Real FOMC + SEC EDGAR MD&A (382 docs, Local `ProsusAI/finbert`, views active `83/83` months)

| Strategy | CAGR | Ann. Vol | Sharpe | Sortino | MaxDD | Calmar | Ann. Turnover | Net Total | IR vs Quant |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1. Baseline (SPY) | 14.19% | 16.74% | 0.73 | 1.17 | −23.93% | 0.59 | 0.00x | 150.44% | — |
| 1b. Baseline (1/N) | 20.62% | 15.31% | 1.15 | 2.05 | −20.28% | 1.02 | 0.29x | 265.63% | — |
| 2. Static MVO | 25.15% | 21.67% | 1.04 | 1.85 | −31.37% | 0.80 | 0.37x | 371.99% | — |
| 3. HMM Quant-Only | 12.91% | 11.68% | 0.89 | 1.47 | −18.10% | 0.71 | 0.30x | 131.66% | — |
| 4. Full Hybrid (HMM + FinBERT BL) | 12.60% | 11.68% | 0.86 | 1.42 | −18.36% | 0.69 | 0.30x | 127.22% | −0.75 |

*(Latest causal regime at `2026-11`: `High-Vol Stress`, probabilities `[0.000, 0.000, 1.000]`.)*

### Scorer & Corpus Comparisons (same 83-month causal engine & cost model)

| Qualitative Corpus Variant | Docs | Full Hybrid CAGR | Vol | Sharpe | MaxDD | Ann. Turnover | IR vs Quant |
|---|---:|---:|---:|---:|---:|---:|---:|
| **Local `ProsusAI/finbert` (default)** | 382 | 12.60% | 11.68% | 0.86 | −18.36% | 0.30x | −0.75 |
| Fixed Loughran-McDonald lexicon (`--scorer lexicon`) | 382 | 12.45% | 11.62% | 0.86 | −18.35% | 0.30x | −0.67 |
| Legacy hand-curated corpus (hindsight-selected; **not evidence**) | 26 | 12.94% | 11.64% | 0.89 | −17.75% | 0.30x | +0.04 |

### Full Anti-Overfitting Sensitivity Sweep (`bun run sensitivity`)

To guard against parameter cherry-picking, we report the complete sweep across turnover penalty, no-trade deadband, view alpha scale, and $\tau$ (defaults are pre-specified round values: `turnoverPenalty=0.35`, `deadband=3%`, `viewAlphaScale=±3.0%`, `tau=0.05` — **not** selected by maximizing IR):

| Sweep Dimension & Setting | Quant CAGR | Quant Sharpe | Quant MaxDD | Quant TO | Hybrid CAGR | Hybrid Sharpe | Hybrid MaxDD | Hybrid TO | IR vs Quant |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `tp=0.18, db=0%` | 13.58% | 0.93 | −21.00% | 0.53x | 13.45% | 0.92 | −20.87% | 0.55x | −0.19 |
| `tp=0.35, db=0%` | 13.22% | 0.91 | −18.89% | 0.40x | 12.91% | 0.88 | −19.01% | 0.41x | −0.60 |
| `tp=0.50, db=0%` | 12.90% | 0.89 | −18.39% | 0.35x | 12.74% | 0.87 | −18.36% | 0.36x | −0.44 |
| `tp=0.75, db=0%` | 12.61% | 0.87 | −18.09% | 0.27x | 12.43% | 0.85 | −18.33% | 0.27x | −0.52 |
| `tp=1.00, db=0%` | 12.09% | 0.82 | −18.53% | 0.22x | 11.94% | 0.81 | −18.96% | 0.22x | −0.44 |
| `tp=0.35, db=2%` *(noisy blip; not cherry-picked)* | 13.07% | 0.90 | −18.19% | 0.33x | 13.13% | 0.90 | −18.66% | 0.35x | +0.08 |
| **`tp=0.35, db=3%` (default)** | **12.91%** | **0.89** | **−18.10%** | **0.30x** | **12.60%** | **0.86** | **−18.36%** | **0.30x** | **−0.75** |
| `tp=0.35, db=5%` | 12.92% | 0.88 | −17.76% | 0.28x | 12.66% | 0.87 | −18.03% | 0.27x | −0.48 |
| `tp=0.35, db=8%` | 12.21% | 0.82 | −17.85% | 0.21x | 12.02% | 0.81 | −17.49% | 0.22x | −0.34 |
| `alpha=±1.5%, tau=0.05` | 12.91% | 0.89 | −18.10% | 0.30x | 12.81% | 0.88 | −17.84% | 0.30x | −0.28 |
| `alpha=±2.5%, tau=0.05` | 12.91% | 0.89 | −18.10% | 0.30x | 12.64% | 0.87 | −18.54% | 0.30x | −0.57 |
| `alpha=±4.8%, tau=0.05` | 12.91% | 0.89 | −18.10% | 0.30x | 12.60% | 0.86 | −18.65% | 0.33x | −0.44 |
| `tau=0.025, alpha=±3.0%` | 12.91% | 0.89 | −18.10% | 0.30x | 12.58% | 0.86 | −18.24% | 0.30x | −0.84 |
| `tau=0.100, alpha=±3.0%` | 12.91% | 0.89 | −18.10% | 0.30x | 12.59% | 0.86 | −18.25% | 0.31x | −0.61 |

**Honest read:**
1. **Qualitative BL does not beat Quant-Only net of costs:** Across 16 of 17 sweep settings, Full Hybrid trails HMM Quant-Only slightly (`12.60%` vs `12.91%` CAGR at default, active return gap `−31 bps/yr`). Because canonical He-Litterman $\Omega$ shrinkage + the `3%` deadband compress tracking error to `~0.4%` annualized, that small `−31 bps/yr` gap yields `IR −0.75`. We deliberately did **not** cherry-pick `deadband = 2%` (`IR +0.08`), which is a single-threshold discretization artifact surrounded by negative IRs (`−0.60` at `0%`, `−0.75` at `3%`).
2. **Eliminating ex-post `mktWeight` removed ~3.3%/yr of hidden look-ahead bias:** Earlier static 2026 `mktWeight` gave `NVDA` a `9.0%` equilibrium weight starting in 2020 (vs `3.1%` under causal 36m inverse-vol), inflating HMM Quant CAGR to `16.88%` (`−23.49%` MaxDD).
3. **Genuine risk & turnover improvements:** Combining causal priors with `turnoverPenalty = 0.35` and a `3%` no-trade band cut turnover by ~60% (from `0.75–0.79x` down to **`0.30x`**, matching `1/N`'s `0.29x` and beating Static MVO's `0.37x`), cut volatility to **`11.68%`** (vs `16.74%` SPY / `21.67%` Static MVO), and achieved the lowest Max Drawdown of all strategies (**`−18.10%` / `−18.36%`** vs `−23.93%` SPY, `−20.28%` `1/N`, `−31.37%` Static MVO) while beating SPY on Sharpe (`0.89` / `0.86` vs `0.73`).

---

## Real Data & Qualitative Pipelines (Python, Zero Paid APIs)

- **Market & Macro (`python/run_pipeline.py`):** Yahoo Finance chart API (`adjclose`, dividend/split adjusted) + `^VIX` + U.S. Treasury daily `10 Yr − 2 Yr` par yield curve CSV (with `yfinance`, Stooq, and FRED fallbacks). Provenance & SHA-256 hashes recorded in `data/manifest.json` and `data/summary.json`.
- **Qualitative Corpus & Free Local FinBERT (`python/fetch_qualitative.py`):** All 64 FOMC statements (`federalreserve.gov`) + 318 Form 10-K/10-Q MD&As (`SEC EDGAR`, `0` failures, `0` TOC hits, exact UTC `acceptanceDateTime` recorded). Analyst stream dropped (no free point-in-time source). Scored locally via CPU-only PyTorch + `ProsusAI/finbert` (Apache 2.0, zero API keys; observed raw means: FOMC `+0.074`, MD&A `−0.017`), then causally expanding-demeaned (`×2.5`, clipped to `[-0.95, 0.95]`).

```bash
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python python/run_pipeline.py
# Optional free local CPU FinBERT (~4.7 min on 4 CPU cores; omit for lexicon fallback):
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch
.venv/bin/pip install transformers
.venv/bin/python python/fetch_qualitative.py --scorer finbert
```

---

## Limitations & Disclosures

1. **Universe survivorship & selection bias:** Although static `mktWeight` and `beta` were replaced with strictly causal rolling estimates, the 10-equity universe itself is still fixed ex-post from today's liquid mega-caps; delisted or shrunken firms are absent, inflating absolute CAGRs (especially Static MVO at `25.15%`).
2. **Inverse-vol prior vs. true historical market-cap weights:** Without a free historical shares-outstanding market-cap feed, causal 36m inverse-volatility serves as the equilibrium benchmark prior $w_{\text{prior}}$ — which overweights lower-volatility defensive assets (`TLT`, `GLD`, `PG`, `COST`) relative to cap weights.
3. **Same-close execution & monthly sampling:** Rebalancing trades at the month-end closing price on the same close that produces HMM features (zero post-close execution lag beyond the `16:00 ET` EDGAR acceptance cutoff), and monthly bars discard intra-month drawdown paths.
4. **Simplified transaction costs:** Flat linear `12 bps/side` (`24 bps` round-trip); no market impact, bid-ask widening during stress, taxes, or borrow/cash-yield dynamics.
5. **HMM probability saturation:** Diagonal Gaussian emissions with variance floor `0.16` produce overconfident regime probabilities near `0%` or `100%` (latest month `2026-11`: `100.0%` High-Vol Stress).
6. **NLP & view-mapping scope:** FinBERT scores up to the first 6 non-boilerplate MD&A chunks per filing; `ProsusAI/finbert` was pretrained on financial news rather than central-bank/SEC prose; `viewAlphaScale`, `rebalanceDeadband`, and expanding-demeaning scale (`×2.5`) are heuristic (sensitivity reported in full above); Analyst stream is absent; Yahoo adjusted closes are as-downloaded rather than vintage.
7. **Not financial advice:** Educational walk-forward study only — on this sample, the qualitative layer added negative active return (`−31 bps/yr`, `IR −0.75`) net of costs.

---

## AI-Use Disclosure

This project was built with AI coding assistance under human direction:
- **Google AI Studio / Gemini** generated the initial React/TypeScript workbench scaffold and optional `/api/qualitative/extract` endpoint.
- **AI coding assistants (Muse and Antigravity)** built the real-data and SEC/FOMC qualitative pipelines, audited `src/quant` for look-ahead bias and turnover accounting bugs, replaced static ex-post weights/betas with strictly causal rolling estimates, integrated free local `ProsusAI/finbert`, built the reproducible sensitivity sweep and screenshots, verified all ablations/builds, and drafted documentation.
- All data are public (Yahoo Finance, U.S. Treasury, Federal Reserve, SEC EDGAR); no private or personal financial information is used; every reported number comes verbatim from running the repository code.
