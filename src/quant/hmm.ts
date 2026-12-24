import { matVecMul, weightedShrinkageCovariance } from './linalg.ts';
import type { HMMRegimeState, MonthlyMarketPoint, RegimeName } from './types.ts';
import { TICKERS, UNIVERSE } from './dataset.ts';

const REGIME_LABELS: [RegimeName, RegimeName, RegimeName] = [
  'Low-Vol Bull',
  'Transitional',
  'High-Vol Stress',
];

function extractFeatures(points: MonthlyMarketPoint[]): number[][] {
  return points.map((p) => [
    p.realizedVol21d,
    p.vix,
    -p.spyMomentum3m, // Flip sign so higher = more stress, matching vol & VIX direction
    -p.yieldSpread10Y2Y, // Inverted yield curve increases stress score
  ]);
}

function standardize(X: number[][]): { Z: number[][]; mean: number[]; std: number[] } {
  const T = X.length;
  const D = X[0].length;
  const mean = new Array(D).fill(0);
  const std = new Array(D).fill(0);

  for (let t = 0; t < T; t++) {
    for (let d = 0; d < D; d++) mean[d] += X[t][d] / T;
  }
  for (let t = 0; t < T; t++) {
    for (let d = 0; d < D; d++) {
      const diff = X[t][d] - mean[d];
      std[d] += (diff * diff) / T;
    }
  }
  for (let d = 0; d < D; d++) std[d] = Math.max(Math.sqrt(std[d]), 1e-4);

  const Z = X.map((row) => row.map((v, d) => (v - mean[d]) / std[d]));
  return { Z, mean, std };
}

function logGaussianDiag(x: number[], mean: number[], variance: number[]): number {
  let lp = 0;
  const D = x.length;
  for (let d = 0; d < D; d++) {
    const v = Math.max(variance[d], 0.08);
    const diff = x[d] - mean[d];
    lp += -0.5 * (Math.log(2 * Math.PI * v) + (diff * diff) / v);
  }
  return lp;
}

function logSumExp(arr: number[]): number {
  let maxVal = -Infinity;
  for (let i = 0; i < arr.length; i++) if (arr[i] > maxVal) maxVal = arr[i];
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += Math.exp(arr[i] - maxVal);
  return maxVal + Math.log(Math.max(sum, 1e-300));
}

export interface ExpandingHMMResult {
  state: HMMRegimeState;
  filteredHistory: [number, number, number][]; // Causal P(S_s = k | x_{1:s}) for s=0..t
}

/**
 * Fits a 3-state diagonal Gaussian Hidden Markov Model via Baum-Welch EM strictly
 * on the causal expanding window [0..endIdx] and returns causal forward-filtered
 * probabilities P(S_t = k | x_{1:t}) with zero look-ahead bias.
 */
