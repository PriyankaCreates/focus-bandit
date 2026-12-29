import { cholSolve, cholesky, dot, eye, zeros } from './linalg.js';

const sigmoid = (z) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
export { sigmoid };

// Logistic-regression drift detector on standardised window features.
// The shipped weights are a population prior fit on simulated users; on the
// device the weights move toward the user's own feedback, with an L2 pull back
// to the prior so a handful of clicks cannot wreck the model.
export class Detector {
  constructor({ mu, sigma, w, b, prior = null, lr = 0.05, l2 = 0.02 }) {
    this.mu = mu.slice();
    this.sigma = sigma.slice();
    this.w = w.slice();
    this.b = b;
    this.prior = prior ?? { w: w.slice(), b };
    this.lr = lr;
    this.l2 = l2;
    this.nUpdates = 0;
  }
  standardize(x) { return x.map((v, i) => (v - this.mu[i]) / this.sigma[i]); }
  predict(x) { return sigmoid(dot(this.w, this.standardize(x)) + this.b); }
  update(x, y, weight = 1) {
    const z = this.standardize(x);
    const g = (this.predict(x) - y) * weight;
    for (let i = 0; i < this.w.length; i++) {
      this.w[i] -= this.lr * (g * z[i] + this.l2 * (this.w[i] - this.prior.w[i]));
    }
    this.b -= this.lr * (g + this.l2 * (this.b - this.prior.b));
    this.nUpdates++;
  }
  toJSON() {
    return { mu: this.mu, sigma: this.sigma, w: this.w, b: this.b, prior: this.prior, lr: this.lr, l2: this.l2, nUpdates: this.nUpdates };
  }
  static fromJSON(s) { const d = new Detector(s); d.nUpdates = s.nUpdates ?? 0; return d; }
}

// Fits standardisation and an L2-regularised logistic regression by Newton's method.
export function fitLogistic(X, y, { l2 = 1.0, iters = 25 } = {}) {
  const n = X.length, d = X[0].length;
  const mu = zeros(d), sigma = zeros(d);
  for (const x of X) for (let j = 0; j < d; j++) mu[j] += x[j] / n;
  for (const x of X) for (let j = 0; j < d; j++) sigma[j] += (x[j] - mu[j]) ** 2 / n;
  for (let j = 0; j < d; j++) sigma[j] = Math.sqrt(sigma[j]) || 1;
  const Z = X.map((x) => [...x.map((v, j) => (v - mu[j]) / sigma[j]), 1]);
  const D = d + 1;
  let beta = zeros(D);
  for (let it = 0; it < iters; it++) {
    const H = eye(D, l2);
    H[d][d] = 1e-6; // do not penalise the intercept
    const g = beta.map((bj, j) => (j < d ? l2 * bj : 0));
    for (let i = 0; i < n; i++) {
      const z = Z[i];
      const p = sigmoid(dot(beta, z));
      const r = p - y[i];
      const wgt = Math.max(p * (1 - p), 1e-6);
      for (let a = 0; a < D; a++) {
        g[a] += r * z[a];
        const wa = wgt * z[a];
        for (let c = 0; c <= a; c++) H[a][c] += wa * z[c];
      }
    }
    for (let a = 0; a < D; a++) for (let c = a + 1; c < D; c++) H[a][c] = H[c][a];
    const step = cholSolve(cholesky(H), g);
    let maxStep = 0;
    beta = beta.map((bj, j) => { maxStep = Math.max(maxStep, Math.abs(step[j])); return bj - step[j]; });
    if (maxStep < 1e-7) break;
  }
  return { mu, sigma, w: beta.slice(0, d), b: beta[d] };
}
