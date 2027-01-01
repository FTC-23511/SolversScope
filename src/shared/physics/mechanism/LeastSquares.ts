// Copyright (c) 2021-2026 Littleton Robotics & FTC Team 23511 Seattle Solvers
//
// Use of this source code is governed by an AGPL-3.0-or-later
// license that can be found in the LICENSE file
// at the root directory of this project.

/**
 * Linear least squares by Householder QR, with standard errors and a condition number.
 *
 * Portions Copyright (c) 2026, Horizon (FTC 36596), BSD-3-Clause; see licenses/Horizon (FTC 36596).txt.
 * Same algorithm and checks: every column is scaled to unit length
 * before the solve so the condition number compares columns fairly, and residuals come from the
 * original (unscaled) data.
 */

export const RANK_TOLERANCE = 1e-10;

export interface LeastSquaresSolution {
  coefficients: number[];
  residuals: number[];
  rmsResidual: number;
  /** NaN when b is constant. */
  rSquared: number;
  standardErrors: number[];
  covariance: number[][];
  /** Ratio of R's largest to smallest diagonal (scaled columns). Large = parameters barely told apart. */
  conditionNumber: number;
}

/** Solves min |A x - b|. `columns` names each column of A for the error messages. */
export function solveLeastSquares(a: number[][], b: number[], columns: string[]): LeastSquaresSolution {
  const rows = a.length;
  if (rows === 0 || b.length !== rows) {
    throw new Error(`A has ${rows} rows and b has ${b.length}; they must match and not be zero`);
  }
  const cols = a[0].length;
  if (columns.length !== cols) throw new Error(`A has ${cols} columns but ${columns.length} names were given`);
  if (rows < cols) throw new Error(`need at least ${cols} rows to fit ${cols} parameters, got ${rows}`);

  // r becomes R (upper triangle), qtb becomes Q^T b
  const r: number[][] = [];
  const qtb: number[] = [];
  for (let i = 0; i < rows; i++) {
    if (a[i].length !== cols) throw new Error(`row ${i} of A has ${a[i].length} entries, not ${cols}`);
    for (let j = 0; j < cols; j++) requireFinite(a[i][j], `A[${i}][${j}]`);
    requireFinite(b[i], `b[${i}]`);
    r.push(a[i].slice());
    qtb.push(b[i]);
  }

  const originalLength: number[] = [];
  let largestColumn = 0;
  for (let j = 0; j < cols; j++) {
    originalLength.push(columnLength(r, j, 0));
    largestColumn = Math.max(largestColumn, originalLength[j]);
  }
  if (largestColumn === 0) throw new Error("every column of A is zero, so there is nothing to fit");
  for (let j = 0; j < cols; j++) {
    if (originalLength[j] === 0) {
      throw new Error(
        `column '${columns[j]}' is zero throughout, so there is nothing to fit its coefficient from. ` +
          "Typically the log never exercised whatever that column measures."
      );
    }
    for (let i = 0; i < rows; i++) r[i][j] /= originalLength[j];
  }

  // One Householder reflection per column
  for (let j = 0; j < cols; j++) {
    const length = columnLength(r, j, j);
    if (length <= RANK_TOLERANCE) {
      throw new Error(
        `column '${columns[j]}' is (numerically) a combination of the columns before it, so the data cannot ` +
          "tell it apart from them. Typically the log never exercised it, e.g. the mechanism never moved, " +
          "or the power never changed."
      );
    }
    const alpha = r[j][j] >= 0 ? -length : length;
    const v = new Array<number>(rows).fill(0);
    for (let i = j; i < rows; i++) v[i] = r[i][j];
    v[j] -= alpha;
    let vv = 0;
    for (let i = j; i < rows; i++) vv += v[i] * v[i];
    for (let k = j; k < cols; k++) {
      let dot = 0;
      for (let i = j; i < rows; i++) dot += v[i] * r[i][k];
      const scale = (2 * dot) / vv;
      for (let i = j; i < rows; i++) r[i][k] -= scale * v[i];
    }
    let dotB = 0;
    for (let i = j; i < rows; i++) dotB += v[i] * qtb[i];
    const scaleB = (2 * dotB) / vv;
    for (let i = j; i < rows; i++) qtb[i] -= scaleB * v[i];
  }

  // Back-substitution for the scaled coefficients, then back to the caller's units
  const scaledX = new Array<number>(cols).fill(0);
  for (let j = cols - 1; j >= 0; j--) {
    let sum = qtb[j];
    for (let k = j + 1; k < cols; k++) sum -= r[j][k] * scaledX[k];
    scaledX[j] = sum / r[j][j];
  }
  const x = scaledX.map((value, j) => value / originalLength[j]);

  let largestDiagonal = 0;
  let smallestDiagonal = Infinity;
  for (let j = 0; j < cols; j++) {
    largestDiagonal = Math.max(largestDiagonal, Math.abs(r[j][j]));
    smallestDiagonal = Math.min(smallestDiagonal, Math.abs(r[j][j]));
  }
  const conditionNumber = largestDiagonal / smallestDiagonal;

  // Residuals from the original data
  const residuals: number[] = [];
  let sumSquares = 0;
  let mean = 0;
  for (let i = 0; i < rows; i++) {
    let predicted = 0;
    for (let j = 0; j < cols; j++) predicted += a[i][j] * x[j];
    residuals.push(b[i] - predicted);
    sumSquares += residuals[i] * residuals[i];
    mean += b[i];
  }
  mean /= rows;
  let spread = 0;
  for (let i = 0; i < rows; i++) spread += (b[i] - mean) * (b[i] - mean);
  const rSquared = spread === 0 ? NaN : 1 - sumSquares / spread;

  // Covariance s^2 (R^T R)^-1 = s^2 R^-1 R^-T (scaled), then undo the column scaling
  const noiseVariance = rows > cols ? sumSquares / (rows - cols) : NaN;
  const rInverse: number[][] = Array.from({ length: cols }, () => new Array<number>(cols).fill(0));
  for (let column = 0; column < cols; column++) {
    for (let j = column; j >= 0; j--) {
      let sum = j === column ? 1 : 0;
      for (let k = j + 1; k <= column; k++) sum -= r[j][k] * rInverse[k][column];
      rInverse[j][column] = sum / r[j][j];
    }
  }
  const covariance: number[][] = Array.from({ length: cols }, () => new Array<number>(cols).fill(0));
  const standardErrors: number[] = [];
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < cols; j++) {
      let sum = 0;
      for (let k = 0; k < cols; k++) sum += rInverse[i][k] * rInverse[j][k];
      covariance[i][j] = (noiseVariance * sum) / (originalLength[i] * originalLength[j]);
    }
    standardErrors.push(Math.sqrt(covariance[i][i]));
  }

  return {
    coefficients: x,
    residuals,
    rmsResidual: Math.sqrt(sumSquares / rows),
    rSquared,
    standardErrors,
    covariance,
    conditionNumber
  };
}

/** Column length with a scaled sum, so large numbers can't overflow before the square root. */
function columnLength(m: number[][], j: number, fromRow: number): number {
  let largest = 0;
  for (let i = fromRow; i < m.length; i++) largest = Math.max(largest, Math.abs(m[i][j]));
  if (largest === 0) return 0;
  let sum = 0;
  for (let i = fromRow; i < m.length; i++) {
    const scaled = m[i][j] / largest;
    sum += scaled * scaled;
  }
  return largest * Math.sqrt(sum);
}

function requireFinite(value: number, where: string) {
  if (!Number.isFinite(value)) throw new Error(`${where} is ${value}; least squares needs finite numbers`);
}
