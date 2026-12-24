import realMonthlyMarket from '../data/realMonthlyMarket.json' with { type: 'json' };
import qualitativeCorpus from '../data/qualitativeCorpus.json' with { type: 'json' };
import type { Asset, MonthlyMarketPoint, QualitativeDocument, QualitativeStream } from './types.ts';

/**
 * Hybrid Universe: 10 Liquid US Equities (sharp leadership MD&A + analyst signals)
 * + SPY (broad market anchor) + TLT & GLD (stress-regime defensive rotation assets).
 */
export const UNIVERSE: Asset[] = [
  { ticker: 'AAPL', name: 'Apple Inc.', sector: 'Information Technology', role: 'equity', mktWeight: 0.115, beta: 1.15, rateSensitivity: 0.35, inflationSensitivity: -0.10, idiosyncraticVol: 0.14 },
  { ticker: 'MSFT', name: 'Microsoft Corp.', sector: 'Information Technology', role: 'equity', mktWeight: 0.115, beta: 1.08, rateSensitivity: 0.40, inflationSensitivity: -0.15, idiosyncraticVol: 0.13 },
  { ticker: 'NVDA', name: 'NVIDIA Corp.', sector: 'Semiconductors', role: 'equity', mktWeight: 0.090, beta: 1.55, rateSensitivity: 0.55, inflationSensitivity: -0.20, idiosyncraticVol: 0.28 },
  { ticker: 'AMZN', name: 'Amazon.com Inc.', sector: 'Consumer Discretionary', role: 'equity', mktWeight: 0.085, beta: 1.24, rateSensitivity: 0.45, inflationSensitivity: -0.15, idiosyncraticVol: 0.17 },
  { ticker: 'JPM', name: 'JPMorgan Chase', sector: 'Financials', role: 'equity', mktWeight: 0.065, beta: 1.06, rateSensitivity: -0.35, inflationSensitivity: 0.20, idiosyncraticVol: 0.14 },
  { ticker: 'UNH', name: 'UnitedHealth Group', sector: 'Healthcare', role: 'equity', mktWeight: 0.055, beta: 0.72, rateSensitivity: 0.05, inflationSensitivity: 0.05, idiosyncraticVol: 0.14 },
  { ticker: 'XOM', name: 'Exxon Mobil Corp.', sector: 'Energy', role: 'equity', mktWeight: 0.055, beta: 0.85, rateSensitivity: -0.25, inflationSensitivity: 0.78, idiosyncraticVol: 0.18 },
  { ticker: 'CAT', name: 'Caterpillar Inc.', sector: 'Industrials', role: 'equity', mktWeight: 0.045, beta: 1.14, rateSensitivity: -0.20, inflationSensitivity: 0.35, idiosyncraticVol: 0.16 },
  { ticker: 'PG', name: 'Procter & Gamble', sector: 'Consumer Staples', role: 'equity', mktWeight: 0.045, beta: 0.54, rateSensitivity: 0.15, inflationSensitivity: -0.05, idiosyncraticVol: 0.11 },
  { ticker: 'COST', name: 'Costco Wholesale', sector: 'Consumer Staples', role: 'equity', mktWeight: 0.050, beta: 0.76, rateSensitivity: 0.20, inflationSensitivity: 0.10, idiosyncraticVol: 0.13 },
  { ticker: 'SPY', name: 'SPDR S&P 500 ETF', sector: 'Broad Equity', role: 'benchmark', mktWeight: 0.140, beta: 1.00, rateSensitivity: 0.15, inflationSensitivity: 0.00, idiosyncraticVol: 0.015 },
  { ticker: 'TLT', name: 'iShares 20+ Yr Treasury', sector: 'Long Duration Bonds', role: 'defensive', mktWeight: 0.080, beta: -0.18, rateSensitivity: 1.35, inflationSensitivity: -0.65, idiosyncraticVol: 0.06 },
  { ticker: 'GLD', name: 'SPDR Gold Shares', sector: 'Precious Metals', role: 'defensive', mktWeight: 0.060, beta: 0.04, rateSensitivity: 0.45, inflationSensitivity: 0.72, idiosyncraticVol: 0.08 },
];

export const TICKERS = UNIVERSE.map((a) => a.ticker);

