export interface PipelineFile {
  id: string;
  filename: string;
  milestone: string;
  summary: string;
  language: string;
  code: string;
}

export interface BuildMilestone {
  id: string;
  dates: string;
  title: string;
  deliverable: string;
  econometricsTip: string;
  defaultDone?: boolean;
}

export const BUILD_SCHEDULE: BuildMilestone[] = [
  {
    id: 'm1',
    dates: 'Completed',
    title: 'Real Market & Macro Pipeline (Zero Paid APIs)',
    deliverable: 'python/run_pipeline.py downloads Yahoo Finance adjclose + VIX and U.S. Treasury 10Y–2Y par yields (2018-01..2026-11, 107 complete months) with SHA-256 provenance in data/manifest.json.',
    econometricsTip: 'Excludes the partial current month and computes month-end close returns, trailing 21d realized vol, and trailing 3m momentum strictly using observations <= month-end.',
    defaultDone: true,
  },
  {
    id: 'm2',
    dates: 'Completed',
    title: 'Causal HMM Engine & Rolling Priors (src/quant/hmm.ts)',
    deliverable: 'Expanding-window 3-state diagonal Gaussian HMM + deterministic centroid relabeling + strictly causal 36m inverse-vol prior weights and rolling OLS betas/(GLD−TLT) sensitivities.',
    econometricsTip: 'Replacing static 2026 mktWeight (e.g. NVDA 9% in 2020) with causal 36m inverse-vol weights eliminated ~3.3%/yr of hidden look-ahead bias.',
    defaultDone: true,
  },
  {
    id: 'm3',
    dates: 'Completed',
    title: 'Point-in-Time Local FinBERT Corpus (python/fetch_qualitative.py)',
    deliverable: 'All 64 FOMC statements (federalreserve.gov) + 318 SEC 10-K/10-Q MD&As (EDGAR, 0 failures, 0 TOC hits) scored locally on CPU with ProsusAI/finbert (Apache 2.0, Araci 2019) and causal expanding demeaning.',
    econometricsTip: 'Enforces filingDate <= monthEndTradingDay AND exact America/New_York <16:00 ET EDGAR acceptanceDateTime cutoffs, catching 3 after-hours month-end filings.',
    defaultDone: true,
  },
  {
    id: 'm4',
    dates: 'Completed',
    title: 'BL + CVaR Optimizer, Drifted Turnover & Sensitivity Sweep',
    deliverable: 'Exact closed-form Black-Litterman posterior (canonical He-Litterman Omega baseline), 95% CVaR Stress mode, return-drifted turnover at 12 bps/side (24 bps round-trip), 3% no-trade band, and bun run sensitivity.',
    econometricsTip: 'Publishing the full 17-setting parameter sweep proves we did not cherry-pick a lucky setting (such as the noisy deadband=2% blip) to fake a positive IR.',
    defaultDone: true,
  },
  {
    id: 'm5',
    dates: 'Completed',
    title: 'Interactive Workbench, Citation Inspector & Screenshots',
    deliverable: 'React/TypeScript workbench exposing ablation curves, HMM regime timeline, FinBERT P+/P−/P0 & EDGAR UTC timestamps, BL return attribution, and 4 pre-captured screenshots in docs/screenshots/.',
    econometricsTip: 'Leads with the Honest Empirical Finding banner so judges immediately see the null/negative active IR (-0.75 on -31 bps/yr gap) alongside real MaxDD (-18.36%) and turnover (0.30x) gains.',
    defaultDone: true,
  },
  {
    id: 'm6',
    dates: 'Completed',
    title: 'Reproducibility, License & Honest Disclosures',
    deliverable: 'MIT LICENSE, one-command bun run ablation / sensitivity / lint / build, DEMO_SCRIPT.md, DEVPOST_DRAFT.md, GitHub Pages static workflow, and explicit limitations & AI-use disclosures.',
    econometricsTip: 'Every number in README.md and DEVPOST_DRAFT.md comes verbatim from running bun run ablation and bun run sensitivity on cached public data.',
    defaultDone: true,
  },
];

