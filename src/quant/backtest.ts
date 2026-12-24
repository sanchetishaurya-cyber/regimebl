import { computeBlackLittermanPosterior } from './blackLitterman.ts';
import { TICKERS } from './dataset.ts';
import {
  computeCausalAssetSensitivities,
  computeRegimePrior,
  fitExpandingGaussianHMM,
} from './hmm.ts';
import { dot, weightedShrinkageCovariance } from './linalg.ts';
import {
  portfolioRiskStats,
  solveMeanVarianceWithTurnover,
  solveStressCVaR,
} from './optimizer.ts';
import { buildQualitativeViews } from './qualitative.ts';
import type {
  BacktestOutput,
  BacktestPoint,
  BlackLittermanSnapshot,
  HMMRegimeState,
  ModelConfig,
  MonthlyMarketPoint,
  QualitativeDocument,
  StrategyMetrics,
} from './types.ts';

export const DEFAULT_MODEL_CONFIG: ModelConfig = {
  riskAversionDelta: 2.5,
  tau: 0.05,
  disagreementScaleLambda: 4.5,
  viewAlphaScale: 0.030,
  transactionCostBps: 12,
  turnoverPenalty: 0.35,
  rebalanceDeadband: 0.03,
  maxEquityWeight: 0.20,
  stressMaxEquityWeight: 0.10,
  stressDefensiveFloor: 0.42,
  stressThresholdProb: 0.42,
  enableMacroStream: true,
  enableLeadershipStream: true,
  enableAnalystStream: true,
};

function l1Turnover(prev: number[], next: number[]): number {
  let sum = 0;
  for (let i = 0; i < prev.length; i++) sum += Math.abs(next[i] - prev[i]);
  return 0.5 * sum; // One-way turnover fraction
}

function driftWeights(weights: number[], returns: number[]): number[] {
  const grown = weights.map((w, i) => w * (1 + returns[i]));
  const total = grown.reduce((s, x) => s + x, 0);
  return total > 1e-9 ? grown.map((x) => x / total) : [...weights];
}

/**
 * Applies a portfolio-level L1 one-way turnover no-trade band.
 * Skips small jitter rebalances below `deadband`, unless a stress-regime
 * defensive floor requires trading immediately to meet the floor.
 */
function applyNoTradeBand(
  prevDrifted: number[],
  target: number[],
  deadband: number,
  mustEnforceDefensiveFloor = false,
  defensiveIndices: number[] = [],
  defensiveFloor = 0
): number[] {
  if (deadband <= 0) return target;
  if (mustEnforceDefensiveFloor && defensiveIndices.length > 0) {
    const prevDef = defensiveIndices.reduce((s, idx) => s + prevDrifted[idx], 0);
    if (prevDef < defensiveFloor - 1e-4) return target;
  }
  return l1Turnover(prevDrifted, target) < deadband ? [...prevDrifted] : target;
}

