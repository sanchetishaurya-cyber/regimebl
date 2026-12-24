/**
 * Lightweight, verified linear algebra helpers for Black-Litterman & Covariance math.
 * Avoids external WASM dependencies while guaranteeing numerical stability via ridge conditioning.
 */

export function zeros(rows: number, cols: number): number[][] {
  return Array.from({ length: rows }, () => new Array(cols).fill(0));
}

export function identity(n: number, scale = 1): number[][] {
  const out = zeros(n, n);
  for (let i = 0; i < n; i++) out[i][i] = scale;
  return out;
}

export function transpose(A: number[][]): number[][] {
  if (A.length === 0) return [];
  const rows = A.length;
  const cols = A[0].length;
  const out = zeros(cols, rows);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      out[j][i] = A[i][j];
    }
  }
  return out;
}

export function matMul(A: number[][], B: number[][]): number[][] {
  const m = A.length;
  const k = A[0].length;
  const n = B[0].length;
  const out = zeros(m, n);
  for (let i = 0; i < m; i++) {
    for (let p = 0; p < k; p++) {
      const aip = A[i][p];
      if (aip === 0) continue;
      for (let j = 0; j < n; j++) {
        out[i][j] += aip * B[p][j];
      }
    }
  }
  return out;
}

export function matVecMul(A: number[][], v: number[]): number[] {
  const m = A.length;
  const n = v.length;
  const out = new Array(m).fill(0);
  for (let i = 0; i < m; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      sum += A[i][j] * v[j];
    }
    out[i] = sum;
  }
  return out;
}

export function matAdd(A: number[][], B: number[][]): number[][] {
  return A.map((row, i) => row.map((val, j) => val + B[i][j]));
}

export function matScale(A: number[][], scalar: number): number[][] {
  return A.map((row) => row.map((val) => val * scalar));
}

export function dot(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}

export function quadForm(v: number[], M: number[][]): number {
  return dot(v, matVecMul(M, v));
}

/**
 * Gauss-Jordan matrix inversion with partial pivoting and automatic diagonal jitter
 * fallback if the matrix is nearly singular.
 */
export function invertMatrix(matrix: number[][], ridge = 1e-8): number[][] {
  const n = matrix.length;
  const aug: number[][] = matrix.map((row, i) => {
    const r = [...row];
    r[i] += ridge;
    const id = new Array(n).fill(0);
    id[i] = 1;
    return [...r, ...id];
  });

  for (let col = 0; col < n; col++) {
    // Partial pivot selection
    let pivotRow = col;
    let maxVal = Math.abs(aug[col][col]);
    for (let r = col + 1; r < n; r++) {
      const val = Math.abs(aug[r][col]);
      if (val > maxVal) {
        maxVal = val;
        pivotRow = r;
      }
    }

    if (maxVal < 1e-12) {
      aug[pivotRow][col] += 1e-6;
    }

    if (pivotRow !== col) {
      const tmp = aug[col];
      aug[col] = aug[pivotRow];
      aug[pivotRow] = tmp;
    }

    const pivot = aug[col][col];
    for (let j = 0; j < 2 * n; j++) {
      aug[col][j] /= pivot;
    }

    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let j = 0; j < 2 * n; j++) {
        aug[r][j] -= factor * aug[col][j];
      }
    }
  }

  return aug.map((row) => row.slice(n));
}

/**
 * Weighted Ledoit-Wolf-style shrinkage covariance estimator (annualized from monthly returns).
 * Shrinks sample covariance toward constant-variance diagonal target so Sigma_k is well-conditioned.
 */
export function weightedShrinkageCovariance(
  returnMatrix: number[][], // T x N
  weights: number[], // length T, nonnegative
  annualizationFactor = 12,
  shrinkageAlpha = 0.22
): { mean: number[]; cov: number[][] } {
  const T = returnMatrix.length;
  const N = returnMatrix[0].length;

  let wSum = 0;
  for (let t = 0; t < T; t++) wSum += weights[t];
  const normW = wSum > 1e-9 ? weights.map((w) => w / wSum) : weights.map(() => 1 / T);

  const mean = new Array(N).fill(0);
  for (let t = 0; t < T; t++) {
    const wt = normW[t];
    for (let i = 0; i < N; i++) {
      mean[i] += wt * returnMatrix[t][i];
    }
  }

  const cov = zeros(N, N);
  for (let t = 0; t < T; t++) {
    const wt = normW[t];
    for (let i = 0; i < N; i++) {
      const di = returnMatrix[t][i] - mean[i];
      for (let j = i; j < N; j++) {
        const dj = returnMatrix[t][j] - mean[j];
        cov[i][j] += wt * di * dj;
      }
    }
  }

  // Symmetrize & annualize
  let trace = 0;
  for (let i = 0; i < N; i++) {
    for (let j = i; j < N; j++) {
      const val = cov[i][j] * annualizationFactor;
      cov[i][j] = val;
      cov[j][i] = val;
    }
    trace += cov[i][i];
  }

  const avgVar = Math.max(trace / N, 0.0025);
  const shrunk = zeros(N, N);
  for (let i = 0; i < N; i++) {
    for (let j = 0; j < N; j++) {
      const target = i === j ? Math.max(cov[i][i], avgVar * 0.4) : 0;
      shrunk[i][j] = (1 - shrinkageAlpha) * cov[i][j] + shrinkageAlpha * target;
    }
  }

  const annMean = mean.map((m) => m * annualizationFactor);
  return { mean: annMean, cov: shrunk };
}
