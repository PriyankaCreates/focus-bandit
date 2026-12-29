// Tiny dense linear algebra for the small (d < 16) models used here.
export const zeros = (n) => new Array(n).fill(0);
export const eye = (n, s = 1) => Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? s : 0)));
export const dot = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i] * b[i]; return s; };
export const matVec = (M, v) => M.map((row) => dot(row, v));
export const clone = (M) => M.map((r) => r.slice());

export function addOuter(M, x, w = 1) {
  for (let i = 0; i < x.length; i++) for (let j = 0; j < x.length; j++) M[i][j] += w * x[i] * x[j];
}

// Lower-triangular L with M = L L^T. Throws if M is not positive definite.
export function cholesky(M) {
  const n = M.length;
  const L = Array.from({ length: n }, () => zeros(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = M[i][j];
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      if (i === j) {
        if (s <= 0) throw new Error('matrix is not positive definite');
        L[i][j] = Math.sqrt(s);
      } else {
        L[i][j] = s / L[j][j];
      }
    }
  }
  return L;
}

export function forwardSolve(L, b) {
  const n = L.length, y = zeros(n);
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i][k] * y[k]; y[i] = s / L[i][i]; }
  return y;
}

// Solves L^T x = y.
export function backSolveT(L, y) {
  const n = L.length, x = zeros(n);
  for (let i = n - 1; i >= 0; i--) { let s = y[i]; for (let k = i + 1; k < n; k++) s -= L[k][i] * x[k]; x[i] = s / L[i][i]; }
  return x;
}

export function cholSolve(L, b) { return backSolveT(L, forwardSolve(L, b)); }
