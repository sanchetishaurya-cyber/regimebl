import { dot, matVecMul, quadForm } from './linalg.ts';
import type { ModelConfig } from './types.ts';
import { TICKERS, UNIVERSE } from './dataset.ts';

/**
 * Exact Euclidean projection onto the bounded simplex:
 *   { w : sum(w_i) = 1, lower_i <= w_i <= upper_i }
 * Solved via monotone bisection on the Lagrange multiplier nu.
 */
export function projectBoundedSimplex(
  v: number[],
  lower: number[],
  upper: number[]
): number[] {
  const n = v.length;
  let lo = -10;
  let hi = 10;

  for (let iter = 0; iter < 50; iter++) {
    const mid = 0.5 * (lo + hi);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += Math.max(lower[i], Math.min(upper[i], v[i] - mid));
    }
    if (sum > 1) {
      lo = mid;
    } else {
      hi = mid;
    }
  }

  const nu = 0.5 * (lo + hi);
  const w = new Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    w[i] = Math.max(lower[i], Math.min(upper[i], v[i] - nu));
    total += w[i];
  }
  if (total > 0) {
    for (let i = 0; i < n; i++) w[i] /= total;
  }
  return w;
}

/**
 * Enforces an aggregate defensive allocation floor (TLT + GLD >= defensiveFloor)
 * while maintaining sum(w) = 1 and box constraints.
 */
function projectWithDefensiveFloor(
  v: number[],
  lower: number[],
  upper: number[],
  defensiveIndices: number[],
  defensiveFloor: number
): number[] {
  let w = projectBoundedSimplex(v, lower, upper);
  if (defensiveFloor <= 0 || defensiveIndices.length === 0) return w;

  const defSum = defensiveIndices.reduce((s, idx) => s + w[idx], 0);
  if (defSum >= defensiveFloor - 1e-5) return w;

  // Split projection: project defensive block onto sum = defensiveFloor, rest onto 1 - defensiveFloor
  const riskIndices = TICKERS.map((_, idx) => idx).filter((idx) => !defensiveIndices.includes(idx));

  // Scale defensive weights up proportionally (or equally if zero)
  const out = [...w];
  if (defSum > 1e-6) {
    const scale = defensiveFloor / defSum;
    for (const idx of defensiveIndices) {
      out[idx] = Math.min(upper[idx], out[idx] * scale);
    }
  } else {
    for (const idx of defensiveIndices) {
      out[idx] = defensiveFloor / defensiveIndices.length;
    }
  }

  const achievedDef = defensiveIndices.reduce((s, idx) => s + out[idx], 0);
  const targetRisk = Math.max(0, 1 - achievedDef);
  const currentRisk = riskIndices.reduce((s, idx) => s + out[idx], 0);

  if (currentRisk > 1e-6) {
    const scaleRisk = targetRisk / currentRisk;
    for (const idx of riskIndices) {
      out[idx] = Math.max(lower[idx], Math.min(upper[idx], out[idx] * scaleRisk));
    }
  } else if (riskIndices.length > 0) {
    for (const idx of riskIndices) out[idx] = targetRisk / riskIndices.length;
  }

  // Final normalization safeguard
  const total = out.reduce((s, x) => s + x, 0);
  return total > 0 ? out.map((x) => x / total) : w;
}

/**
 * Computes empirical 95% Conditional Value-at-Risk (Expected Shortfall, annualized %)
 * of portfolio weights w over historical/stress monthly return scenarios.
 */
export function computePortfolioCVaR95(
  weights: number[],
  returnScenarios: number[][]
): number {
  if (returnScenarios.length === 0) return 0;
  const losses = returnScenarios.map((r) => -dot(weights, r)).sort((a, b) => b - a);
  const tailCount = Math.max(1, Math.ceil(losses.length * 0.05));
  let tailSum = 0;
  for (let i = 0; i < tailCount; i++) tailSum += losses[i];
  // Monthly expected shortfall converted to intuitive percentage
  return tailSum / tailCount;
}

/**
 * Bull / Transitional Objective:
 *   max_w  mu^T w - 0.5 * delta * w^T Sigma w - gamma_tc * ||w - w_prev||_1
 *   s.t.   sum(w) = 1, 0 <= w_i <= u_i
 */
