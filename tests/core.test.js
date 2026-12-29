import assert from 'node:assert/strict';
import test from 'node:test';
import { categorize, cleanDomain, matchesDomain, normalizeHost } from '../src/core/domains.js';
import { extractFeatures, FEATURE_NAMES, segmentsInWindow } from '../src/core/features.js';
import { HostModel } from '../src/core/hostmodel.js';
import { cholesky, cholSolve, matVec } from '../src/core/linalg.js';

test('hostnames: only the site name is kept', () => {
  assert.equal(normalizeHost('https://www.reddit.com/r/foo?x=1#y'), 'reddit.com');
  assert.equal(normalizeHost('chrome://extensions'), null);
  assert.equal(normalizeHost('not a url'), null);
  assert.equal(cleanDomain(' Youtube.com/watch?v=1 '), 'youtube.com');
  assert.equal(cleanDomain('nonsense'), null);
});

test('domain matching covers subdomains but not look-alikes', () => {
  assert.ok(matchesDomain('m.youtube.com', 'youtube.com'));
  assert.ok(!matchesDomain('notyoutube.com', 'youtube.com'));
});

test('a site on the work list wins over the default distracting list', () => {
  const settings = { workSites: ['youtube.com'], distractingSites: ['youtube.com', 'reddit.com'], blockedSites: [] };
  assert.equal(categorize('youtube.com', settings), 'work');
  assert.equal(categorize('reddit.com', settings), 'distract');
  assert.equal(categorize('example.org', settings), 'neutral');
  assert.equal(categorize(null, settings), 'away');
});

const ctx = {
  categoryOf: (h) => categorize(h, { workSites: ['github.com'], distractingSites: ['reddit.com'], blockedSites: [] }),
  hostScore: (h, c) => ({ work: 0.1, distract: 0.8, neutral: 0.35 })[c] ?? 0.2,
  sessionStart: 0,
  sessionLengthMs: 50 * 60000,
};
const S = 1000;

test('features: switches, shares, ping-pong and away time', () => {
  const T0 = 20 * 60000; // window is [T0 - 5 min, T0]
  const w0 = T0 - 5 * 60000;
  const events = [
    { t: 0, host: 'github.com' },
    { t: w0 + 60 * S, host: 'reddit.com' },  // switch 1 (to distracting)
    { t: w0 + 90 * S, host: 'github.com' },  // switch 2
    { t: w0 + 100 * S, host: 'reddit.com' }, // switch 3, ping-pong (reddit -> github -> reddit within 60 s)
    { t: w0 + 240 * S, host: null },         // away for the last 60 s
  ];
  const { x, shares } = extractFeatures(events, T0, ctx);
  const f = Object.fromEntries(FEATURE_NAMES.map((n, i) => [n, x[i]]));
  assert.equal(f.switches_per_min, 3 / 5);
  assert.equal(f.distinct_sites, 2);
  // Active 240 s: github 60 + 10 = 70 s, reddit 30 + 140 = 170 s.
  assert.ok(Math.abs(f.distracting_share_list - 170 / 240) < 1e-9);
  assert.ok(Math.abs(f.switches_to_distracting_share - 2 / 3) < 1e-9);
  assert.equal(f.pingpong_per_min, 1 / 5);
  assert.ok(Math.abs(f.away_share - 60 / 300) < 1e-9);
  assert.ok(Math.abs(shares['reddit.com'] - 170 / 240) < 1e-9);
  assert.ok(Math.abs(f.session_progress - 20 / 50) < 1e-9);
  // Last work focus ended at w0 + 100 s, i.e. 3 min 20 s before the window end.
  assert.ok(Math.abs(f.log_min_since_work - Math.log1p(200 / 60)) < 1e-9);
});

test('segments are clipped to the window', () => {
  const segs = segmentsInWindow([{ t: 0, host: 'a.com' }, { t: 100, host: 'b.com' }], 50, 150);
  assert.deepEqual(segs, [{ host: 'a.com', start: 50, end: 100 }, { host: 'b.com', start: 100, end: 150 }]);
});

test('host model learns an unknown distracting site from feedback', () => {
  const hm = new HostModel();
  assert.equal(hm.score('cricbuzz.com', 'neutral'), 0.35);
  for (let i = 0; i < 10; i++) hm.update({ 'cricbuzz.com': 1 }, 1, 1);
  assert.ok(hm.score('cricbuzz.com', 'neutral') > 0.8);
  for (let i = 0; i < 10; i++) hm.update({ 'youtube.com': 1 }, 0, 1);
  assert.ok(hm.score('youtube.com', 'distract') < 0.3);
});

test('cholesky solve', () => {
  const A = [[4, 2, 0.4], [2, 5, 1], [0.4, 1, 3]];
  const b = [1, 2, 3];
  const x = cholSolve(cholesky(A), b);
  matVec(A, x).forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 1e-9));
});