function computeStrategyMetrics(
  id: StrategyMetrics['id'],
  name: string,
  description: string,
  monthlyNetReturns: number[],
  monthlyTurnovers: number[],
  costBps: number,
  quantBenchmarkReturns?: number[]
): StrategyMetrics {
  const T = monthlyNetReturns.length;
  const years = T / 12;

  let wealth = 1;
  let peak = 1;
  let maxDD = 0;
  for (let t = 0; t < T; t++) {
    wealth *= 1 + monthlyNetReturns[t];
    if (wealth > peak) peak = wealth;
    const dd = (wealth - peak) / peak;
    if (dd < maxDD) maxDD = dd;
  }

  const cagr = Math.pow(Math.max(wealth, 1e-6), 1 / Math.max(years, 0.25)) - 1;
  const meanM = monthlyNetReturns.reduce((s, r) => s + r, 0) / T;
  const varM = monthlyNetReturns.reduce((s, r) => s + (r - meanM) ** 2, 0) / Math.max(1, T - 1);
  const annVol = Math.sqrt(varM * 12);

  // Risk-free rate ~2.5% annualized average over 2020–2026
  const rfMonthly = 0.025 / 12;
  const excessMeanAnn = (meanM - rfMonthly) * 12;
  const sharpe = annVol > 1e-6 ? excessMeanAnn / annVol : 0;

  const downsideSq = monthlyNetReturns.reduce((s, r) => {
    const diff = Math.min(0, r - rfMonthly);
    return s + diff * diff;
  }, 0);
  const downsideDevAnn = Math.sqrt((downsideSq / T) * 12);
  const sortino = downsideDevAnn > 1e-6 ? excessMeanAnn / downsideDevAnn : 0;
  const calmar = Math.abs(maxDD) > 1e-6 ? cagr / Math.abs(maxDD) : 0;

  const annualizedTurnover = (monthlyTurnovers.reduce((s, x) => s + x, 0) / T) * 12;
  const totalCostDrag = monthlyTurnovers.reduce((s, x) => s + x * (costBps / 10000) * 2, 0);

  let informationRatioVsQuant: number | null = null;
  if (quantBenchmarkReturns && quantBenchmarkReturns.length === T) {
    const active = monthlyNetReturns.map((r, i) => r - quantBenchmarkReturns[i]);
    const activeMean = active.reduce((s, x) => s + x, 0) / T;
    const activeVar = active.reduce((s, x) => s + (x - activeMean) ** 2, 0) / Math.max(1, T - 1);
    const trackingErr = Math.sqrt(activeVar * 12);
    informationRatioVsQuant = trackingErr > 1e-5 ? (activeMean * 12) / trackingErr : 0;
  }

  return {
    id,
    name,
    description,
    cagr,
    annualizedVol: annVol,
    sharpe,
    sortino,
    maxDrawdown: maxDD,
    calmar,
    annualizedTurnover,
    totalCostDrag,
    netTotalReturn: wealth - 1,
    informationRatioVsQuant,
  };
}

/**
 * Runs the strict Walk-Forward Expanding-Window 4-Way Ablation Backtest (2020-01 to 2026-11, real data).
 *
 * Causality guarantee:
 *   At rebalance step t (end of month t-1 -> holding month t):
 *   - HMM, rolling inverse-vol prior weights, and rolling betas/inflation proxies use strictly [0 .. t-1]
 *   - Qualitative corpus filters strictly on filingDate <= monthEndTradingDay[t-1] and < 16:00 ET
 *   - Portfolio weights w_{t-1} earn realized returns of month t minus transaction costs on drifted turnover.
 */
