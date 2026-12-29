// Draws the README figures from results/*.json with the dashboard's own chart
// code, plus a dashboard preview from simulated demo data.
//   node sim/make_figures.js   (PNG export needs the optional @resvg/resvg-js package)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { armSummary, dailySeries, rollingMean, topDistractors, weekdayHourGrid, weeklySeries } from '../src/core/aggregate.js';
import { LIGHT as T, barChart, ciScatter, esc, hbarChart, heatmap, lineChart } from '../src/core/charts.js';
import { ARM_LABELS } from '../src/core/policy.js';
import { demoData } from './demo.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIG = path.join(ROOT, 'figures');
fs.mkdirSync(FIG, { recursive: true });
const policy = JSON.parse(fs.readFileSync(path.join(ROOT, 'results/policy.json'), 'utf8'));
const detector = JSON.parse(fs.readFileSync(path.join(ROOT, 'results/detector.json'), 'utf8'));

let Resvg = null;
try { ({ Resvg } = await import('@resvg/resvg-js')); } catch { console.log('@resvg/resvg-js not installed: writing SVG only'); }

function save(name, svg, bg = T.surface) {
  const withBg = svg.replace(/(<svg[^>]*>)/, `$1<rect width="100%" height="100%" fill="${bg}"/>`);
  fs.writeFileSync(path.join(FIG, `${name}.svg`), withBg);
  if (Resvg) {
    const png = new Resvg(withBg, { fitTo: { mode: 'zoom', value: 2 }, font: { loadSystemFonts: true, defaultFontFamily: 'Inter' } }).render().asPng();
    fs.writeFileSync(path.join(FIG, `${name}.png`), png);
  }
  console.log('wrote', name);
}
const titled = (svg, title, sub, w, h, padTop = 58) => {
  const inner = svg.replace(/^<svg[^>]*>/, `<svg x="0" y="${padTop}">`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h + padTop}" viewBox="0 0 ${w} ${h + padTop}" font-family='${T.font}'>` +
    `<text x="16" y="24" font-size="16" font-weight="600" fill="${T.text}">${esc(title)}</text>` +
    `<text x="16" y="44" font-size="12.5" fill="${T.text2}">${esc(sub)}</text>${inner}</svg>`;
};

// 1. Headline: focus gained vs reminders that annoyed, per policy.
const row = (k) => policy.table.find((r) => r.key === k);
const gray = '#8a8a8a';
const pts = [
  ['never', 'Never remind', gray], ['fixedNudge', 'Always subtle nudge', gray], ['fixedGoal', 'Always goal reminder', gray],
  ['fixedBreak', 'Always break suggestion', gray], ['random', 'Random reminder', gray], ['epsGreedy', 'Epsilon-greedy', gray],
  ['linTSCold', 'Bandit, cold start', T.series[0]], ['linTSWarm', 'Bandit, shipped prior', T.series[0], true],
  ['oracle', 'Oracle (sees hidden state)', T.series[1]],
].map(([k, name, color, big]) => ({ name, color, big, x: row(k).annoyedPerHour, y: row(k).focusedPerHour }));
save('headline', titled(ciScatter({ points: pts, width: 900, height: 420, xLabel: 'Reminders the user found annoying, per session hour', yLabel: 'Focused min per session hour' }),
  'The bandit gets the focus of always-on reminders with about half the annoyance',
  `${policy.nUsers} held-out simulated users, 20 days each. Dots: mean; whiskers: 95% CI across users. Up and to the left is better.`, 900, 420));

// 2. Learning curve.
const days = policy.curves.linTSWarm.rewardPerDecision.map((_, i) => `${i + 1}`);
save('learning_curve', titled(lineChart({
  width: 900, height: 300, xLabels: days, labelEvery: 1, yLabel: 'reward per decision',
  series: [
    { name: 'Bandit, shipped prior', values: policy.curves.linTSWarm.rewardPerDecision, color: T.series[0] },
    { name: 'Bandit, cold start', values: policy.curves.linTSCold.rewardPerDecision, color: T.series[0], dashed: true },
    { name: 'Epsilon-greedy', values: policy.curves.epsGreedy.rewardPerDecision, color: T.series[1] },
    { name: 'Always subtle nudge', values: policy.curves.fixedNudge.rewardPerDecision, color: gray },
  ],
}), 'Each user\'s bandit keeps improving over 20 days of sessions', 'Mean observed reward per decision by day of use (x axis: day). The prior gives a head start; personalisation does the rest.', 900, 300));