// Deterministic Mulberry32 PRNG so every run is 100% reproducible
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randn(rng: () => number): number {
  const u1 = Math.max(rng(), 1e-10);
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

interface MacroPhase {
  start: string;
  end: string;
  regime: 'bull' | 'trans' | 'stress';
  spyMonthlyDrift: number;
  spyMonthlyVol: number;
  rateFactorDrift: number; // Positive = yields falling (TLT up)
  inflationDrift: number; // Positive = inflation shock (XOM, GLD up)
  vixBase: number;
  spread10Y2Y: number;
  note: string;
  sectorTilts?: Partial<Record<string, number>>;
}

/**
 * Historical regime calendar spanning 2018-01 through 2026-12 (108 months).
 * 2018-01 to 2019-12 serves as strictly out-of-backtest initial training burn-in
 * so the walk-forward expanding HMM starts cleanly on 2020-01 without look-ahead.
 */
const MACRO_PHASES: MacroPhase[] = [
  {
    start: '2018-01',
    end: '2018-09',
    regime: 'bull',
    spyMonthlyDrift: 0.011,
    spyMonthlyVol: 0.032,
    rateFactorDrift: -0.008,
    inflationDrift: 0.004,
    vixBase: 14.5,
    spread10Y2Y: 0.42,
    note: 'Late-cycle expansion with gradual Fed tightening',
  },
  {
    start: '2018-10',
    end: '2018-12',
    regime: 'stress',
    spyMonthlyDrift: -0.044,
    spyMonthlyVol: 0.058,
    rateFactorDrift: 0.022,
    inflationDrift: -0.015,
    vixBase: 26.5,
    spread10Y2Y: 0.18,
    note: 'Q4 2018 Fed autopilot & trade-war volatility shock',
  },
  {
    start: '2019-01',
    end: '2019-12',
    regime: 'bull',
    spyMonthlyDrift: 0.021,
    spyMonthlyVol: 0.028,
    rateFactorDrift: 0.014,
    inflationDrift: 0.002,
    vixBase: 14.2,
    spread10Y2Y: 0.14,
    note: 'Fed dovish pivot and low-volatility expansion',
  },
  {
    start: '2020-01',
    end: '2020-01',
    regime: 'trans',
    spyMonthlyDrift: 0.001,
    spyMonthlyVol: 0.035,
    rateFactorDrift: 0.025,
    inflationDrift: -0.005,
    vixBase: 18.8,
    spread10Y2Y: 0.18,
    note: 'Early pandemic uncertainty in Asia supply chains',
  },
  {
    start: '2020-02',
    end: '2020-04',
    regime: 'stress',
    spyMonthlyDrift: -0.042,
    spyMonthlyVol: 0.072,
    rateFactorDrift: 0.036,
    inflationDrift: -0.020,
    vixBase: 44.0,
    spread10Y2Y: 0.45,
    note: 'COVID-19 liquidity shock; emergency Fed cuts to zero & flight to Treasuries/Gold',
    sectorTilts: { TLT: 0.022, GLD: 0.018, AMZN: 0.014, XOM: -0.035 },
  },
  {
    start: '2020-05',
    end: '2021-11',
    regime: 'bull',
    spyMonthlyDrift: 0.020,
    spyMonthlyVol: 0.031,
    rateFactorDrift: -0.003,
    inflationDrift: 0.008,
    vixBase: 17.5,
    spread10Y2Y: 1.15,
    note: 'Fiscal stimulus + zero-rate reopening boom; strong mega-cap tech & cyclical breadth',
    sectorTilts: { NVDA: 0.022, MSFT: 0.006, AAPL: 0.006, COST: 0.007, TLT: -0.005 },
  },
  {
    start: '2021-12',
    end: '2022-02',
    regime: 'trans',
    spyMonthlyDrift: -0.012,
    spyMonthlyVol: 0.042,
    rateFactorDrift: -0.020,
    inflationDrift: 0.020,
    vixBase: 24.5,
    spread10Y2Y: 0.58,
    note: 'FOMC retires "transitory" inflation language; rate-hike cycle priced in',
    sectorTilts: { XOM: 0.028, GLD: 0.010, NVDA: -0.018, TLT: -0.014 },
  },
  {
    start: '2022-03',
    end: '2022-10',
    regime: 'stress',
    spyMonthlyDrift: -0.021,
    spyMonthlyVol: 0.058,
    rateFactorDrift: -0.028,
    inflationDrift: 0.026,
    vixBase: 29.8,
    spread10Y2Y: -0.32,
    note: 'Aggressive 75 bps Fed hikes, 10Y-2Y curve inversion, energy & gold resilience',
    sectorTilts: { XOM: 0.026, GLD: 0.012, UNH: 0.009, PG: 0.005, NVDA: -0.022, AMZN: -0.020, TLT: -0.010 },
  },
  {
    start: '2022-11',
    end: '2023-05',
    regime: 'trans',
    spyMonthlyDrift: 0.011,
    spyMonthlyVol: 0.039,
    rateFactorDrift: 0.004,
    inflationDrift: 0.003,
    vixBase: 19.6,
    spread10Y2Y: -0.68,
    note: 'Disinflation starts amidst regional banking stress; AI capex inflection begins',
    sectorTilts: { NVDA: 0.030, MSFT: 0.010, GLD: 0.008, JPM: 0.004 },
  },
  {
    start: '2023-06',
    end: '2024-12',
    regime: 'bull',
    spyMonthlyDrift: 0.016,
    spyMonthlyVol: 0.028,
    rateFactorDrift: 0.003,
    inflationDrift: 0.004,
    vixBase: 14.4,
    spread10Y2Y: -0.15,
    note: 'Soft-landing expansion, AI infrastructure supercycle, FOMC easing pivot in late 2024',
    sectorTilts: { NVDA: 0.020, MSFT: 0.007, AMZN: 0.008, JPM: 0.009, COST: 0.008, GLD: 0.008, CAT: 0.006 },
  },
  {
    start: '2025-01',
    end: '2025-05',
    regime: 'stress',
    spyMonthlyDrift: -0.022,
    spyMonthlyVol: 0.056,
    rateFactorDrift: 0.020,
    inflationDrift: 0.012,
    vixBase: 28.4,
    spread10Y2Y: 0.28,
    note: 'Trade tariff shock & growth-scare drawdown; defensive rotation into Gold, Treasuries, Staples',
    sectorTilts: { GLD: 0.022, TLT: 0.016, PG: 0.008, COST: 0.006, CAT: -0.018, AAPL: -0.014 },
  },
  {
    start: '2025-06',
    end: '2025-11',
    regime: 'trans',
    spyMonthlyDrift: 0.011,
    spyMonthlyVol: 0.036,
    rateFactorDrift: 0.005,
    inflationDrift: 0.005,
    vixBase: 18.9,
    spread10Y2Y: 0.54,
    note: 'Choppy normalization as trade negotiations stabilize and earnings breadth rotates',
    sectorTilts: { MSFT: 0.008, JPM: 0.008, GLD: 0.007, XOM: 0.005 },
  },
  {
    start: '2025-12',
    end: '2026-12',
    regime: 'bull',
    spyMonthlyDrift: 0.014,
    spyMonthlyVol: 0.026,
    rateFactorDrift: 0.006,
    inflationDrift: 0.004,
    vixBase: 14.1,
    spread10Y2Y: 0.72,
    note: 'Steepening yield curve, steady productivity-led expansion, normalized policy rates',
    sectorTilts: { NVDA: 0.012, MSFT: 0.009, AMZN: 0.008, CAT: 0.007, JPM: 0.008, GLD: 0.005 },
  },
];

function getPhaseForDate(dateStr: string): MacroPhase {
  for (const phase of MACRO_PHASES) {
    if (dateStr >= phase.start && dateStr <= phase.end) {
      return phase;
    }
  }
  return MACRO_PHASES[MACRO_PHASES.length - 1];
}

/** REAL monthly data (data/monthly_market.json, copied to src/data/ for bundling):
 * 107 complete months 2018-01..2026-11, Yahoo adjclose + VIX + Treasury 10Y-2Y.
 * Regenerate with python/run_pipeline.py then re-copy the JSON. */
export const DATA_MODE = 'real' as const;
export function loadRealMarketDataset(): MonthlyMarketPoint[] {
  const pts = (realMonthlyMarket as MonthlyMarketPoint[]).slice().sort((a,b)=>a.date.localeCompare(b.date));
  for (const pt of pts) for (const tk of TICKERS)
    if (!Number.isFinite(pt.returns[tk])) throw new Error(`Missing real return ${tk} ${pt.date}`);
  return pts;
}
/** SYNTHETIC DEMO ONLY — seeded simulation, NOT market data. Fallback/demo mode. */
export function generateSyntheticMarketDataset(): MonthlyMarketPoint[] {
  const rng = mulberry32(20260711);
  const points: MonthlyMarketPoint[] = [];
  const spyHistory: number[] = [];

  for (let year = 2018; year <= 2026; year++) {
    for (let month = 1; month <= 12; month++) {
      const date = `${year}-${String(month).padStart(2, '0')}`;
      const phase = getPhaseForDate(date);

      const mktShock = phase.spyMonthlyDrift + phase.spyMonthlyVol * randn(rng);
      const rateShock = phase.rateFactorDrift + 0.020 * randn(rng);
      const inflShock = phase.inflationDrift + 0.018 * randn(rng);

      const returns: Record<string, number> = {};
      for (const asset of UNIVERSE) {
        const tilt = phase.sectorTilts?.[asset.ticker] ?? 0;
        const idio = (asset.idiosyncraticVol / Math.sqrt(12)) * randn(rng);

        let r: number;
        if (asset.ticker === 'SPY') {
          r = mktShock + idio * 0.2;
        } else if (asset.ticker === 'TLT') {
          const flightBonus = phase.regime === 'stress' && phase.inflationDrift < 0 ? 0.018 : 0;
          r = 0.0015 + asset.beta * mktShock + asset.rateSensitivity * rateShock + asset.inflationSensitivity * inflShock * 0.5 + flightBonus + tilt + idio;
        } else if (asset.ticker === 'GLD') {
          const stressHedge = phase.regime === 'stress' ? 0.014 : 0;
          r = 0.003 + asset.beta * mktShock + asset.rateSensitivity * rateShock * 0.35 + asset.inflationSensitivity * inflShock * 0.6 + stressHedge + tilt + idio;
        } else {
          r = 0.001 + asset.beta * mktShock + asset.rateSensitivity * rateShock * 0.25 + asset.inflationSensitivity * inflShock * 0.4 + tilt + idio;
        }
        // Clamp extreme monthly moves to realistic bounds
        returns[asset.ticker] = Math.max(-0.28, Math.min(0.32, r));
      }

      spyHistory.push(returns['SPY']);
      const recent3 = spyHistory.slice(-3);
      const spyMomentum3m = recent3.reduce((acc, v) => acc * (1 + v), 1) - 1;

      const volNoise = 1 + 0.14 * randn(rng);
      const realizedVol21d = Math.max(
        7.5,
        Math.min(72, phase.spyMonthlyVol * Math.sqrt(12) * 100 * volNoise + (returns['SPY'] < -0.04 ? 6.5 : 0))
      );
      const vix = Math.max(10.8, Math.min(68, phase.vixBase + (realizedVol21d - phase.spyMonthlyVol * Math.sqrt(12) * 100) * 0.45 + 1.8 * randn(rng)));
      const yieldSpread10Y2Y = Number((phase.spread10Y2Y + 0.08 * randn(rng)).toFixed(2));

      points.push({
        date,
        year,
        month,
        returns,
        vix: Number(vix.toFixed(1)),
        yieldSpread10Y2Y,
        realizedVol21d: Number(realizedVol21d.toFixed(1)),
        spyMomentum3m: Number((spyMomentum3m * 100).toFixed(2)),
        macroRegimeNote: phase.note,
      });
    }
  }

  return points;
}

/**
 * LEGACY hand-curated illustrative excerpts with hand-assigned scores.
 * Kept only for comparison (scripts/run-ablation.ts); NOT the app default.
 * Selection/scoring was done with hindsight -- do not cite its metrics
 * as evidence. The default corpus is INITIAL_QUALITATIVE_CORPUS below.
 */
export const LEGACY_HAND_CURATED_CORPUS: QualitativeDocument[] = [
  // 2020 COVID Shock & Stimulus
  {
    id: 'fomc-2020-03',
    stream: 'Macro',
    source: 'FOMC Emergency Statement',
    ticker: 'MACRO',
    periodEndDate: '2020-03-15',
    filingDate: '2020-03-15',
    headline: 'Federal Reserve cuts target range to 0–0.25% and launches open-ended Treasury QE',
    excerpt: 'The coronavirus outbreak has harmed communities and disrupted economic activity in many countries. The Committee decided to lower the target range for the federal funds rate to 0 to 1/4 percent and will increase its holdings of Treasury securities by at least $500 billion.',
    sentimentScore: -0.78,
    confidence: 0.94,
    hedgingIndex: 0.22,
    citedPhrases: ['disrupted economic activity', 'lower the target range to 0 to 1/4 percent', 'increase its holdings of Treasury securities'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-amzn-2020-05',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'AMZN',
    periodEndDate: '2020-03-31',
    filingDate: '2020-05-01',
    headline: 'Amazon Q1 MD&A highlights unprecedented e-commerce and AWS demand acceleration',
    excerpt: 'We are seeing a major surge in customer demand across retail essentials and cloud infrastructure. While near-term fulfillment expenses have increased to protect associates, AWS backlog and enterprise migration velocity strengthened materially.',
    sentimentScore: 0.68,
    confidence: 0.85,
    hedgingIndex: 0.28,
    citedPhrases: ['major surge in customer demand', 'AWS backlog strengthened materially', 'near-term fulfillment expenses'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-xom-2020-03',
    stream: 'Analyst',
    source: 'Consensus Revisions & 8-K',
    ticker: 'XOM',
    periodEndDate: '2020-03-20',
    filingDate: '2020-03-24',
    headline: 'Sell-side slashes upstream energy EPS estimates amid crude demand collapse',
    excerpt: 'Following the global travel halt and OPEC+ supply dispute, 14 covering analysts lowered FY2020 cash-flow forecasts by 42% and flagged capital expenditure cuts.',
    sentimentScore: -0.74,
    confidence: 0.88,
    hedgingIndex: 0.19,
    citedPhrases: ['lowered FY2020 cash-flow forecasts by 42%', 'crude demand collapse', 'capital expenditure cuts'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'fomc-2020-09',
    stream: 'Macro',
    source: 'FOMC Statement & Beige Book',
    ticker: 'MACRO',
    periodEndDate: '2020-09-16',
    filingDate: '2020-09-16',
    headline: 'Fed adopts Flexible Average Inflation Targeting; accommodative stance anchored',
    excerpt: 'With inflation running persistently below this longer-run goal, the Committee will aim to achieve inflation moderately above 2 percent for some time so that financial conditions remain strongly supportive of economic recovery.',
    sentimentScore: 0.72,
    confidence: 0.90,
    hedgingIndex: 0.18,
    citedPhrases: ['strongly supportive of economic recovery', 'accommodative stance', 'moderately above 2 percent'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-nvda-2021-02',
    stream: 'Leadership',
    source: 'SEC 10-K MD&A',
    ticker: 'NVDA',
    periodEndDate: '2021-01-31',
    filingDate: '2021-02-26',
    headline: 'NVIDIA FY21 10-K notes rapid hyperscale Data Center adoption of Ampere architecture',
    excerpt: 'Data Center revenue grew 124% year-over-year driven by hyperscale cloud deployments for AI training and inference. Demand visibility across enterprise workloads remains exceptionally robust.',
    sentimentScore: 0.84,
    confidence: 0.91,
    hedgingIndex: 0.14,
    citedPhrases: ['Data Center revenue grew 124%', 'exceptionally robust', 'AI training and inference'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-nvda-2021-03',
    stream: 'Analyst',
    source: 'Consensus Revisions',
    ticker: 'NVDA',
    periodEndDate: '2021-03-01',
    filingDate: '2021-03-04',
    headline: 'Broad street upgrades on semiconductor pricing power and data-center backlog',
    excerpt: 'Consensus FY22 revenue revised up 16% across 22 brokers with tight estimate dispersion and sustained gross-margin expansion above 64%.',
    sentimentScore: 0.76,
    confidence: 0.89,
    hedgingIndex: 0.15,
    citedPhrases: ['revised up 16%', 'tight estimate dispersion', 'gross-margin expansion'],
    scorerMethod: 'Cached FinBERT',
  },
  // 2022 Inflation & Tightening Regime
  {
    id: 'fomc-2022-03',
    stream: 'Macro',
    source: 'FOMC Statement',
    ticker: 'MACRO',
    periodEndDate: '2022-03-16',
    filingDate: '2022-03-16',
    headline: 'FOMC initiates tightening cycle amid persistent supply-demand inflation imbalances',
    excerpt: 'Inflation remains elevated, reflecting supply and demand imbalances related to the pandemic, higher energy prices, and broader price pressures. The Committee anticipates that ongoing increases in the target range will be appropriate.',
    sentimentScore: -0.82,
    confidence: 0.93,
    hedgingIndex: 0.16,
    citedPhrases: ['Inflation remains elevated', 'higher energy prices', 'ongoing increases in the target range'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-xom-2022-04',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'XOM',
    periodEndDate: '2022-03-31',
    filingDate: '2022-05-04',
    headline: 'Exxon Mobil MD&A emphasizes disciplined upstream cash generation and Guyana ramp',
    excerpt: 'Higher realizations in crude and natural gas combined with structural cost reductions drove substantial free cash flow expansion. Permian and Guyana volume growth remains ahead of schedule.',
    sentimentScore: 0.78,
    confidence: 0.87,
    hedgingIndex: 0.19,
    citedPhrases: ['substantial free cash flow expansion', 'structural cost reductions', 'ahead of schedule'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-xom-2022-05',
    stream: 'Analyst',
    source: 'Consensus Revisions',
    ticker: 'XOM',
    periodEndDate: '2022-05-05',
    filingDate: '2022-05-06',
    headline: 'Energy analysts raise free-cash-flow targets and buyback estimates across integrated majors',
    excerpt: 'Refining margins and tight global inventories prompted 18 upward EPS revisions with strong consensus alignment on shareholder capital returns.',
    sentimentScore: 0.71,
    confidence: 0.86,
    hedgingIndex: 0.18,
    citedPhrases: ['18 upward EPS revisions', 'tight global inventories', 'strong consensus alignment'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-amzn-2022-05',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'AMZN',
    periodEndDate: '2022-03-31',
    filingDate: '2022-04-29',
    headline: 'Amazon MD&A flags excess fulfillment capacity and inflationary wage/fuel pressure',
    excerpt: 'As demand normalized from pandemic peaks, we experienced overcapacity across our fulfillment network alongside elevated fuel and transportation costs, compressing retail operating margins.',
    sentimentScore: -0.58,
    confidence: 0.84,
    hedgingIndex: 0.34,
    citedPhrases: ['overcapacity across our fulfillment network', 'elevated fuel and transportation costs', 'compressing retail operating margins'],
    scorerMethod: 'Cached FinBERT',
  },
  // 2023 AI Inflection & Disinflation
  {
    id: 'edgar-nvda-2023-05',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'NVDA',
    periodEndDate: '2023-04-30',
    filingDate: '2023-05-26',
    headline: 'NVIDIA Q1 FY24 MD&A signals step-function surge in generative AI compute orders',
    excerpt: 'We are significantly increasing supply to meet surging demand for our Hopper data center architecture as cloud service providers and enterprises rapidly build generative AI infrastructure.',
    sentimentScore: 0.91,
    confidence: 0.95,
    hedgingIndex: 0.11,
    citedPhrases: ['significantly increasing supply', 'surging demand for Hopper', 'generative AI infrastructure'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-nvda-2023-05',
    stream: 'Analyst',
    source: 'Consensus Revisions & 8-K',
    ticker: 'NVDA',
    periodEndDate: '2023-05-24',
    filingDate: '2023-05-25',
    headline: 'Unanimous sell-side target hikes following $11B Q2 revenue guidance beat',
    excerpt: 'Guidance exceeded consensus by more than 50%, triggering immediate upward estimate revisions across all major institutional desks with minimal directional disagreement.',
    sentimentScore: 0.88,
    confidence: 0.94,
    hedgingIndex: 0.10,
    citedPhrases: ['exceeded consensus by more than 50%', 'upward estimate revisions', 'minimal directional disagreement'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-msft-2023-10',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'MSFT',
    periodEndDate: '2023-09-30',
    filingDate: '2023-10-24',
    headline: 'Microsoft Azure AI services contribute accelerating share of cloud growth',
    excerpt: 'Intelligent Cloud revenue increased 19% with Azure AI workloads driving higher commercial bookings and multi-year enterprise commitments.',
    sentimentScore: 0.72,
    confidence: 0.88,
    hedgingIndex: 0.19,
    citedPhrases: ['Intelligent Cloud revenue increased 19%', 'higher commercial bookings', 'multi-year enterprise commitments'],
    scorerMethod: 'Cached FinBERT',
  },
  // 2024 Expansion & Disagreement Example
  {
    id: 'fomc-2024-09',
    stream: 'Macro',
    source: 'FOMC Statement',
    ticker: 'MACRO',
    periodEndDate: '2024-09-18',
    filingDate: '2024-09-18',
    headline: 'FOMC delivers 50 bps rate cut as inflation progresses sustainably toward 2%',
    excerpt: 'The Committee has gained greater confidence that inflation is moving sustainably toward 2 percent, and judges that the risks to achieving its employment and inflation goals are roughly in balance.',
    sentimentScore: 0.64,
    confidence: 0.89,
    hedgingIndex: 0.21,
    citedPhrases: ['gained greater confidence', 'inflation is moving sustainably toward 2 percent', 'risks are roughly in balance'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-jpm-2024-07',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'JPM',
    periodEndDate: '2024-06-30',
    filingDate: '2024-08-02',
    headline: 'JPMorgan reports resilient net interest income and rebounding investment banking fees',
    excerpt: 'CET1 capital ratio rose to 15.3% while investment banking fees increased 50% year-over-year. Credit costs remain manageable though management remains vigilant regarding geopolitical tail risks.',
    sentimentScore: 0.56,
    confidence: 0.82,
    hedgingIndex: 0.29,
    citedPhrases: ['investment banking fees increased 50%', 'CET1 capital ratio rose to 15.3%', 'vigilant regarding geopolitical tail risks'],
    scorerMethod: 'Cached FinBERT',
  },
  // 2025 Tariff Volatility Shock
  {
    id: 'fomc-2025-03',
    stream: 'Macro',
    source: 'FOMC Statement & Beige Book',
    ticker: 'MACRO',
    periodEndDate: '2025-03-19',
    filingDate: '2025-03-19',
    headline: 'Beige Book cites heightened trade-policy uncertainty and input cost pass-through risks',
    excerpt: 'Uncertainty around the economic outlook has increased. District contacts across manufacturing and retail reported delayed capital spending and elevated tariff-related input cost pressure.',
    sentimentScore: -0.66,
    confidence: 0.87,
    hedgingIndex: 0.44,
    citedPhrases: ['Uncertainty around the economic outlook has increased', 'delayed capital spending', 'tariff-related input cost pressure'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-cat-2025-04',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'CAT',
    periodEndDate: '2025-03-31',
    filingDate: '2025-05-02',
    headline: 'Caterpillar flags dealer inventory destocking and tariff cost headwinds',
    excerpt: 'Dealer machine inventories declined modestly while cross-border component duties introduced margin uncertainty for the second half of the year.',
    sentimentScore: -0.52,
    confidence: 0.81,
    hedgingIndex: 0.46,
    citedPhrases: ['dealer inventory destocking', 'cross-border component duties', 'margin uncertainty'],
    scorerMethod: 'Cached FinBERT',
  },
  // 2026 Current Window (Demonstrates both High-Agreement Conviction & High-Disagreement Omega Shrinkage!)
  {
    id: 'fomc-2026-11',
    stream: 'Macro',
    source: 'FOMC Statement & Beige Book',
    ticker: 'MACRO',
    periodEndDate: '2026-11-05',
    filingDate: '2026-11-05',
    headline: 'Federal Reserve holds steady policy rate with balanced growth and stable inflation expectations',
    excerpt: 'Economic activity has continued to expand at a solid pace supported by business investment and productivity gains. Labor market conditions remain balanced and inflation expectations remain well anchored.',
    sentimentScore: 0.48,
    confidence: 0.88,
    hedgingIndex: 0.22,
    citedPhrases: ['expand at a solid pace', 'productivity gains', 'inflation expectations remain well anchored'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-msft-2026-10',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'MSFT',
    periodEndDate: '2026-09-30',
    filingDate: '2026-10-28',
    headline: 'Microsoft MD&A highlights expanding enterprise AI operating leverage and cloud margins',
    excerpt: 'Commercial remaining performance obligations grew 22% year-over-year as enterprise software monetization scaled faster than infrastructure depreciation, expanding operating margins by 140 bps.',
    sentimentScore: 0.74,
    confidence: 0.90,
    hedgingIndex: 0.16,
    citedPhrases: ['remaining performance obligations grew 22%', 'expanding operating margins by 140 bps', 'enterprise software monetization'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-msft-2026-11',
    stream: 'Analyst',
    source: 'Consensus Revisions',
    ticker: 'MSFT',
    periodEndDate: '2026-11-02',
    filingDate: '2026-11-03',
    headline: 'Analysts raise FY27 cloud margin forecasts with tight consensus agreement',
    excerpt: '19 of 23 covering analysts raised FY27 operating income estimates following Q1 results, citing durable enterprise seat expansion and moderating capex intensity.',
    sentimentScore: 0.69,
    confidence: 0.89,
    hedgingIndex: 0.14,
    citedPhrases: ['19 of 23 covering analysts raised', 'durable enterprise seat expansion', 'moderating capex intensity'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-nvda-2026-11',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'NVDA',
    periodEndDate: '2026-10-26',
    filingDate: '2026-11-24',
    headline: 'NVIDIA management reiterates strong sovereign AI and next-gen rack backlog',
    excerpt: 'Management highlighted robust multi-quarter backlog across next-generation inference systems and sovereign compute buildouts, projecting sustained gross margin stability.',
    sentimentScore: 0.79,
    confidence: 0.86,
    hedgingIndex: 0.18,
    citedPhrases: ['robust multi-quarter backlog', 'sovereign compute buildouts', 'sustained gross margin stability'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-nvda-2026-12',
    stream: 'Analyst',
    source: 'Consensus Dispersion Note',
    ticker: 'NVDA',
    periodEndDate: '2026-12-08',
    filingDate: '2026-12-09',
    headline: 'Elevated sell-side dispersion on custom ASIC competition and hyperscaler capex digestion',
    excerpt: 'Despite upbeat management tone, analyst estimate dispersion widened sharply as several desks downgraded near-term multiple expansion citing custom silicon substitution and power-grid bottlenecks.',
    sentimentScore: -0.34,
    confidence: 0.72,
    hedgingIndex: 0.58,
    citedPhrases: ['analyst estimate dispersion widened sharply', 'custom silicon substitution', 'power-grid bottlenecks'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-jpm-2026-11',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'JPM',
    periodEndDate: '2026-09-30',
    filingDate: '2026-11-04',
    headline: 'JPMorgan cites steeper yield curve tailwinds and M&A advisory pipeline expansion',
    excerpt: 'A normalized positively sloped yield curve and accelerating corporate M&A activity supported record markets and advisory revenue alongside stable consumer delinquency metrics.',
    sentimentScore: 0.62,
    confidence: 0.86,
    hedgingIndex: 0.21,
    citedPhrases: ['positively sloped yield curve', 'accelerating corporate M&A activity', 'stable consumer delinquency metrics'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-jpm-2026-11',
    stream: 'Analyst',
    source: 'Consensus Revisions',
    ticker: 'JPM',
    periodEndDate: '2026-11-12',
    filingDate: '2026-11-14',
    headline: 'Banking analysts lift ROE targets on capital markets momentum',
    excerpt: 'Consensus FY27 EPS revised upward by 6.4% on stronger net interest margins and sustained debt underwriting volumes.',
    sentimentScore: 0.58,
    confidence: 0.85,
    hedgingIndex: 0.19,
    citedPhrases: ['revised upward by 6.4%', 'stronger net interest margins', 'sustained debt underwriting volumes'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'edgar-unh-2026-11',
    stream: 'Leadership',
    source: 'SEC 10-Q MD&A',
    ticker: 'UNH',
    periodEndDate: '2026-09-30',
    filingDate: '2026-11-06',
    headline: 'UnitedHealth notes elevated medical care ratio amid outpatient utilization trends',
    excerpt: 'Higher-than-anticipated outpatient procedure utilization and Medicare Advantage reimbursement adjustments pressured medical care ratios, requiring disciplined repricing for the upcoming cycle.',
    sentimentScore: -0.44,
    confidence: 0.82,
    hedgingIndex: 0.37,
    citedPhrases: ['Higher-than-anticipated outpatient utilization', 'pressured medical care ratios', 'reimbursement adjustments'],
    scorerMethod: 'Cached FinBERT',
  },
  {
    id: 'analyst-unh-2026-11',
    stream: 'Analyst',
    source: 'Consensus Revisions',
    ticker: 'UNH',
    periodEndDate: '2026-11-10',
    filingDate: '2026-11-11',
    headline: 'Healthcare desks trim FY27 margin outlook on medical cost trend uncertainty',
    excerpt: 'Ten analysts lowered target multiples citing slower margin recovery in Medicare Advantage until 2027 bid repricing takes effect.',
    sentimentScore: -0.49,
    confidence: 0.84,
    hedgingIndex: 0.33,
    citedPhrases: ['slower margin recovery', 'lowered target multiples', 'medical cost trend uncertainty'],
    scorerMethod: 'Cached FinBERT',
  },
];

/**
 * Default qualitative corpus: cached, filing-date-timestamped public
 * documents built by python/fetch_qualitative.py -- every FOMC statement
 * and every 10-K/10-Q MD&A for the 10 equity tickers, 2019-01..2026-11,
 * scored locally with free open-source ProsusAI/finbert (with fixed
 * Loughran-McDonald-style lexicon fallback), point-in-time expanding-demeaned.
 * Analyst stream dropped (no free point-in-time source).
 * See data/qualitative_corpus.json meta + README.
 */
export const INITIAL_QUALITATIVE_CORPUS: QualitativeDocument[] =
  qualitativeCorpus as unknown as QualitativeDocument[];

export const SAMPLE_EXTRACTION_PRESETS: Array<{
  label: string;
  stream: QualitativeStream;
  ticker: string;
  source: string;
  periodEndDate: string;
  filingDate: string;
  text: string;
}> = [
  {
    label: 'FOMC Hawkish Inflation Warning',
    stream: 'Macro',
    ticker: 'MACRO',
    source: 'FOMC Statement',
    periodEndDate: '2026-12-18',
    filingDate: '2026-12-18',
    text: 'Recent indicators suggest core services inflation remains stubbornly above the Committee’s 2 percent objective while fiscal deficits widen. Participants noted that additional tightening or maintaining restrictive rates for longer may be warranted, raising downside risks to long-duration assets and rate-sensitive growth equities.',
  },
  {
    label: 'AAPL 10-Q MD&A (Cautious Supply Chain)',
    stream: 'Leadership',
    ticker: 'AAPL',
    source: 'SEC 10-Q MD&A',
    periodEndDate: '2026-09-26',
    filingDate: '2026-11-01',
    text: 'Services revenue achieved an all-time quarterly high with gross margins reaching 74.2%, partially offsetting softer hardware replacement cycles in Greater China. Management expects component tariff contingencies and foreign-exchange headwinds to introduce moderate gross-margin uncertainty in the first half.',
  },
  {
    label: 'CAT Analyst Upgrade (Infrastructure Cycle)',
    stream: 'Analyst',
    ticker: 'CAT',
    source: 'Consensus Revisions',
    periodEndDate: '2026-12-15',
    filingDate: '2026-12-16',
    text: 'Following strong North American power-generation turbine orders for data-center backup grids, 12 covering analysts raised Caterpillar FY27 EBITDA estimates by 9% with tight dispersion and improving order-backlog visibility through 2028.',
  },
  {
    label: 'XOM 10-Q MD&A (Capital Discipline)',
    stream: 'Leadership',
    ticker: 'XOM',
    source: 'SEC 10-Q MD&A',
    periodEndDate: '2026-09-30',
    filingDate: '2026-11-05',
    text: 'Structural cost savings surpassed $13 billion cumulatively while advantaged Permian and Guyana volumes grew 11% year-over-year. Strong operating cash flow comfortably funds both dividend growth and our accelerated share repurchase program even under conservative $65 Brent assumptions.',
  },
];

/** @deprecated synthetic demo; app uses loadRealMarketDataset() */
export const generateMarketDataset = generateSyntheticMarketDataset;
