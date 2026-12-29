import assert from 'node:assert/strict';
import test from 'node:test';
import { LinearThompson } from '../src/core/bandit.js';
import { Detector, fitLogistic } from '../src/core/detector.js';
import { ARM_COST, observeOutcome } from '../src/core/policy.js';
import { Rng } from '../src/core/rng.js';
import { auroc, averagePrecision } from '../sim/metrics.js';

test('logistic regression separates a clear signal', () => {
  const rng = new Rng(3);
  const X = [], y = [];
  for (let i = 0; i < 2000; i++) {
    const a = rng.normal(), b = rng.normal();
    X.push([a, b]); y.push(rng.bernoulli(1 / (1 + Math.exp(-(2 * a - 1 * b)))) ? 1 : 0);
  }
  const fit = fitLogistic(X, y, { l2: 0.1 });
  assert.ok(fit.w[0] > 1.5 && fit.w[1] < -0.6, `weights ${fit.w}`);
  const det = new Detector(fit);
  assert.ok(auroc(X.map((x) => det.predict(x)), y) > 0.8);
});

test('online updates move toward the label and stay anchored to the prior', () => {
  const det = new Detector({ mu: [0], sigma: [1], w: [1], b: 0, lr: 0.1, l2: 0.1 });
  const before = det.predict([1]);
  for (let i = 0; i < 5; i++) det.update([1], 0);
  assert.ok(det.predict([1]) < before);
  for (let i = 0; i < 2000; i++) det.update([0], 0.5); // uninformative data: weights relax back toward the prior
  assert.ok(Math.abs(det.w[0] - 1) < 0.05);
});

test('contextual Thompson sampling finds the best arm for each context', () => {
  const rng = new Rng(11);
  const b = new LinearThompson({ arms: ['a', 'b', 'c'], dim: 2, kappa: 1, v: 0.3 });
  // Arm 0 is best when c=0, arm 1 when c=1; arm 2 is never best.
  const truth = (arm, c) => [[0.7, 0.2], [0.3, 0.8], [0.4, 0.4]][arm][c];
  let correctLate = 0;
  for (let t = 0; t < 3000; t++) {
    const c = t % 2, x = [1, c];
    const { arm } = b.select(x, rng);
    if (t >= 2500 && arm === (c === 0 ? 0 : 1)) correctLate++;
    b.update(arm, x, rng.bernoulli(truth(arm, c)) ? 1 : 0);
  }
  assert.ok(correctLate / 500 > 0.85, `picked the best arm ${correctLate / 5}% of the time`);
  const copy = LinearThompson.fromJSON(JSON.parse(JSON.stringify(b.toJSON())));
  assert.ok(Math.abs(copy.expected(1, [1, 1]) - b.expected(1, [1, 1])) < 1e-12);
});

test('a warm prior gives sensible choices before any data', () => {
  const b = new LinearThompson({ arms: ['a', 'b'], dim: 1, kappa: 50, v: 0.1, priorMeans: [[0.2], [0.9]] });
  const rng = new Rng(5);
  let picks = 0;
  for (let i = 0; i < 200; i++) if (b.select([1], rng).arm === 1) picks++;
  assert.ok(picks > 190);
});

test('observed outcome: back on work sites counts, scrolling does not', () => {
  const ctx = { categoryOf: (h) => (h === 'github.com' ? 'work' : 'distract'), hostScore: (h, c) => (c === 'work' ? 0.1 : 0.8) };
  const back = [{ t: 0, host: 'reddit.com' }, { t: 30000, host: 'github.com' }];
  const stuck = [{ t: 0, host: 'reddit.com' }];
  assert.equal(observeOutcome(back, 0, ctx, 'nudge').success, true);
  assert.equal(observeOutcome(back, 0, ctx, 'nudge').reward, 1 - ARM_COST.nudge);
  assert.equal(observeOutcome(stuck, 0, ctx, 'nudge').success, false);
  const brk = [{ t: 0, host: 'reddit.com' }, { t: 20000, host: null }];
  assert.equal(observeOutcome(brk, 0, ctx, 'break').success, true);
  assert.equal(observeOutcome(brk, 0, ctx, 'nudge').success, false);
  assert.ok(observeOutcome(back, 0, ctx, 'nudge', { notHelpful: true }).reward < 0.5);
});

test('ranking metrics', () => {
  assert.equal(auroc([0.1, 0.4, 0.35, 0.8], [0, 0, 1, 1]), 0.75);
  assert.equal(auroc([1, 2, 3], [0, 1, 1]), 1);
  assert.equal(auroc([0.5, 0.5], [0, 1]), 0.5);
  assert.ok(Math.abs(averagePrecision([0.9, 0.8, 0.7], [1, 0, 1]) - (1 + 2 / 3) / 2) < 1e-12);
});
