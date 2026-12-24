import {
  invertMatrix,
  matAdd,
  matMul,
  matScale,
  matVecMul,
  transpose,
  zeros,
} from './linalg.ts';
import type { QualitativeViewRow } from './types.ts';

export interface BlackLittermanResult {
  posteriorReturns: number[]; // mu_BL
  posteriorCov: number[][]; // Sigma_BL
}

/**
 * Exact closed-form Black-Litterman Posterior:
 *   M = [ (tau * Sigma_k)^(-1) + P^T Omega^(-1) P ]^(-1)
 *   mu_BL = M [ (tau * Sigma_k)^(-1) Pi_k + P^T Omega^(-1) Q ]
 *   Sigma_BL = Sigma_k + M
 */
export function computeBlackLittermanPosterior(
  priorReturns: number[],
  priorCov: number[][],
  views: QualitativeViewRow[],
  tau: number
): BlackLittermanResult {
  const N = priorReturns.length;

  // If no qualitative views are active, posterior equals the quantitative regime prior
  if (views.length === 0) {
    const posteriorCov = matAdd(priorCov, matScale(priorCov, tau));
    return {
      posteriorReturns: [...priorReturns],
      posteriorCov,
    };
  }

  const K = views.length;
  const P: number[][] = views.map((v) => v.weights);
  const Q: number[] = views.map((v) => v.expectedExcessReturnQ);

  // Diagonal Omega^(-1)
  const omegaInv = zeros(K, K);
  for (let i = 0; i < K; i++) {
    omegaInv[i][i] = 1 / Math.max(views[i].omegaVariance, 1e-6);
  }

  const tauSigma = matScale(priorCov, Math.max(tau, 1e-4));
  const tauSigmaInv = invertMatrix(tauSigma, 1e-7);

  const Pt = transpose(P);
  const PtOmegaInv = matMul(Pt, omegaInv);
  const PtOmegaInvP = matMul(PtOmegaInv, P);

  const precisionPosterior = matAdd(tauSigmaInv, PtOmegaInvP);
  const M = invertMatrix(precisionPosterior, 1e-7);

  const termPrior = matVecMul(tauSigmaInv, priorReturns);
  const termViews = matVecMul(PtOmegaInv, Q);
  const rhs = new Array(N).fill(0).map((_, i) => termPrior[i] + termViews[i]);

  const posteriorReturns = matVecMul(M, rhs);
  const posteriorCov = matAdd(priorCov, M);

  return {
    posteriorReturns,
    posteriorCov,
  };
}
