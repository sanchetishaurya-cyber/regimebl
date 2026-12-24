# RegimeBL — 3-Minute Devpost Demo Script & Capture Checklist

> **DRAFT ONLY — Local review copy for AI in Finance Devpost (due 10 Jan 2027).**
> Every number in this script is reproduced verbatim by `bun run ablation` and `bun run sensitivity`.

---

## Pre-Recording Setup (60 seconds before recording)

1. Run clean verification in terminal:
   ```bash
   bun install
   bun run ablation
   bun run sensitivity
   bun run build
   bun run preview -- --port 4173
   ```
2. Open `http://localhost:4173` in a clean browser window at **1440×900** (or 1920×1080, 100% zoom, bookmarks bar hidden).
3. Verify `localStorage` is clean (or open a Private/Incognito window so the default `Local FinBERT (ProsusAI/finbert)` 382-document corpus loads).
4. Optional: keep a second terminal tab ready showing the verbatim output of `bun run ablation` and `bun run sensitivity`.

---

## Timed 3-Minute Walkthrough Narration & Click Path

### 0:00 – 0:25 | Opening & Core Research Question (`Walk-Forward Ablation`)
- **On screen:** Default landing tab (`Walk-Forward Ablation`), showing the 4 KPI cards, the dark **Honest Empirical Finding** banner, and the **Growth of $100** chart.
- **Narration:**
  > "Most AI-in-finance prototypes fit regimes on the full sample, cherry-pick bullish filings with hindsight, or ignore trading costs. With **RegimeBL**, we asked a stricter question: if we fuse a causal 3-state HMM regime engine with every real FOMC statement and SEC 10-K/10-Q MD&A filing from 2019 to 2026 — scored locally with open-source **FinBERT (`ProsusAI/finbert`)**, with zero paid APIs and strict 16:00 ET filing cutoffs — does the qualitative Black-Litterman layer actually beat pure quant net of costs?"

### 0:25 – 1:05 | Honest Ablation & Anti-Overfitting Controls (`Walk-Forward Ablation`)
- **Actions:**
  1. Point to the **Honest Empirical Finding** callout and scroll to the **4-Way Model Ablation Matrix**.
  2. Switch chart tabs briefly: **Growth of $100** → **Drawdowns** → **Defensive Rotation**.
  3. Drag the **No-Trade Band (L1 Deadband)** slider from `3%` to `0%` and back to `3%` (and toggle **Transaction Costs** briefly) so judges see the full 83-month walk-forward recomputing live in the browser.
- **Narration:**
  > "Our honest answer is **no** — on 83 strictly walk-forward months (`2020-01` to `2026-11`), Full Hybrid delivered `12.60%` CAGR and `0.86` Sharpe versus `12.91%` CAGR and `0.89` Sharpe for HMM Quant-Only (`IR −0.75` on a `-31 bps/yr` active gap over tiny `~0.4%` tracking error). Why is that a strength? First, our **Disagreement → Ω shrinkage** kept noisy filings from hurting the portfolio. Second, causal HMM CVaR switching + our `3%` no-trade band cut annualized turnover to `0.30x`, cut volatility to `11.68%` (vs `16.74%` SPY and `21.67%` Static MVO), and delivered the lowest Max Drawdown of all five strategies at `−18.36%` (vs `−23.93%` SPY and `−31.37%` Static MVO). Third, in `scripts/run-sensitivity.ts`, we publish the full parameter sweep rather than cherry-picking a single lucky setting."

### 1:05 – 1:45 | Layer 1: Strictly Causal HMM & Rolling Prior (`Layer 1 · HMM Regimes`)
- **Actions:**
  1. Click **Layer 1 · HMM Regimes** in the left sidebar.
  2. Select `2020-04` (COVID shock) and then `2022-06` (rate-hike / curve inversion stress) in the date dropdown.
  3. Point to the **Filtered Regime Probability Timeline**, **Transition Matrix A**, and **Implied Equilibrium Prior Returns (`Causal 36m Inv-Vol`)**.
- **Narration:**
  > "At every rebalance month $t$, Layer 1 refits the 3-state Gaussian HMM strictly on `[0 .. t-1]` using realized vol, VIX, 3-month SPY momentum, and the 10Y–2Y Treasury spread, with deterministic centroid relabeling to prevent label-switching. Even the Black-Litterman equilibrium prior weights $w_{\text{prior}}$ and betas are estimated causally from trailing 36-month inverse-volatility and rolling regressions — eliminating ex-post 2026 weight leakage like giving NVDA a 9% weight in 2020."