export function fitExpandingGaussianHMM(
  allPoints: MonthlyMarketPoint[],
  endIdx: number,
  emIterations = 12
): ExpandingHMMResult {
  const windowPoints = allPoints.slice(0, endIdx + 1);
  const T = windowPoints.length;
  const K = 3;
  const rawX = extractFeatures(windowPoints);
  const { Z, mean: fMean, std: fStd } = standardize(rawX);
  const D = Z[0].length;

  // Deterministic quantile initialization ordered by composite vol+VIX score
  const scores = Z.map((z, idx) => ({ idx, score: 0.45 * z[0] + 0.40 * z[1] + 0.15 * z[2] }));
  scores.sort((a, b) => a.score - b.score);

  let means: number[][] = [0, 1, 2].map((k) => {
    const start = Math.floor((k * T) / K);
    const end = Math.max(start + 1, Math.floor(((k + 1) * T) / K));
    const m = new Array(D).fill(0);
    for (let i = start; i < end; i++) {
      const row = Z[scores[i].idx];
      for (let d = 0; d < D; d++) m[d] += row[d] / (end - start);
    }
    return m;
  });

  // Ensure crisp initial separation even on short early windows
  means[0][0] = Math.min(means[0][0], -0.65);
  means[0][1] = Math.min(means[0][1], -0.65);
  means[2][0] = Math.max(means[2][0], 1.05);
  means[2][1] = Math.max(means[2][1], 1.10);

  let vars: number[][] = Array.from({ length: K }, () => new Array(D).fill(0.65));

  // Sticky regime transition prior (markets persist in regimes month-to-month)
  let A: number[][] = [
    [0.84, 0.13, 0.03],
    [0.18, 0.68, 0.14],
    [0.06, 0.22, 0.72],
  ];
  let pi: number[] = [0.50, 0.32, 0.18];

  let logLikelihood = 0;

  // Baum-Welch EM iterations on window [0..T-1]
  for (let iter = 0; iter < emIterations; iter++) {
    const logB: number[][] = Array.from({ length: T }, (_, t) =>
      Array.from({ length: K }, (_, k) => logGaussianDiag(Z[t], means[k], vars[k]))
    );

    // Forward pass (scaled in log-space)
    const logAlpha: number[][] = Array.from({ length: T }, () => new Array(K).fill(0));
    for (let k = 0; k < K; k++) {
      logAlpha[0][k] = Math.log(Math.max(pi[k], 1e-6)) + logB[0][k];
    }
    for (let t = 1; t < T; t++) {
      for (let j = 0; j < K; j++) {
        const terms = [0, 1, 2].map((i) => logAlpha[t - 1][i] + Math.log(Math.max(A[i][j], 1e-6)));
        logAlpha[t][j] = logSumExp(terms) + logB[t][j];
      }
    }

    logLikelihood = logSumExp(logAlpha[T - 1]);

    // Backward pass (only within [0..T-1] to estimate parameters theta_t)
    const logBeta: number[][] = Array.from({ length: T }, () => new Array(K).fill(0));
    for (let t = T - 2; t >= 0; t--) {
      for (let i = 0; i < K; i++) {
        const terms = [0, 1, 2].map(
          (j) => Math.log(Math.max(A[i][j], 1e-6)) + logB[t + 1][j] + logBeta[t + 1][j]
        );
        logBeta[t][i] = logSumExp(terms);
      }
    }

    // Responsibilities gamma[t][k]
    const gamma: number[][] = Array.from({ length: T }, (_, t) => {
      const logPost = [0, 1, 2].map((k) => logAlpha[t][k] + logBeta[t][k]);
      const denom = logSumExp(logPost);
      return logPost.map((v) => Math.exp(v - denom));
    });

    // Expected transitions xiSum[i][j]
    const xiSum = [
      [0.4, 0.08, 0.02], // Mild Dirichlet smoothing prevents degenerate absorbing states
      [0.10, 0.35, 0.08],
      [0.03, 0.12, 0.35],
    ];
    for (let t = 0; t < T - 1; t++) {
      const flat: number[] = [];
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          flat.push(
            logAlpha[t][i] + Math.log(Math.max(A[i][j], 1e-6)) + logB[t + 1][j] + logBeta[t + 1][j]
          );
        }
      }
      const norm = logSumExp(flat);
      let idx = 0;
      for (let i = 0; i < K; i++) {
        for (let j = 0; j < K; j++) {
          xiSum[i][j] += Math.exp(flat[idx++] - norm);
        }
      }
    }

    // M-step
    pi = [0, 1, 2].map((k) => (gamma[0][k] + 0.1) / 1.3);
    for (let i = 0; i < K; i++) {
      const rowSum = xiSum[i][0] + xiSum[i][1] + xiSum[i][2];
      for (let j = 0; j < K; j++) A[i][j] = xiSum[i][j] / rowSum;
    }

    for (let k = 0; k < K; k++) {
      let nk = 0.25; // Regularized pseudo-count
      const newMean = new Array(D).fill(0);
      for (let t = 0; t < T; t++) {
        const g = gamma[t][k];
        nk += g;
        for (let d = 0; d < D; d++) newMean[d] += g * Z[t][d];
      }
      for (let d = 0; d < D; d++) {
        means[k][d] = newMean[d] / nk;
      }

      const newVar = new Array(D).fill(0.18);
      for (let t = 0; t < T; t++) {
        const g = gamma[t][k];
        for (let d = 0; d < D; d++) {
          const diff = Z[t][d] - means[k][d];
          newVar[d] += g * diff * diff;
        }
      }
      for (let d = 0; d < D; d++) {
        vars[k][d] = Math.max(0.16, newVar[d] / nk);
      }
    }
  }

  // Deterministic state relabeling by stress score (realized vol + VIX centroid)
  const order = [0, 1, 2]
    .map((k) => ({ k, stressScore: 0.55 * means[k][0] + 0.45 * means[k][1] }))
    .sort((a, b) => a.stressScore - b.stressScore)
    .map((o) => o.k);

  const sortedMeans = order.map((k) => means[k]);
  const sortedVars = order.map((k) => vars[k]);
  const sortedPi = order.map((k) => pi[k]);
  const sortedA = order.map((i) => order.map((j) => A[i][j]));

  // Strictly causal forward-filtering pass for P(S_s = k | x_{1:s})
  const filteredHistory: [number, number, number][] = [];
  let prevFiltered = sortedPi;
  for (let t = 0; t < T; t++) {
    const logLik = [0, 1, 2].map((k) => logGaussianDiag(Z[t], sortedMeans[k], sortedVars[k]));
    let logPred: number[];
    if (t === 0) {
      logPred = [0, 1, 2].map((k) => Math.log(Math.max(sortedPi[k], 1e-6)) + logLik[k]);
    } else {
      logPred = [0, 1, 2].map((j) => {
        let pTrans = 0;
        for (let i = 0; i < K; i++) pTrans += prevFiltered[i] * sortedA[i][j];
        return Math.log(Math.max(pTrans, 1e-8)) + logLik[j];
      });
    }
    const norm = logSumExp(logPred);
    const probs = logPred.map((v) => Math.exp(v - norm)) as [number, number, number];
    filteredHistory.push(probs);
    prevFiltered = probs;
  }

  const latestProbs = filteredHistory[T - 1];
  let dominantIndex: 0 | 1 | 2 = 0;
  if (latestProbs[1] > latestProbs[dominantIndex]) dominantIndex = 1;
  if (latestProbs[2] > latestProbs[dominantIndex]) dominantIndex = 2;

  // Un-standardize means for interpretable econometric display [RealizedVol%, VIX, Momentum%, Spread%]
  const interpretableMeans = sortedMeans.map((m) => [
    Number((m[0] * fStd[0] + fMean[0]).toFixed(1)),
    Number((m[1] * fStd[1] + fMean[1]).toFixed(1)),
    Number((-(m[2] * fStd[2] + fMean[2])).toFixed(2)),
    Number((-(m[3] * fStd[3] + fMean[3])).toFixed(2)),
  ]);

  return {
    state: {
      date: windowPoints[T - 1].date,
      probabilities: latestProbs,
      dominantRegime: REGIME_LABELS[dominantIndex],
      dominantIndex,
      transitionMatrix: sortedA,
      means: interpretableMeans,
      logLikelihood: Number(logLikelihood.toFixed(2)),
    },
    filteredHistory,
  };
}

