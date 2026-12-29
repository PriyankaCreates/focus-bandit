import assert from 'node:assert/strict';
import test from 'node:test';
import { dailySeries, emptyStats, focusScore, productivityScore, recordDecision, recordMinute, topDistractors, weekdayHourGrid, weeklySeries, armSummary } from '../src/core/aggregate.js';
import { barChart, heatmap, hbarChart, lineChart } from '../src/core/charts.js';

const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime();

test('daily and weekly roll-ups', () => {
  const s = emptyStats();
  for (let i = 0; i < 60; i++) recordMinute(s, at(2026, 12, 21, 10, i), { onTask: i < 45, offHostSeconds: i >= 45 ? { 'reddit.com': 60 } : {} });
  for (let i = 0; i < 30; i++) recordMinute(s, at(2026, 12, 23, 15, i), { onTask: true });
  const d = s.days['2026-12-21'];
  assert.equal(focusScore(d), 75);
  assert.equal(productivityScore(d, 90), 50);
  assert.equal(productivityScore(d, 30), 100);
  const series = dailySeries(s, at(2026, 12, 23, 20), 3, 90);
  assert.deepEqual(series.map((x) => x.focus), [75, null, 100]);
  const weeks = weeklySeries(s, at(2026, 12, 23, 20), 2, 90);
  assert.equal(weeks[1].onTaskMin, 75);
  assert.equal(weeks[1].sessionMin, 90);
  assert.equal(weeks[0].sessionMin, 0);
  const grid = weekdayHourGrid(s, at(2026, 12, 23, 20), 7);
  assert.equal(grid[0][10], 0.75); // Monday 10:00
  assert.equal(grid[2][15], 1);    // Wednesday 15:00
  assert.equal(grid[1][10], null);
  assert.deepEqual(topDistractors(s, at(2026, 12, 23, 20), 7), [{ host: 'reddit.com', minutes: 15 }]);
});

test('reminder outcomes are counted per type', () => {
  const s = emptyStats();
  recordDecision(s, at(2026, 12, 21, 10), 'nudge', true);
  recordDecision(s, at(2026, 12, 21, 11), 'nudge', false, true);
  recordDecision(s, at(2026, 12, 21, 12), 'nudge', false);
  const a = armSummary(s, at(2026, 12, 22, 10), 7).find((x) => x.arm === 'nudge');
  assert.deepEqual([a.shown, a.refocused, a.notHelpful], [3, 1, 1]);
  assert.equal(a.notHelpfulRate, 1 / 3);
  // Days saved before the "Not helpful" count existed still read correctly.
  s.days['2026-12-20'] = { sessionMin: 1, onTaskMin: 1, hours: {}, offHosts: {}, arms: { nudge: [2, 2] } };
  const b = armSummary(s, at(2026, 12, 22, 10), 7).find((x) => x.arm === 'nudge');
  assert.deepEqual([b.shown, b.refocused, b.notHelpful], [5, 3, 1]);
});

test('charts render valid-looking SVG and escape labels', () => {
  const svgs = [
    lineChart({ xLabels: ['a', 'b', 'c'], series: [{ name: '<x>', values: [1, null, 3] }] }),
    barChart({ data: [{ label: 'w1', value: 2 }, { label: 'w2', value: 0 }] }),
    hbarChart({ data: [{ label: 'reddit.com', value: 5 }] }),
    heatmap({ grid: Array.from({ length: 7 }, () => Array(24).fill(0.5)) }),
  ];
  for (const s of svgs) {
    assert.ok(s.startsWith('<svg') && s.endsWith('</svg>'));
    assert.ok(!s.includes('NaN'));
  }
  assert.ok(svgs[0].includes('&lt;x&gt;'));
});
