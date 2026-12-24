export type AssetRole = 'equity' | 'benchmark' | 'defensive';

export interface Asset {
  ticker: string;
  name: string;
  sector: string;
  role: AssetRole;
  mktWeight: number; // Market-cap / prior benchmark weight summing to 1.0
  beta: number;
  rateSensitivity: number; // Positive = benefits from lower yields (e.g. TLT, Tech)
  inflationSensitivity: number; // Positive = benefits from inflation (e.g. XOM, GLD)
  idiosyncraticVol: number; // Annualized idiosyncratic volatility
}

export type RegimeName = 'Low-Vol Bull' | 'Transitional' | 'High-Vol Stress';

export interface MonthlyMarketPoint {
  date: string; // YYYY-MM
  year: number;
  month: number;
  monthEndTradingDay?: string; // Actual last trading day of the month (YYYY-MM-DD)
  returns: Record<string, number>; // Monthly simple returns per ticker
  vix: number; // End-of-month VIX level
  yieldSpread10Y2Y: number; // FRED T10Y2Y in percentage points
  realizedVol21d: number; // Annualized realized SPY vol (%)
  spyMomentum3m: number; // Trailing 3-month SPY return (%)
  macroRegimeNote: string;
}

export type QualitativeStream = 'Macro' | 'Leadership' | 'Analyst';

export interface QualitativeDocument {
  id: string;
  stream: QualitativeStream;
  source: string; // e.g., "FOMC Statement", "SEC 10-Q MD&A", "Consensus Revision"
  ticker: string; // Target ticker or "MACRO"
  periodEndDate: string; // Accounting / reference period end (e.g. 2024-03-31)
  filingDate: string; // Strict point-in-time publication / EDGAR filing date (e.g. 2024-05-03)
  acceptanceDateTime?: string; // SEC EDGAR UTC acceptance timestamp (ISO-8601) for 16:00 ET close cutoff
  headline: string;
  excerpt: string;
  sentimentScore: number; // -1.0 (very bearish/hawkish) to +1.0 (very bullish/dovish)
  confidence: number; // 0.1 to 1.0
  hedgingIndex: number; // 0.0 (decisive) to 1.0 (heavy hedging / uncertainty language)
  citedPhrases: string[];
  scorerMethod: 'Cached FinBERT' | 'Local FinBERT (ProsusAI/finbert)' | 'Gemini Structured JSON' | 'Loughran-McDonald Lexicon';
  sourceUrl?: string; // public source URL (federalreserve.gov / SEC EDGAR)
  accession?: string; // EDGAR accession number, leadership docs only
  rawSentimentScore?: number; // pre-demeaning tone score
  finbertProbs?: {
    pos: number;
    neg: number;
    neu: number;
    chunks: number;
  };
}

export interface QualitativeViewRow {
  id: string;
  label: string;
  tickers: string[];
  weights: number[]; // Picking vector row P_i
  macroScore: number | null;
  leadershipScore: number | null;
  analystScore: number | null;
  compositeScore: number; // -1 to +1
  disagreement: number; // Cross-stream std dev / variance proxy [0, 1]
  expectedExcessReturnQ: number; // Annualized view Q_i
  omegaVariance: number; // Diagonal entry Omega_ii
  shrinkageWeight: number; // Effective pull toward Q vs prior Pi (0 to 1)
  documents: QualitativeDocument[];
}

export interface HMMRegimeState {
  date: string;
  probabilities: [number, number, number]; // [Bull, Transitional, Stress]
  dominantRegime: RegimeName;
  dominantIndex: 0 | 1 | 2;
  transitionMatrix: number[][]; // 3x3 estimated on [0..t]
  means: number[][]; // 3x4 state emission centroids
  logLikelihood: number;
}

export interface BlackLittermanSnapshot {
  date: string;
  regime: RegimeName;
  regimeProbs: [number, number, number];
  priorReturns: number[]; // Annualized Pi_k
  posteriorReturns: number[]; // Annualized mu_BL
  priorCov: number[][]; // Annualized Sigma_k
  posteriorCov: number[][]; // Annualized Sigma_BL
  views: QualitativeViewRow[];
  weightsQuantOnly: number[];
  weightsHybrid: number[];
  weightsStaticMVO: number[];
  objectiveUsed: 'Mean-Variance Utility (MVO + Turnover Penalty)' | 'Min 95% CVaR (Defensive Floor)';
  portfolioExpectedReturn: number;
  portfolioExpectedVol: number;
  portfolioCVaR95: number;
}

export interface StrategyMetrics {
  id: 'spy' | 'equal_weight' | 'static_mvo' | 'hmm_quant' | 'full_hybrid';
  name: string;
  description: string;
  cagr: number;
  annualizedVol: number;
  sharpe: number;
  sortino: number;
  maxDrawdown: number;
  calmar: number;
  annualizedTurnover: number;
  totalCostDrag: number;
  netTotalReturn: number;
  informationRatioVsQuant: number | null;
}

export interface BacktestPoint {
  date: string;
  regime: RegimeName;
  pBull: number;
  pTrans: number;
  pStress: number;
  vix: number;
  yieldSpread: number;
  spyWealth: number;
  equalWeightWealth: number;
  staticMvoWealth: number;
  hmmQuantWealth: number;
  fullHybridWealth: number;
  spyDrawdown: number;
  hmmQuantDrawdown: number;
  fullHybridDrawdown: number;
  hybridDefensiveWeight: number; // TLT + GLD weight
  quantDefensiveWeight: number;
  activeViewCount: number;
  avgDisagreement: number;
}

export interface ModelConfig {
  riskAversionDelta: number; // Default 2.5
  tau: number; // Default 0.05
  disagreementScaleLambda: number; // How aggressively disagreement inflates Omega (default 4.5)
  viewAlphaScale: number; // Annualized single-stock view tilt scale at compositeScore=+/-1 (default 0.030)
  transactionCostBps: number; // Default 12 bps per side (24 bps round-trip)
  turnoverPenalty: number; // Default 0.35
  rebalanceDeadband: number; // One-way L1 turnover no-trade band (default 0.03 = 3%)
  maxEquityWeight: number; // Default 0.20 (20%)
  stressMaxEquityWeight: number; // Default 0.10 (10%)
  stressDefensiveFloor: number; // Minimum TLT + GLD weight in Stress regime (default 0.42)
  stressThresholdProb: number; // P(Stress) threshold to switch to CVaR mode (default 0.42)
  enableMacroStream: boolean;
  enableLeadershipStream: boolean;
  enableAnalystStream: boolean;
}

export interface BacktestOutput {
  series: BacktestPoint[];
  metrics: StrategyMetrics[];
  snapshots: BlackLittermanSnapshot[];
  latestSnapshot: BlackLittermanSnapshot;
  regimeHistory: HMMRegimeState[];
}