export interface CausalAssetSensitivities {
  betas: number[]; // Rolling SPY beta per asset in TICKERS order
  inflationSensitivities: number[]; // Rolling (GLD - TLT) beta proxy per asset
}

/**
 * Computes strictly causal equilibrium prior weights via trailing rolling
 * inverse-volatility over [max(0, endIdx - windowMonths + 1) .. endIdx].
 * Burn-in handling: falls back to 1/N when fewer than 6 observations exist
 * (at backtest start 2020-01, endIdx=23 provides 24 full burn-in months).
 * Eliminates ex-post 2026 market-cap weight leakage (e.g. NVDA=9% in 2020).
 */
export function computeCausalPriorWeights(
  allPoints: MonthlyMarketPoint[],
  endIdx: number,
  windowMonths = 36
): number[] {
  const N = TICKERS.length;
  const start = Math.max(0, endIdx - windowMonths + 1);
  const windowPoints = allPoints.slice(start, endIdx + 1);
  const T = windowPoints.length;
  if (T < 6) {
    return new Array(N).fill(1 / N);
  }

  const invVols = new Array(N).fill(0);
  let sumInvVol = 0;
  for (let i = 0; i < N; i++) {
    const tk = TICKERS[i];
    let mean = 0;
    for (let t = 0; t < T; t++) mean += windowPoints[t].returns[tk] / T;
    let varSum = 0;
    for (let t = 0; t < T; t++) {
      const d = windowPoints[t].returns[tk] - mean;
      varSum += d * d;
    }
    const vol = Math.max(Math.sqrt(varSum / Math.max(1, T - 1)), 0.015);
    invVols[i] = 1 / vol;
    sumInvVol += invVols[i];
  }

  return sumInvVol > 1e-9 ? invVols.map((v) => v / sumInvVol) : new Array(N).fill(1 / N);
}

/**
 * Computes strictly causal rolling SPY beta and (GLD - TLT) inflation-sensitivity
 * proxy over [max(0, endIdx - windowMonths + 1) .. endIdx].
 * Burn-in handling: shrinks linearly toward neutral priors (beta=1 for equities,
 * 0 for defensives; inflation sensitivity=0) when T < 12 months.
 */