### 1:45 – 2:25 | Layer 2: Point-in-Time FinBERT & Disagreement → Ω (`Layer 2 · Qual NLP & Ω`)
- **Actions:**
  1. Click **Layer 2 · Qual NLP & Ω**.
  2. Point to the **Active Black-Litterman View Matrix (`P, Q, Ω`)** showing **Disagreement** and **Pull toward Q**.
  3. Scroll the **Point-in-Time Qualitative Corpus (382)** panel, highlighting `Local FinBERT (ProsusAI/finbert)`, `FinBERT P+ / P− / P0`, and the exact **EDGAR UTC acceptance timestamp**.
  4. (Optional live interaction) Click **Score with Lexicon Fallback** on a preset to show instant browser-side recomputation of $(P, Q, \Omega)$.
- **Narration:**
  > "Layer 2 scores all 64 FOMC statements and 318 SEC 10-K/10-Q MD&A filings locally on CPU with `ProsusAI/finbert` — 0 extraction failures and 0 Table-of-Contents contamination. Every EDGAR filing is gated not just by filing date, but by its exact `America/New_York` `acceptanceDateTime` before the 16:00 ET closing bell — catching 3 after-hours month-end filings that would otherwise leak. When leadership tone, macro tone, and hedging language disagree, $\Omega_{ii}$ inflates above the canonical He-Litterman baseline $\tau P_i \Sigma_k P_i^T$, shrinking the view back toward the quantitative prior."

### 2:25 – 3:00 | Layer 3: BL Posterior & Stress CVaR + Closing (`Layer 3 · BL Optimizer`)
- **Actions:**
  1. Click **Layer 3 · BL Optimizer**.
  2. Show the **Prior $\Pi_k$ vs. Posterior $\mu_{\text{BL}}$** bar chart and **13-Asset Allocation Ledger**.
  3. Toggle **Filtered Regime** vs **Simulate Stress CVaR** to show the defensive `TLT + GLD >= 42%` floor and `10%` equity cap.
- **Narration:**
  > "Finally, Layer 3 solves the closed-form Black-Litterman posterior and switches from Mean-Variance Utility with an L1 turnover penalty in Bull/Transitional regimes to empirical 95% CVaR minimization with a 42% defensive floor in High-Vol Stress. Everything is reproducible locally in three commands — `bun install`, `bun run ablation`, `bun run build` — with full disclosures on survivorship bias, limitations, and AI assistance. Thank you."

---

## Judge Q&A Cheat Sheet

- **"Why is Full Hybrid IR negative (`-0.75`)?"**
  Active return difference is only `-31 bps/yr` (`12.60%` vs `12.91%`), divided by a very small `~0.4%` tracking error (tight because $\Omega$ shrinkage + the 3% deadband restrain noisy bets). Quarterly 10-K/10-Q MD&As are filed 30–60 days after quarter-end, so for mega-cap US stocks most of that information is already priced in. Reporting that honestly — instead of tuning until IR turns positive — is the point of an ablation study.
- **"Why did your CAGR drop from `16.88%` to `12.91%` after removing static `mktWeight`?"**
  Because the earlier static `mktWeight` embedded 2026-era market caps (like `NVDA = 9%`) starting in 2020 — a ~3.3%/yr hidden look-ahead bias! Replacing it with strictly causal 36-month inverse-vol prior weights removed that bias and cut MaxDD from `-23.5%` to `-18.1%`.
- **"Did you tune the 3% deadband to make results look better?"**
  No — `bun run sensitivity` prints the full grid (`0%`, `2%`, `3%`, `5%`, `8%`). In fact, `2%` accidentally had a lucky `+0.08` IR blip, which we explicitly did **not** cherry-pick.

---

## Screenshot Capture Checklist (Pre-Captured in `docs/screenshots/`)

| File | Tab | Verified Visual Checks |
|---|---|---|
| `docs/screenshots/01-ablation.png` | Walk-Forward Ablation | 4 KPI cards (amber IR `-0.75`), Honest Empirical Finding banner, Growth of `$100` chart, Deadband/View-Scale sliders, 5-row Ablation Matrix |
| `docs/screenshots/02-hmm-regimes.png` | Layer 1 · HMM Regimes | Stacked probability timeline, VIX & 10Y–2Y chart, Transition Matrix A, Centroids, `Causal 36m Inv-Vol` prior returns |
| `docs/screenshots/03-qualitative-finbert.png` | Layer 2 · Qual NLP & $\Omega$ | Active $(P, Q, \Omega)$ matrix with Pull-toward-Q bars, 382-doc corpus showing `Local FinBERT (ProsusAI/finbert)`, `P+/P−/P0`, and `EDGAR ...Z` timestamps |
| `docs/screenshots/04-optimizer.png` | Layer 3 · BL Optimizer | Active solver objective (`Min 95% CVaR` / `Mean-Variance Utility`), Prior vs Posterior bar chart, Hybrid vs Quant weights, 13-asset ledger |