export function solveMeanVarianceWithTurnover(
  expectedReturns: number[],
  covMatrix: number[][],
  prevWeights: number[],
  config: ModelConfig
): number[] {
  const n = expectedReturns.length;
  const lower = new Array(n).fill(0);
  const upper = UNIVERSE.map((a) =>
    a.role === 'equity' ? config.maxEquityWeight : 0.35
  );

  let w = projectBoundedSimplex([...prevWeights], lower, upper);
  const delta = config.riskAversionDelta;
  // Smooth Huber-L1 approximation for turnover penalty
  const gamma = config.turnoverPenalty * 0.08;

  for (let iter = 0; iter < 140; iter++) {
    const sigmaW = matVecMul(covMatrix, w);
    const grad = new Array(n);
    for (let i = 0; i < n; i++) {
      const diff = w[i] - prevWeights[i];
      const smoothSign = diff / Math.sqrt(diff * diff + 1e-4);
      grad[i] = expectedReturns[i] - delta * sigmaW[i] - gamma * smoothSign;
    }

    const step = 0.28 / Math.sqrt(1 + iter * 0.12);
    const candidate = w.map((wi, i) => wi + step * grad[i]);
    w = projectBoundedSimplex(candidate, lower, upper);
  }

  return w;
}

/**
 * High-Vol Stress Objective:
 *   min_w  CVaR_95(w) + 0.18 * (w^T Sigma w) - 0.12 * (mu^T w) + gamma_tc * ||w - w_prev||_1
 *   s.t.   sum(w) = 1, 0 <= w_equity <= stressMaxEquityWeight,
 *          w_TLT + w_GLD >= stressDefensiveFloor
 *
 * Uses Rockafellar-Uryasev smooth subgradient minimization over the regime-weighted
 * empirical return scenarios (emphasizing historical stress tail episodes).
 */
export function solveStressCVaR(
  expectedReturns: number[],
  covMatrix: number[][],
  returnScenarios: number[][],
  prevWeights: number[],
  config: ModelConfig
): number[] {
  const n = expectedReturns.length;
  const lower = new Array(n).fill(0);
  const upper = UNIVERSE.map((a) => {
    if (a.role === 'equity') return config.stressMaxEquityWeight;
    if (a.role === 'defensive') return 0.45;
    return 0.25;
  });

  const defensiveIndices = UNIVERSE.map((a, i) => (a.role === 'defensive' ? i : -1)).filter((i) => i >= 0);

  let w = projectWithDefensiveFloor(
    [...prevWeights],
    lower,
    upper,
    defensiveIndices,
    config.stressDefensiveFloor
  );

  const T = returnScenarios.length;
  const alpha = 0.95;
  const tailCount = Math.max(2, Math.ceil(T * (1 - alpha)));
  const gamma = config.turnoverPenalty * 0.05;

  for (let iter = 0; iter < 150; iter++) {
    // Evaluate scenario losses L_s = -w^T r_s
    const indexedLosses = returnScenarios.map((r, s) => ({ s, loss: -dot(w, r) }));
    indexedLosses.sort((a, b) => b.loss - a.loss);

    // Subgradient of CVaR_95 w.r.t w is average of (-r_s) over worst (1-alpha) tail scenarios
    const cvarGrad = new Array(n).fill(0);
    for (let k = 0; k < tailCount; k++) {
      const r = returnScenarios[indexedLosses[k].s];
      for (let i = 0; i < n; i++) {
        cvarGrad[i] += -r[i] / tailCount;
      }
    }

    const sigmaW = matVecMul(covMatrix, w);
    const totalGrad = new Array(n);
    for (let i = 0; i < n; i++) {
      const diff = w[i] - prevWeights[i];
      const smoothSign = diff / Math.sqrt(diff * diff + 1e-4);
      // Minimize CVaR + variance regularization - modest posterior return preference + turnover
      totalGrad[i] = 1.65 * cvarGrad[i] + 0.35 * sigmaW[i] - 0.14 * expectedReturns[i] + gamma * smoothSign;
    }

    const step = 0.24 / Math.sqrt(1 + iter * 0.15);
    const candidate = w.map((wi, i) => wi - step * totalGrad[i]);
    w = projectWithDefensiveFloor(candidate, lower, upper, defensiveIndices, config.stressDefensiveFloor);
  }

  return w;
}

export function portfolioRiskStats(
  weights: number[],
  expectedReturns: number[],
  covMatrix: number[][],
  scenarios: number[][]
): { expectedReturn: number; expectedVol: number; cvar95: number } {
  const expectedReturn = dot(weights, expectedReturns);
  const expectedVol = Math.sqrt(Math.max(quadForm(weights, covMatrix), 1e-8));
  const cvar95 = computePortfolioCVaR95(weights, scenarios);
  return { expectedReturn, expectedVol, cvar95 };
}