export function computeCausalAssetSensitivities(
  allPoints: MonthlyMarketPoint[],
  endIdx: number,
  windowMonths = 36
): CausalAssetSensitivities {
  const N = TICKERS.length;
  const start = Math.max(0, endIdx - windowMonths + 1);
  const windowPoints = allPoints.slice(start, endIdx + 1);
  const T = windowPoints.length;

  const spyRets = windowPoints.map((p) => p.returns['SPY'] ?? 0);
  const infRets = windowPoints.map((p) => (p.returns['GLD'] ?? 0) - (p.returns['TLT'] ?? 0));

  const meanSpy = spyRets.reduce((s, x) => s + x, 0) / Math.max(1, T);
  const meanInf = infRets.reduce((s, x) => s + x, 0) / Math.max(1, T);
  const varSpy = spyRets.reduce((s, x) => s + (x - meanSpy) ** 2, 0) / Math.max(1, T - 1);
  const varInf = infRets.reduce((s, x) => s + (x - meanInf) ** 2, 0) / Math.max(1, T - 1);

  const shrinkW = Math.min(1, T / 12);
  const betas: number[] = [];
  const inflationSensitivities: number[] = [];

  for (let i = 0; i < N; i++) {
    const tk = TICKERS[i];
    const asset = UNIVERSE[i];
    const priorBeta = asset.role === 'defensive' ? 0 : 1;

    if (T < 3) {
      betas.push(priorBeta);
      inflationSensitivities.push(0);
      continue;
    }

    const r = windowPoints.map((p) => p.returns[tk] ?? 0);
    const meanR = r.reduce((s, x) => s + x, 0) / T;
    let covSpy = 0;
    let covInf = 0;
    for (let t = 0; t < T; t++) {
      const dr = r[t] - meanR;
      covSpy += dr * (spyRets[t] - meanSpy);
      covInf += dr * (infRets[t] - meanInf);
    }
    covSpy /= Math.max(1, T - 1);
    covInf /= Math.max(1, T - 1);

    const rawBeta = varSpy > 1e-6 ? Math.max(-1.5, Math.min(2.5, covSpy / varSpy)) : priorBeta;
    const rawInf = varInf > 1e-6 ? Math.max(-1.0, Math.min(1.0, covInf / varInf)) : 0;

    betas.push(shrinkW * rawBeta + (1 - shrinkW) * priorBeta);
    inflationSensitivities.push(shrinkW * rawInf);
  }

  return { betas, inflationSensitivities };
}

/**
 * Computes the regime-conditional covariance matrix Sigma_k and equilibrium
 * prior returns Pi_k = delta * Sigma_k * w_prior using strictly historical
 * observations [0..endIdx] and causal rolling inverse-volatility prior weights.
 */
export function computeRegimePrior(
  allPoints: MonthlyMarketPoint[],
  endIdx: number,
  filteredHistory: [number, number, number][],
  riskAversionDelta: number
): { priorReturns: number[]; priorCov: number[][]; sampleWeights: number[]; priorWeights: number[] } {
  const windowPoints = allPoints.slice(0, endIdx + 1);
  const T = windowPoints.length;
  const currentProbs = filteredHistory[T - 1];

  // Weight historical months by regime affinity + mild recency decay (half-life ~36 months)
  const sampleWeights: number[] = [];
  for (let t = 0; t < T; t++) {
    const pHist = filteredHistory[t];
    const regimeAffinity =
      currentProbs[0] * pHist[0] +
      currentProbs[1] * pHist[1] +
      currentProbs[2] * pHist[2];
    const recency = Math.exp(-0.015 * (T - 1 - t));
    // Floor at 0.08 so Sigma_k retains cross-regime diversification stability
    sampleWeights.push((0.08 + 0.92 * regimeAffinity) * recency);
  }

  const returnMatrix = windowPoints.map((pt) => TICKERS.map((tk) => pt.returns[tk]));
  const { cov } = weightedShrinkageCovariance(returnMatrix, sampleWeights, 12, 0.20);

  // Strictly causal rolling inverse-volatility prior weights (zero ex-post mktWeight leakage)
  const priorWeights = computeCausalPriorWeights(allPoints, endIdx, 36);
  const priorReturns = matVecMul(cov, priorWeights).map((v) => v * riskAversionDelta);

  return { priorReturns, priorCov: cov, sampleWeights, priorWeights };
}
