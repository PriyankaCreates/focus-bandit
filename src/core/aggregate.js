// Daily roll-ups for the dashboard. Everything here is counts and minutes per
// day; nothing identifies a page beyond its hostname.
import { ARMS } from './policy.js';

export function dayKey(t) {
  const d = new Date(t);
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

export function emptyStats() { return { days: {} }; }

function day(stats, t) {
  const k = dayKey(t);
  if (!stats.days[k]) {
    stats.days[k] = { sessionMin: 0, onTaskMin: 0, hours: {}, offHosts: {}, arms: Object.fromEntries(ARMS.map((a) => [a, [0, 0, 0]])) };
  }
  return stats.days[k];
}

// onTask is the share of the minute judged on task: 1 - the detector's drift
// probability. Summing probabilities rather than thresholding keeps the daily
// totals unbiased when the detector is unsure.
export function recordMinute(stats, t, { onTask, offHostSeconds = {} }) {
  const d = day(stats, t);
  const h = new Date(t).getHours();
  const v = typeof onTask === 'number' ? Math.min(1, Math.max(0, onTask)) : onTask ? 1 : 0;
  d.sessionMin += 1;
  d.onTaskMin += v;
  const hr = d.hours[h] ?? [0, 0];
  hr[0] += 1; hr[1] += v;
  d.hours[h] = hr;
  for (const [host, s] of Object.entries(offHostSeconds)) d.offHosts[host] = (d.offHosts[host] ?? 0) + s;
}

// Per reminder type: [shown, followed by two minutes back on task, marked "Not helpful"].
export function recordDecision(stats, t, arm, success, notHelpful = false) {
  const d = day(stats, t);
  const a = d.arms[arm] ?? [0, 0, 0];
  if (a.length < 3) a.push(0);
  a[0] += 1; if (success) a[1] += 1; if (notHelpful) a[2] += 1;
  d.arms[arm] = a;
}

export function pruneStats(stats, now, keepDays = 180) {
  const cutoff = dayKey(now - keepDays * 86400000);
  for (const k of Object.keys(stats.days)) if (k < cutoff) delete stats.days[k];
}

export const focusScore = (d) => (d && d.sessionMin > 0 ? (100 * d.onTaskMin) / d.sessionMin : null);
export const productivityScore = (d, goalMin) => (d && d.sessionMin > 0 ? Math.min(100, (100 * d.onTaskMin) / goalMin) : null);

function lastDays(endT, n) {
  const out = [];
  const end = new Date(endT); end.setHours(12, 0, 0, 0);
  for (let i = n - 1; i >= 0; i--) { const d = new Date(end); d.setDate(end.getDate() - i); out.push(d.getTime()); }
  return out;
}

export function dailySeries(stats, endT, n, goalMin = 180) {
  return lastDays(endT, n).map((t) => {
    const d = stats.days[dayKey(t)];
    return { date: dayKey(t), t, focus: focusScore(d), productivity: productivityScore(d, goalMin),
      sessionMin: d?.sessionMin ?? 0, onTaskMin: d?.onTaskMin ?? 0 };
  });
}

export function rollingMean(values, k = 7) {
  return values.map((_, i) => {
    const w = values.slice(Math.max(0, i - k + 1), i + 1).filter((v) => v !== null);
    return w.length ? w.reduce((a, b) => a + b, 0) / w.length : null;
  });
}

// Weeks start on Monday.
export function weeklySeries(stats, endT, nWeeks, goalMin = 180) {
  const end = new Date(endT); end.setHours(12, 0, 0, 0);
  const monday = new Date(end); monday.setDate(end.getDate() - ((end.getDay() + 6) % 7));
  const out = [];
  for (let w = nWeeks - 1; w >= 0; w--) {
    const start = new Date(monday); start.setDate(monday.getDate() - 7 * w);
    let sessionMin = 0, onTaskMin = 0, prodSum = 0, activeDays = 0;
    for (let i = 0; i < 7; i++) {
      const t = new Date(start); t.setDate(start.getDate() + i);
      const d = stats.days[dayKey(t.getTime())];
      if (!d || d.sessionMin === 0) continue;
      sessionMin += d.sessionMin; onTaskMin += d.onTaskMin; prodSum += productivityScore(d, goalMin); activeDays++;
    }
    out.push({ weekOf: dayKey(start.getTime()), sessionMin, onTaskMin,
      focus: sessionMin ? (100 * onTaskMin) / sessionMin : null,
      productivity: activeDays ? prodSum / activeDays : null });
  }
  return out;
}

// 7 x 24 grid (Mon..Sun x hour) of on-task share, null where there was no session time.
export function weekdayHourGrid(stats, endT, nDays = 28) {
  const acc = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => [0, 0]));
  for (const t of lastDays(endT, nDays)) {
    const d = stats.days[dayKey(t)];
    if (!d) continue;
    const wd = (new Date(t).getDay() + 6) % 7;
    for (const [h, [s, o]] of Object.entries(d.hours)) { acc[wd][h][0] += s; acc[wd][h][1] += o; }
  }
  return acc.map((row) => row.map(([s, o]) => (s >= 5 ? o / s : null)));
}

export function topDistractors(stats, endT, nDays = 28, k = 6) {
  const tot = {};
  for (const t of lastDays(endT, nDays)) {
    const d = stats.days[dayKey(t)];
    if (!d) continue;
    for (const [h, s] of Object.entries(d.offHosts)) tot[h] = (tot[h] ?? 0) + s;
  }
  return Object.entries(tot).sort((a, b) => b[1] - a[1]).slice(0, k).map(([host, s]) => ({ host, minutes: s / 60 }));
}

export function armSummary(stats, endT, nDays = 28) {
  const acc = Object.fromEntries(ARMS.map((a) => [a, [0, 0, 0]]));
  for (const t of lastDays(endT, nDays)) {
    const d = stats.days[dayKey(t)];
    if (!d) continue;
    for (const a of ARMS) { const v = d.arms[a] ?? [0, 0, 0]; acc[a][0] += v[0]; acc[a][1] += v[1]; acc[a][2] += v[2] ?? 0; }
  }
  return ARMS.map((a) => {
    const [shown, refocused, notHelpful] = acc[a];
    return { arm: a, shown, refocused, notHelpful, rate: shown ? refocused / shown : null, notHelpfulRate: shown ? notHelpful / shown : null };
  });
}