export const PYTHON_PIPELINE_FILES: PipelineFile[] = [
  {
    id: 'reproduce',
    filename: 'Quick Reproduction (Bun / Node)',
    milestone: 'TypeScript Quant Core & Web App',
    summary: 'Reproduce the exact 83-month walk-forward ablation, full 17-setting anti-overfitting sweep, type-check, and production bundle with zero API keys.',
    language: 'bash',
    code: `# 1. Install dependencies
bun install

# 2. Run 83-month walk-forward 4-way ablation (writes data/ablation_real.json)
bun run ablation

# 3. Run full 17-setting sensitivity sweep (turnoverPenalty, deadband, viewAlphaScale, tau)
bun run sensitivity

# 4. Type-check & build static web bundle
bun run lint
bun run build

# 5. Launch local workbench (includes optional /api/qualitative/extract Express server)
bun run dev`,
  },
  {
    id: 'requirements',
    filename: 'requirements.txt',
    milestone: 'Python Data & Optional Local FinBERT',
    summary: 'Free, key-free Python dependencies for market data, SEC/FOMC ingestion, and optional local CPU ProsusAI/finbert scoring.',
    language: 'text',
    code: `# RegimeBL real-data pipeline (python/) — no paid APIs or API keys
pandas>=2.0
numpy>=1.24
yfinance>=0.2.40
pyarrow>=14.0,<16
requests>=2.31
beautifulsoup4>=4.12

# Optional (free, local CPU FinBERT via ProsusAI/finbert, Apache 2.0):
#   pip install --index-url https://download.pytorch.org/whl/cpu torch
#   pip install transformers>=4.40
# If omitted, python/fetch_qualitative.py falls back to the fixed lexicon.`,
  },
  {
    id: 'market_pipeline',
    filename: 'python/run_pipeline.py',
    milestone: 'Layer 1 Data · Market & Macro',
    summary: 'Fetches daily adjusted closes + VIX (Yahoo Finance chart API, yfinance/Stooq fallbacks) and 10Y–2Y Treasury yield curve CSV, builds monthly_market.json, and validates zero look-ahead.',
    language: 'bash',
    code: `python3 -m venv .venv
.venv/bin/pip install -r requirements.txt

# Fetch daily prices + VIX + U.S. Treasury 10Y-2Y -> build monthly_market.json -> validate
.venv/bin/python python/run_pipeline.py

# Refresh raw cache from scratch
.venv/bin/python python/fetch_prices.py --force

# Outputs written to data/:
#   data/monthly_market.json  (107 complete months, 2018-01..2026-11)
#   data/summary.json         (coverage, sources, limitations)
#   data/manifest.json        (URLs, UTC fetch timestamps, SHA-256 hashes)`,
  },
  {
    id: 'qual_pipeline',
    filename: 'python/fetch_qualitative.py',
    milestone: 'Layer 2 Data · FOMC + SEC EDGAR + FinBERT',
    summary: 'Downloads all 64 FOMC statements and 318 SEC 10-K/10-Q MD&As (with TOC skipping & UTC acceptanceDateTime), scores locally with ProsusAI/finbert (or --scorer lexicon), and applies causal expanding demeaning.',
    language: 'bash',
    code: `# Install free CPU-only PyTorch + Hugging Face transformers (optional)
.venv/bin/pip install --index-url https://download.pytorch.org/whl/cpu torch
.venv/bin/pip install transformers

# Build point-in-time corpus with local ProsusAI/finbert (~4.7 min on 4 CPU cores)
.venv/bin/python python/fetch_qualitative.py --scorer finbert

# Or run the zero-torch Loughran-McDonald-style lexicon fallback
.venv/bin/python python/fetch_qualitative.py --scorer lexicon

# Outputs:
#   data/qualitative_corpus.json       (meta + 382 docs: 64 FOMC + 318 EDGAR MD&A)
#   src/data/qualitativeCorpus.json    (bundled into the web workbench)`,
  },
  {
    id: 'quant_modules',
    filename: 'src/quant/ Architecture Map',
    milestone: 'Pure TypeScript Econometrics Core',
    summary: 'All statistical modeling, Black-Litterman math, optimization, and walk-forward accounting implemented directly in TypeScript with zero external WASM or paid services.',
    language: 'text',
    code: `src/quant/
  hmm.ts            - Expanding 3-state Gaussian HMM (Baum-Welch + forward filter),
                      causal 36m inverse-vol prior weights & rolling OLS betas/(GLD-TLT)
  qualitative.ts    - Point-in-time filter (filingDate <= monthEndTradingDay & <16:00 ET),
                      age-decayed macro/leadership views, canonical He-Litterman Omega
  blackLitterman.ts - Exact closed-form posterior (mu_BL, Sigma_BL)
  optimizer.ts      - Bounded simplex MVO utility + 95% CVaR Stress solver + defensive floor
  backtest.ts       - 83-month walk-forward 4-way ablation, return-drifted turnover,
                      3% L1 no-trade deadband (never delays Stress floor), 12 bps/side costs
  linalg.ts         - Ridge-conditioned Gauss-Jordan inversion & weighted shrinkage covariance`,
  },
];