export function runWalkForwardAblation(
  marketData: MonthlyMarketPoint[],
  documents: QualitativeDocument[],
  config: ModelConfig
): BacktestOutput {
  const N = TICKERS.length;
  const equalWeights = new Array(N).fill(1 / N);
  const spyIdx = TICKERS.indexOf('SPY');
  const tltIdx = TICKERS.indexOf('TLT');
  const gldIdx = TICKERS.indexOf('GLD');
  const defensiveIndices = [tltIdx, gldIdx].filter((i) => i >= 0);

  // Start backtest at 2020-01 (index 24), using 2018-01..2019-12 as initial expanding burn-in
  const startIdx = marketData.findIndex((p) => p.date === '2020-01');
  if (startIdx <= 0) {
    throw new Error('Market dataset must include burn-in observations prior to 2020-01.');
  }
  const costRate = (config.transactionCostBps / 10000) * 2; // 2 * one-way bps on one-way turnover (= round-trip cost on traded notional)

  // All rebalanced strategies start from identical neutral 1/N holdings at 2020-01 (no ex-post weights)
  let wEq = [...equalWeights];
  let wStatic = [...equalWeights];
  let wQuant = [...equalWeights];
  let wHybrid = [...equalWeights];

  let wealthSpy = 1;
  let wealthEq = 1;
  let wealthStatic = 1;
  let wealthQuant = 1;
  let wealthHybrid = 1;

  let peakSpy = 1;
  let peakQuant = 1;
  let peakHybrid = 1;

  const retSpy: number[] = [];
  const retEq: number[] = [];
  const retStatic: number[] = [];
  const retQuant: number[] = [];
  const retHybrid: number[] = [];

  const turnSpy: number[] = [];
  const turnEq: number[] = [];
  const turnStatic: number[] = [];
  const turnQuant: number[] = [];
  const turnHybrid: number[] = [];

  const series: BacktestPoint[] = [];
  const snapshots: BlackLittermanSnapshot[] = [];
  const regimeHistory: HMMRegimeState[] = [];

  for (let t = startIdx; t < marketData.length; t++) {
    const infoEndIdx = t - 1; // Strictly causal information set available BEFORE month t
    const infoPoint = marketData[infoEndIdx];
    const infoDate = infoPoint.date;
    const realizedPoint = marketData[t];
    const realizedVec = TICKERS.map((tk) => realizedPoint.returns[tk]);

    // 1. Expanding Walk-Forward 3-State Gaussian HMM
    const hmm = fitExpandingGaussianHMM(marketData, infoEndIdx, 10);
    regimeHistory.push(hmm.state);

    // 2. Regime-Conditional Covariance Sigma_k & Causal Equilibrium Prior Pi_k
    const { priorReturns, priorCov } = computeRegimePrior(
      marketData,
      infoEndIdx,
      hmm.filteredHistory,
      config.riskAversionDelta
    );
    const causalSens = computeCausalAssetSensitivities(marketData, infoEndIdx, 36);

    // Unconditional rolling sample moments for Static MVO baseline
    const histReturns = marketData
      .slice(0, infoEndIdx + 1)
      .map((pt) => TICKERS.map((tk) => pt.returns[tk]));
    const uniformWeights = new Array(histReturns.length).fill(1);
    const staticEst = weightedShrinkageCovariance(histReturns, uniformWeights, 12, 0.25);

    // 3. Qualitative NLP View Engine (Point-in-Time Filing-Date + 16:00 ET Cutoff + Causal Betas)
    const views = buildQualitativeViews(
      documents,
      infoDate,
      priorReturns,
      priorCov,
      config,
      infoPoint.monthEndTradingDay,
      causalSens
    );

    // 4. Black-Litterman Posterior (mu_BL, Sigma_BL)
    const bl = computeBlackLittermanPosterior(priorReturns, priorCov, views, config.tau);

    // 5. Regime-Conditional Portfolio Optimization
    const isStress =
      hmm.state.probabilities[2] >= config.stressThresholdProb ||
      hmm.state.dominantIndex === 2;

    // Strategy 2: Static MVO (always unconditional mean-variance)
    const rawStatic = solveMeanVarianceWithTurnover(
      staticEst.mean,
      staticEst.cov,
      wStatic,
      config
    );
    const nextStatic = applyNoTradeBand(wStatic, rawStatic, config.rebalanceDeadband);

    // Strategy 3: HMM Quant-Only (Regime Sigma_k, Pi_k + Stress CVaR switching, zero qualitative views)
    const rawQuant = isStress
      ? solveStressCVaR(priorReturns, priorCov, histReturns, wQuant, config)
      : solveMeanVarianceWithTurnover(priorReturns, priorCov, wQuant, config);
    const nextQuant = applyNoTradeBand(
      wQuant,
      rawQuant,
      config.rebalanceDeadband,
      isStress,
      defensiveIndices,
      config.stressDefensiveFloor
    );

    // Strategy 4: Full Hybrid (HMM + Qual BL + Disagreement->Omega + Stress CVaR switching)
    const rawHybrid = isStress
      ? solveStressCVaR(bl.posteriorReturns, bl.posteriorCov, histReturns, wHybrid, config)
      : solveMeanVarianceWithTurnover(bl.posteriorReturns, bl.posteriorCov, wHybrid, config);
    const nextHybrid = applyNoTradeBand(
      wHybrid,
      rawHybrid,
      config.rebalanceDeadband,
      isStress,
      defensiveIndices,
      config.stressDefensiveFloor
    );

    // Turnover & Net Monthly Returns (measured against drifted pre-rebalance holdings)
    const tEq = l1Turnover(wEq, equalWeights);
    const tStatic = l1Turnover(wStatic, nextStatic);
    const tQuant = l1Turnover(wQuant, nextQuant);
    const tHybrid = l1Turnover(wHybrid, nextHybrid);

    const rSpy = realizedVec[spyIdx];
    const rEq = dot(equalWeights, realizedVec) - tEq * costRate;
    const rStatic = dot(nextStatic, realizedVec) - tStatic * costRate;
    const rQuant = dot(nextQuant, realizedVec) - tQuant * costRate;
    const rHybrid = dot(nextHybrid, realizedVec) - tHybrid * costRate;

    retSpy.push(rSpy);
    retEq.push(rEq);
    retStatic.push(rStatic);
    retQuant.push(rQuant);
    retHybrid.push(rHybrid);

    turnSpy.push(0);
    turnEq.push(tEq);
    turnStatic.push(tStatic);
    turnQuant.push(tQuant);
    turnHybrid.push(tHybrid);

    wealthSpy *= 1 + rSpy;
    wealthEq *= 1 + rEq;
    wealthStatic *= 1 + rStatic;
    wealthQuant *= 1 + rQuant;
    wealthHybrid *= 1 + rHybrid;

    if (wealthSpy > peakSpy) peakSpy = wealthSpy;
    if (wealthQuant > peakQuant) peakQuant = wealthQuant;
    if (wealthHybrid > peakHybrid) peakHybrid = wealthHybrid;

    const avgDisagreement =
      views.length > 0 ? views.reduce((s, v) => s + v.disagreement, 0) / views.length : 0;

    series.push({
      date: realizedPoint.date,
      regime: hmm.state.dominantRegime,
      pBull: Number((hmm.state.probabilities[0] * 100).toFixed(1)),
      pTrans: Number((hmm.state.probabilities[1] * 100).toFixed(1)),
      pStress: Number((hmm.state.probabilities[2] * 100).toFixed(1)),
      vix: realizedPoint.vix,
      yieldSpread: realizedPoint.yieldSpread10Y2Y,
      spyWealth: Number((wealthSpy * 100).toFixed(2)),
      equalWeightWealth: Number((wealthEq * 100).toFixed(2)),
      staticMvoWealth: Number((wealthStatic * 100).toFixed(2)),
      hmmQuantWealth: Number((wealthQuant * 100).toFixed(2)),
      fullHybridWealth: Number((wealthHybrid * 100).toFixed(2)),
      spyDrawdown: Number((((wealthSpy - peakSpy) / peakSpy) * 100).toFixed(2)),
      hmmQuantDrawdown: Number((((wealthQuant - peakQuant) / peakQuant) * 100).toFixed(2)),
      fullHybridDrawdown: Number((((wealthHybrid - peakHybrid) / peakHybrid) * 100).toFixed(2)),
      hybridDefensiveWeight: Number(((nextHybrid[tltIdx] + nextHybrid[gldIdx]) * 100).toFixed(1)),
      quantDefensiveWeight: Number(((nextQuant[tltIdx] + nextQuant[gldIdx]) * 100).toFixed(1)),
      activeViewCount: views.length,
      avgDisagreement: Number(avgDisagreement.toFixed(2)),
    });

    const stats = portfolioRiskStats(
      nextHybrid,
      bl.posteriorReturns,
      bl.posteriorCov,
      histReturns
    );

    snapshots.push({
      date: realizedPoint.date,
      regime: hmm.state.dominantRegime,
      regimeProbs: hmm.state.probabilities,
      priorReturns,
      posteriorReturns: bl.posteriorReturns,
      priorCov,
      posteriorCov: bl.posteriorCov,
      views,
      weightsQuantOnly: nextQuant,
      weightsHybrid: nextHybrid,
      weightsStaticMVO: nextStatic,
      objectiveUsed: isStress
        ? 'Min 95% CVaR (Defensive Floor)'
        : 'Mean-Variance Utility (MVO + Turnover Penalty)',
      portfolioExpectedReturn: stats.expectedReturn,
      portfolioExpectedVol: stats.expectedVol,
      portfolioCVaR95: stats.cvar95,
    });

    // Drift held weights by month t realized returns to obtain pre-rebalance holdings for month t+1
    wEq = driftWeights(equalWeights, realizedVec);
    wStatic = driftWeights(nextStatic, realizedVec);
    wQuant = driftWeights(nextQuant, realizedVec);
    wHybrid = driftWeights(nextHybrid, realizedVec);
  }

  // Compute live current snapshot using ALL data through latest complete month
  const lastIdx = marketData.length - 1;
  const liveHmm = fitExpandingGaussianHMM(marketData, lastIdx, 12);
  const livePrior = computeRegimePrior(
    marketData,
    lastIdx,
    liveHmm.filteredHistory,
    config.riskAversionDelta
  );
  const liveCausalSens = computeCausalAssetSensitivities(marketData, lastIdx, 36);
  const allHistReturns = marketData.map((pt) => TICKERS.map((tk) => pt.returns[tk]));
  const liveViews = buildQualitativeViews(
    documents,
    marketData[lastIdx].date,
    livePrior.priorReturns,
    livePrior.priorCov,
    config,
    marketData[lastIdx].monthEndTradingDay,
    liveCausalSens
  );
  const liveBl = computeBlackLittermanPosterior(
    livePrior.priorReturns,
    livePrior.priorCov,
    liveViews,
    config.tau
  );
  const liveIsStress =
    liveHmm.state.probabilities[2] >= config.stressThresholdProb ||
    liveHmm.state.dominantIndex === 2;
  const liveQuantW = applyNoTradeBand(
    wQuant,
    liveIsStress
      ? solveStressCVaR(livePrior.priorReturns, livePrior.priorCov, allHistReturns, wQuant, config)
      : solveMeanVarianceWithTurnover(livePrior.priorReturns, livePrior.priorCov, wQuant, config),
    config.rebalanceDeadband,
    liveIsStress,
    defensiveIndices,
    config.stressDefensiveFloor
  );
  const liveHybridW = applyNoTradeBand(
    wHybrid,
    liveIsStress
      ? solveStressCVaR(liveBl.posteriorReturns, liveBl.posteriorCov, allHistReturns, wHybrid, config)
      : solveMeanVarianceWithTurnover(liveBl.posteriorReturns, liveBl.posteriorCov, wHybrid, config),
    config.rebalanceDeadband,
    liveIsStress,
    defensiveIndices,
    config.stressDefensiveFloor
  );
  const liveStaticEst = weightedShrinkageCovariance(
    allHistReturns,
    new Array(allHistReturns.length).fill(1),
    12,
    0.25
  );
  const liveStaticW = applyNoTradeBand(
    wStatic,
    solveMeanVarianceWithTurnover(liveStaticEst.mean, liveStaticEst.cov, wStatic, config),
    config.rebalanceDeadband
  );
  const liveStats = portfolioRiskStats(
    liveHybridW,
    liveBl.posteriorReturns,
    liveBl.posteriorCov,
    allHistReturns
  );

  const latestSnapshot: BlackLittermanSnapshot = {
    date: marketData[lastIdx].date,
    regime: liveHmm.state.dominantRegime,
    regimeProbs: liveHmm.state.probabilities,
    priorReturns: livePrior.priorReturns,
    posteriorReturns: liveBl.posteriorReturns,
    priorCov: livePrior.priorCov,
    posteriorCov: liveBl.posteriorCov,
    views: liveViews,
    weightsQuantOnly: liveQuantW,
    weightsHybrid: liveHybridW,
    weightsStaticMVO: liveStaticW,
    objectiveUsed: liveIsStress
      ? 'Min 95% CVaR (Defensive Floor)'
      : 'Mean-Variance Utility (MVO + Turnover Penalty)',
    portfolioExpectedReturn: liveStats.expectedReturn,
    portfolioExpectedVol: liveStats.expectedVol,
    portfolioCVaR95: liveStats.cvar95,
  };

  const metrics: StrategyMetrics[] = [
    computeStrategyMetrics(
      'spy',
      '1. Baseline (SPY)',
      'Passive S&P 500 market benchmark',
      retSpy,
      turnSpy,
      config.transactionCostBps
    ),
    computeStrategyMetrics(
      'equal_weight',
      '1b. Baseline (1/N)',
      'Monthly rebalanced equal-weight hybrid universe',
      retEq,
      turnEq,
      config.transactionCostBps
    ),
    computeStrategyMetrics(
      'static_mvo',
      '2. Static MVO',
      'Unconditional rolling mean-variance without regime switching',
      retStatic,
      turnStatic,
      config.transactionCostBps
    ),
    computeStrategyMetrics(
      'hmm_quant',
      '3. HMM Quant-Only',
      'Expanding-window HMM regime covariance + Stress CVaR switching (no NLP views)',
      retQuant,
      turnQuant,
      config.transactionCostBps
    ),
    computeStrategyMetrics(
      'full_hybrid',
      '4. Full Hybrid (HMM + Qual BL)',
      `HMM regime prior fused with point-in-time FOMC + SEC MD&A views (${documents[0]?.scorerMethod ?? 'qualitative'}) + Omega shrinkage`,
      retHybrid,
      turnHybrid,
      config.transactionCostBps,
      retQuant
    ),
  ];

  return {
    series,
    metrics,
    snapshots,
    latestSnapshot,
    regimeHistory: [...regimeHistory, liveHmm.state],
  };
}
