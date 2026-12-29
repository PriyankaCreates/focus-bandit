import { armSummary, dailySeries, rollingMean, topDistractors, weekdayHourGrid, weeklySeries } from '../core/aggregate.js';
import { LinearThompson } from '../core/bandit.js';
import { DARK, LIGHT, barChart, esc, hbarChart, heatmap, lineChart } from '../core/charts.js';
import { ARMS, ARM_LABELS, contextVector } from '../core/policy.js';
import { get, getSettings } from './storage.js';

const $ = (id) => document.getElementById(id);
const dark = matchMedia('(prefers-color-scheme: dark)');
const fmt = (v, d = 0) => (v === null || v === undefined || !Number.isFinite(v) ? '–' : v.toFixed(d));
const table = (head, rows) => `<table><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
const shortDate = (k) => { const [, m, d] = k.split('-'); return `${Number(d)} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m) - 1]}`; };

async function loadData(demo) {
  if (demo) {
    const { demoData } = await import('../../sim/demo.js');
    return demoData(Date.now());
  }
  const { stats, model } = await get(['stats', 'model']);
  return { stats: stats ?? { days: {} }, model };
}

export function render({ stats, model, demo }, settings, T) {
  const now = Date.now();
  const goal = settings.dailyGoalMin;
  const days = dailySeries(stats, now, 30, goal);
  const today = days[days.length - 1];
  const last7 = days.slice(-7).filter((d) => d.focus !== null);
  const avg7 = last7.length ? last7.reduce((a, d) => a + d.focus, 0) / last7.length : null;
  const weeks = weeklySeries(stats, now, 8, goal);
  const thisWeek = weeks[weeks.length - 1];

  $('banner').hidden = !demo;
  $('tiles').innerHTML = [
    [fmt(today.focus), "Today's focus score", 'share of session time on task'],
    [fmt(today.productivity), "Today's productivity score", `on-task minutes against your ${goal}-minute goal`],
    [fmt(avg7), '7-day focus score', 'average over days with sessions'],
    [fmt(thisWeek.onTaskMin / 60, 1), 'Focused hours this week', `${fmt(thisWeek.sessionMin / 60, 1)} h in sessions`],
  ].map(([v, l, s]) => `<div class="card tile"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div><div class="l">${esc(s)}</div></div>`).join('');

  const labels = days.map((d) => shortDate(d.date));
  $('trend').innerHTML = lineChart({
    T, xLabels: labels, labelEvery: 5, yMin: 0, yMax: 100, yLabel: 'score (0-100)', width: 1000, height: 280,
    series: [
      { name: 'Focus score', values: days.map((d) => d.focus), markers: true, unit: '' },
      { name: 'Focus, 7-day avg', values: rollingMean(days.map((d) => d.focus)), dashed: true, color: T.series[0] },
      { name: 'Productivity, 7-day avg', values: rollingMean(days.map((d) => d.productivity)), color: T.series[1] },
    ],
  });
  $('trendTable').innerHTML = table(['Day', 'Session min', 'On-task min', 'Focus', 'Productivity'], days.map((d) => [d.date, d.sessionMin, fmt(d.onTaskMin), fmt(d.focus), fmt(d.productivity)]));

  $('weekly').innerHTML = barChart({ T, width: 500, height: 240, yLabel: 'hours', data: weeks.map((w) => ({ label: shortDate(w.weekOf), value: w.onTaskMin / 60, tip: `Week of ${shortDate(w.weekOf)}: ${fmt(w.onTaskMin / 60, 1)} focused h of ${fmt(w.sessionMin / 60, 1)} h` })) });
  $('weeklyTable').innerHTML = table(['Week of', 'Session h', 'Focused h', 'Focus score'], weeks.map((w) => [w.weekOf, fmt(w.sessionMin / 60, 1), fmt(w.onTaskMin / 60, 1), fmt(w.focus)]));

  const sites = topDistractors(stats, now, 28, 6);
  $('sites').innerHTML = hbarChart({ T, width: 500, unit: ' min', data: sites.map((s) => ({ label: s.host, value: s.minutes })), color: T.series[1] });
  $('sitesTable').innerHTML = table(['Site', 'Minutes while drifting'], sites.map((s) => [s.host, fmt(s.minutes)]));

  $('heat').innerHTML = heatmap({ T, width: 1000, grid: weekdayHourGrid(stats, now, 28) });

  const arms = armSummary(stats, now, 28).filter((a) => a.arm !== 'wait');
  $('arms').innerHTML = hbarChart({ T, width: 500, unit: '%', data: arms.map((a, i) => ({ label: ARM_LABELS[a.arm], value: a.rate === null ? 0 : 100 * a.rate, color: T.series[i + 2] })) });
  $('armsTable').innerHTML = table(['Reminder', 'Shown', 'Back on task', 'Rate', 'Marked not helpful'], arms.map((a) => [ARM_LABELS[a.arm], a.shown, a.refocused, a.rate === null ? '–' : `${Math.round(100 * a.rate)}%`, a.notHelpfulRate === null ? '–' : `${a.notHelpful} (${Math.round(100 * a.notHelpfulRate)}%)`]));
  $('unhelpful').innerHTML = hbarChart({ T, width: 500, unit: '%', data: arms.map((a, i) => ({ label: ARM_LABELS[a.arm], value: a.notHelpfulRate === null ? 0 : 100 * a.notHelpfulRate, color: T.series[i + 2] })) });

  $('learned').innerHTML = learnedText(model);
}

function learnedText(model) {
  if (!model?.bandit) return '<p class="muted">Nothing yet. The model starts from a built-in prior and adapts to you after a few sessions.</p>';
  const b = LinearThompson.fromJSON(model.bandit);
  const decisions = b.n.reduce((a, c) => a + c, 0);
  const situations = [
    ['Early in a session, quick tab-hopping', { p: 0.8, recentNudges: 0, progress: 0.2, hour: 10, driftStreakMin: 2, switchesPerMin: 4 }],
    ['Late in a long session, stuck on one site', { p: 0.85, recentNudges: 1, progress: 0.9, hour: 16, driftStreakMin: 6, switchesPerMin: 0.4 }],
    ['Just reminded twice already', { p: 0.75, recentNudges: 2, progress: 0.5, hour: 15, driftStreakMin: 8, switchesPerMin: 2 }],
  ];
  const rows = situations.map(([name, c]) => {
    const x = contextVector(c);
    const scores = ARMS.map((_, a) => b.expected(a, x));
    const best = scores.indexOf(Math.max(...scores));
    return [name, ARM_LABELS[ARMS[best]]];
  });
  const nh = model.notHelpfulCount ?? 0;
  return `<p>${decisions} decisions so far, ${model.feedbackCount ?? 0} of them with a click from you${nh ? `, ${nh} marked not helpful` : ''}. Its current best guess for:</p>` +
    table(['When you drift…', 'it would most likely'], rows) +
    '<p class="muted" style="margin-top:8px">It still tries other options now and then, so these can change as it learns.</p>';
}

async function main() {
  const demo = $('demo').checked;
  const data = await loadData(demo);
  render({ ...data, demo }, await getSettings(), dark.matches ? DARK : LIGHT);
}

const tip = $('tip');
document.addEventListener('mousemove', (e) => {
  const t = e.target.closest?.('[data-tip]');
  if (!t) { tip.style.opacity = 0; return; }
  tip.textContent = t.getAttribute('data-tip');
  tip.style.left = `${e.clientX + 12}px`; tip.style.top = `${e.clientY + 12}px`; tip.style.opacity = 1;
});
$('demo').addEventListener('change', main);
dark.addEventListener('change', main);
if (new URLSearchParams(location.search).has('demo')) $('demo').checked = true;
main();
