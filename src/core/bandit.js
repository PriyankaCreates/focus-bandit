import { addOuter, backSolveT, cholSolve, cholesky, eye, zeros } from './linalg.js';

// Linear Thompson sampling: one Bayesian linear regression per intervention.
// Posterior for arm a: theta ~ N(A^-1 b, v^2 A^-1) with
//   A = kappa I + sum x x^T,   b = kappa m0 + sum r x
// where m0 is a population prior mean (zero for a cold start).
export class LinearThompson {
  constructor({ arms, dim, kappa = 1, v = 0.35, priorMeans = null }) {
    this.arms = arms;
    this.dim = dim;
    this.kappa = kappa;
    this.v = v;
    this.priorMeans = priorMeans ?? arms.map(() => zeros(dim));
    this.A = arms.map(() => eye(dim, kappa));
    this.b = this.priorMeans.map((m) => m.map((mi) => kappa * mi));
    this.n = arms.map(() => 0);
  }
  mean(arm) { return cholSolve(cholesky(this.A[arm]), this.b[arm]); }
  expected(arm, x) { const m = this.mean(arm); let s = 0; for (let i = 0; i < x.length; i++) s += m[i] * x[i]; return s; }
  sampleTheta(arm, rng) {
    const L = cholesky(this.A[arm]);
    const m = cholSolve(L, this.b[arm]);
    const z = m.map(() => rng.normal());
    const e = backSolveT(L, z); // e ~ N(0, A^-1)
    return m.map((mi, i) => mi + this.v * e[i]);
  }
  select(x, rng) {
    let best = 0, bestVal = -Infinity;
    const scores = [];
    for (let a = 0; a < this.arms.length; a++) {
      const th = this.sampleTheta(a, rng);
      let s = 0; for (let i = 0; i < x.length; i++) s += th[i] * x[i];
      scores.push(s);
      if (s > bestVal) { bestVal = s; best = a; }
    }
    return { arm: best, scores };
  }
  update(arm, x, r) {
    addOuter(this.A[arm], x);
    for (let i = 0; i < x.length; i++) this.b[arm][i] += r * x[i];
    this.n[arm]++;
  }
  toJSON() { return { arms: this.arms, dim: this.dim, kappa: this.kappa, v: this.v, priorMeans: this.priorMeans, A: this.A, b: this.b, n: this.n }; }
  static fromJSON(s) {
    const m = new LinearThompson(s);
    m.A = s.A.map((M) => M.map((r) => r.slice()));
    m.b = s.b.map((r) => r.slice());
    m.n = s.n.slice();
    return m;
  }
}

// Ridge fit of a population prior mean per arm from pooled logs [{arm, x, r}].
export function fitPriorMeans(logs, nArms, dim, ridge = 1) {
  return Array.from({ length: nArms }, (_, a) => {
    const A = eye(dim, ridge), b = zeros(dim);
    for (const l of logs) if (l.arm === a) { addOuter(A, l.x); for (let i = 0; i < dim; i++) b[i] += l.r * l.x[i]; }
    return cholSolve(cholesky(A), b);
  });
}