// 3. Detector ROC.
const names = { switchRate: 'Tab-switch rate rule', listShare: 'Block-list time rule', global: 'Detector, shipped prior', personal: 'Detector, personalised' };
const auc = Object.fromEntries(detector.table.map((r) => [r.key, r.auroc]));
const grid = Array.from({ length: 21 }, (_, i) => i / 20);
const interp = (curve, x) => { let best = 0; for (const p of curve) if (p.fpr <= x + 1e-9) best = Math.max(best, p.tpr); return best; };
save('detector_roc', titled(lineChart({
  width: 900, height: 320, xLabels: grid.map((g) => g.toFixed(2)), labelEvery: 4, yMin: 0, yMax: 1, yLabel: 'share of drift caught', endLabels: false, legend: true,
  series: ['personal', 'global', 'listShare', 'switchRate'].map((k, i) => ({ name: `${names[k]} (AUROC ${auc[k].toFixed(2)})`, values: grid.map((g) => interp(detector.roc[k], g)), color: [T.series[0], T.series[2], T.series[1], gray][i], dashed: k === 'global' })),
}), 'Tab-switching alone is a weak signal; the learned detector combines eleven', 'ROC on held-out simulated users (x axis: share of focused minutes wrongly flagged).', 900, 320));

// 4. Dashboard preview from demo data.
const demo = demoData(new Date(2026, 11, 28, 20).getTime(), 35);
const now = new Date(2026, 11, 28, 20).getTime();
const ds = dailySeries(demo.stats, now, 30, 180);
const wk = weeklySeries(demo.stats, now, 5, 180);
const lab = ds.map((d) => { const [, m, dd] = d.date.split('-'); return `${Number(dd)} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m) - 1]}`; });
const W = 1100, card = (x, y, w, h, title, inner) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" fill="#f6f6f6"/>` +
  `<text x="${x + 16}" y="${y + 28}" font-size="15" font-weight="600" fill="${T.text}">${esc(title)}</text>` +
  inner.replace(/^<svg[^>]*viewBox="0 0 (\d+) (\d+)"[^>]*>/, (m0, vw, vh) => `<svg x="${x + 8}" y="${y + 40}" width="${w - 16}" height="${(h - 48)}" viewBox="0 0 ${vw} ${vh}" preserveAspectRatio="xMinYMin meet">`);
const today = ds[ds.length - 1], last7 = ds.slice(-7).filter((d) => d.focus !== null);
const tiles = [
  [today.focus?.toFixed(0) ?? '–', "Today's focus score"], [today.productivity?.toFixed(0) ?? '–', "Today's productivity score"],
  [(last7.reduce((a, d) => a + d.focus, 0) / last7.length).toFixed(0), '7-day focus score'], [(wk[wk.length - 1].onTaskMin / 60).toFixed(1), 'Focused hours this week'],
];
let body = `<rect width="${W}" height="1360" fill="#ffffff"/><text x="24" y="44" font-size="22" font-weight="600" fill="${T.text}">Your focus</text>` +
  `<text x="24" y="66" font-size="13" fill="${T.text2}">Preview with simulated demo data (one synthetic user, 5 weeks)</text>`;
tiles.forEach(([v, l], i) => { const x = 24 + i * 266; body += `<rect x="${x}" y="86" width="254" height="84" rx="12" fill="#f6f6f6"/><text x="${x + 16}" y="128" font-size="30" font-weight="600" fill="${T.text}">${esc(v)}</text><text x="${x + 16}" y="152" font-size="12.5" fill="${T.text2}">${esc(l)}</text>`; });
body += card(24, 186, 1052, 340, 'Focus and productivity, last 30 days', lineChart({ xLabels: lab, labelEvery: 5, yMin: 0, yMax: 100, width: 1000, height: 280, yLabel: 'score (0-100)', series: [
  { name: 'Focus score', values: ds.map((d) => d.focus), markers: true }, { name: 'Focus, 7-day avg', values: rollingMean(ds.map((d) => d.focus)), dashed: true, color: T.series[0] },
  { name: 'Productivity, 7-day avg', values: rollingMean(ds.map((d) => d.productivity)), color: T.series[1] }] }));
body += card(24, 542, 518, 300, 'Focused hours per week', barChart({ width: 500, height: 240, yLabel: 'hours', data: wk.map((w, i) => ({ label: lab[0] && w.weekOf.slice(5).replace('-', '/'), value: w.onTaskMin / 60 })) }));
const sites = topDistractors(demo.stats, now, 28, 6);
body += card(558, 542, 518, 300, 'Where the drift goes (last 4 weeks)', hbarChart({ width: 500, unit: ' min', color: T.series[1], data: sites.map((s) => ({ label: s.host, value: s.minutes })) }));
body += card(24, 858, 1052, 260, 'When you focus best (last 4 weeks)', heatmap({ width: 1000, grid: weekdayHourGrid(demo.stats, now, 28) }));
const arms = armSummary(demo.stats, now, 28).filter((a) => a.arm !== 'wait');
body += card(24, 1134, 1052, 200, 'What brings you back (share of reminders followed by two minutes on work sites)', hbarChart({ width: 1000, unit: '%', data: arms.map((a, i) => ({ label: ARM_LABELS[a.arm], value: a.rate === null ? 0 : 100 * a.rate, color: T.series[i + 2] })) }));
save('dashboard_preview', `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="1360" viewBox="0 0 ${W} 1360" font-family='${T.font}'>${body}</svg>`);
