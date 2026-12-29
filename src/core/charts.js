// Dependency-free SVG charts. Used by the dashboard in the browser and by
// sim/make_figures.js to draw the README figures, so both look the same.

export const LIGHT = {
  surface: '#ffffff', text: '#191919', text2: '#666666', grid: '#e8e8e8', axis: '#bdbdbd',
  series: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  ramp: ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'],
  empty: '#f3f3f3', font: 'Inter, "DejaVu Sans", system-ui, sans-serif',
};
export const DARK = {
  surface: '#191919', text: '#efefef', text2: '#9c9c9c', grid: '#2e2e2e', axis: '#555555',
  series: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
  ramp: ['#0e3d7e', '#0f4a96', '#1757ac', '#1b64be', '#257de0', '#519ced', '#9dc8f7'],
  empty: '#242424', font: 'Inter, "DejaVu Sans", system-ui, sans-serif',
};

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f1 = (v) => (Math.round(v * 10) / 10).toString();

function frame(w, h, T, body, title) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" font-family='${T.font}'>` +
    (title ? `<title>${esc(title)}</title>` : '') + body + '</svg>';
}
const text = (x, y, s, T, o = {}) =>
  `<text x="${f1(x)}" y="${f1(y)}" font-size="${o.size ?? 12}" fill="${o.fill ?? T.text2}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.weight ? ` font-weight="${o.weight}"` : ''}>${esc(s)}</text>`;

function niceTicks(lo, hi, n = 4) {
  const span = hi - lo || 1;
  const step0 = span / n;
  const mag = 10 ** Math.floor(Math.log10(step0));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0);
  const out = [];
  const first = Math.floor(lo / step + 1e-9) * step, last = Math.ceil(hi / step - 1e-9) * step;
  for (let v = first; v <= last + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

function yAxis(ticks, sy, x0, x1, T, fmt = (v) => v) {
  return ticks.map((v) => `<line x1="${x0}" x2="${x1}" y1="${f1(sy(v))}" y2="${f1(sy(v))}" stroke="${T.grid}" stroke-width="1"/>` +
    text(x0 - 8, sy(v) + 4, fmt(v), T, { anchor: 'end', size: 11 })).join('');
}

/**
 * Line chart. series: [{name, values: (number|null)[], color?, dashed?, band?: [{lo, hi}]}]
 * xLabels: string[] (same length as values); labelEvery: show every k-th label.
 */
export function lineChart({ series, xLabels, width = 640, height = 260, yMin, yMax, yLabel = '', labelEvery = 1, T = LIGHT, endLabels = true, legend = false, title = '' }) {
  const m = { l: 48, r: endLabels ? 150 : 16, t: 26, b: 34 };
  const n = xLabels.length;
  const all = series.flatMap((s) => [...s.values, ...(s.band ?? []).flatMap((b) => (b ? [b.lo, b.hi] : []))]).filter((v) => v !== null && Number.isFinite(v));
  const lo = yMin ?? Math.min(...all), hi = yMax ?? Math.max(...all);
  const ticks = niceTicks(lo, hi);
  const y0 = Math.min(lo, ticks[0]), y1 = Math.max(hi, ticks[ticks.length - 1]);
  const sx = (i) => m.l + (n === 1 ? 0.5 : i / (n - 1)) * (width - m.l - m.r);
  const sy = (v) => height - m.b - ((v - y0) / (y1 - y0 || 1)) * (height - m.t - m.b);
  let body = yAxis(ticks, sy, m.l, width - m.r, T);
  if (yLabel) body += text(m.l - 40, m.t - 4, yLabel, T, { size: 11 });
  xLabels.forEach((lab, i) => { if (i % labelEvery === 0 || i === n - 1) body += text(sx(i), height - m.b + 18, lab, T, { anchor: 'middle', size: 11 }); });
  const placed = [];
  series.forEach((s, k) => {
    const c = s.color ?? T.series[k];
    if (s.band) {
      const pts = s.band.map((b, i) => (b ? [sx(i), sy(b.hi)] : null)).filter(Boolean);
      const ptsLo = s.band.map((b, i) => (b ? [sx(i), sy(b.lo)] : null)).filter(Boolean).reverse();
      body += `<polygon points="${[...pts, ...ptsLo].map((p) => p.map(f1).join(',')).join(' ')}" fill="${c}" fill-opacity="0.15"/>`;
    }
    let d = '', pen = false;
    s.values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${f1(sx(i))},${f1(sy(v))}`; pen = true;
    });
    body += `<path d="${d}" fill="none" stroke="${c}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"${s.dashed ? ' stroke-dasharray="5 4"' : ''}/>`;
    if (s.markers) s.values.forEach((v, i) => { if (v !== null) body += `<circle cx="${f1(sx(i))}" cy="${f1(sy(v))}" r="4" fill="${c}" stroke="${T.surface}" stroke-width="2"/>`; });
    // Hover targets, one per point.
    s.values.forEach((v, i) => {
      if (v === null) return;
      body += `<circle cx="${f1(sx(i))}" cy="${f1(sy(v))}" r="9" fill="transparent" data-tip="${esc(`${s.name} · ${xLabels[i]}: ${f1(v)}${s.unit ?? ''}`)}"/>`;
    });
    if (endLabels) {
      let li = s.values.length - 1; while (li >= 0 && (s.values[li] === null)) li--;
      if (li >= 0) {
        let yy = sy(s.values[li]);
        for (const p of placed) if (Math.abs(p - yy) < 14) yy = p + (yy >= p ? 14 : -14);
        placed.push(yy);
        body += text(sx(li) + 8, yy + 4, s.name, T, { fill: T.text, size: 12 });
      }
    }
  });
  if (legend) {
    const lx = width - m.r - 330, ly0 = height - m.b - 22 * series.length - 8;
    series.forEach((s, k) => {
      const c = s.color ?? T.series[k], y = ly0 + k * 22;
      body += `<line x1="${lx}" x2="${lx + 26}" y1="${y}" y2="${y}" stroke="${c}" stroke-width="2"${s.dashed ? ' stroke-dasharray="5 4"' : ''}/>`;
      body += text(lx + 34, y + 4, s.name, T, { fill: T.text });
    });
  }
  body += `<line x1="${m.l}" x2="${width - m.r}" y1="${height - m.b}" y2="${height - m.b}" stroke="${T.axis}"/>`;
  return frame(width, height, T, body, title);
}

/** Vertical bars: data [{label, value, tip?}] */
export function barChart({ data, width = 640, height = 240, yMax, yLabel = '', color, T = LIGHT, valueLabels = true, fmt = (v) => f1(v), title = '' }) {
  const m = { l: 48, r: 16, t: 28, b: 34 };
  const hi = yMax ?? Math.max(1, ...data.map((d) => d.value ?? 0));
  const ticks = niceTicks(0, hi);
  const top = Math.max(hi, ticks[ticks.length - 1]);
  const sy = (v) => height - m.b - (v / top) * (height - m.t - m.b);
  const bw = (width - m.l - m.r) / data.length;
  let body = yAxis(ticks, sy, m.l, width - m.r, T);
  if (yLabel) body += text(m.l - 40, m.t - 6, yLabel, T, { size: 11 });
  data.forEach((d, i) => {
    const x = m.l + i * bw + 2, w = Math.max(2, Math.min(36, bw - 4)), cx = m.l + i * bw + bw / 2;
    const xx = cx - w / 2;
    if (d.value !== null && d.value > 0) {
      const y = sy(d.value), h = height - m.b - y, r = Math.min(4, w / 2, h);
      body += `<path d="M${f1(xx)},${f1(height - m.b)}V${f1(y + r)}Q${f1(xx)},${f1(y)} ${f1(xx + r)},${f1(y)}H${f1(xx + w - r)}Q${f1(xx + w)},${f1(y)} ${f1(xx + w)},${f1(y + r)}V${f1(height - m.b)}Z" fill="${d.color ?? color ?? T.series[0]}"/>`;
      if (valueLabels) body += text(cx, y - 5, fmt(d.value), T, { anchor: 'middle', size: 11, fill: T.text });
    }
    body += `<rect x="${f1(x - 2)}" y="${m.t}" width="${f1(bw)}" height="${height - m.t - m.b}" fill="transparent" data-tip="${esc(d.tip ?? `${d.label}: ${d.value === null ? 'no data' : fmt(d.value)}`)}"/>`;
    body += text(cx, height - m.b + 18, d.label, T, { anchor: 'middle', size: 11 });
  });
  body += `<line x1="${m.l}" x2="${width - m.r}" y1="${height - m.b}" y2="${height - m.b}" stroke="${T.axis}"/>`;
  return frame(width, height, T, body, title);
}

/** Horizontal bars, sorted as given: data [{label, value}] */
export function hbarChart({ data, width = 420, rowH = 30, unit = '', color, T = LIGHT, title = '' }) {
  const m = { l: 150, r: 64, t: 6, b: 6 };
  const height = m.t + m.b + rowH * Math.max(1, data.length);
  const hi = Math.max(1e-9, ...data.map((d) => d.value));
  let body = '';
  data.forEach((d, i) => {
    const y = m.t + i * rowH + 6, h = rowH - 12;
    const w = Math.max(2, (d.value / hi) * (width - m.l - m.r));
    const r = Math.min(4, h / 2, w / 2);
    body += text(m.l - 10, y + h / 2 + 4, d.label, T, { anchor: 'end', fill: T.text });
    body += `<path d="M${m.l},${f1(y)}H${f1(m.l + w - r)}Q${f1(m.l + w)},${f1(y)} ${f1(m.l + w)},${f1(y + r)}V${f1(y + h - r)}Q${f1(m.l + w)},${f1(y + h)} ${f1(m.l + w - r)},${f1(y + h)}H${m.l}Z" fill="${d.color ?? color ?? T.series[0]}"/>`;
    body += text(m.l + w + 8, y + h / 2 + 4, `${f1(d.value)}${unit}`, T, { size: 11 });
    body += `<rect x="0" y="${f1(y - 6)}" width="${width}" height="${rowH}" fill="transparent" data-tip="${esc(`${d.label}: ${f1(d.value)}${unit}`)}"/>`;
  });
  if (!data.length) body += text(width / 2, height / 2 + 4, 'Nothing yet', T, { anchor: 'middle' });
  return frame(width, height, T, body, title);
}

/** Weekday x hour heatmap of on-task share (0..1 or null). */
export function heatmap({ grid, width = 640, T = LIGHT, rowLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'], fromHour = 7, toHour = 23, title = '' }) {
  const m = { l: 40, r: 8, t: 8, b: 44 };
  const cols = toHour - fromHour;
  const cw = (width - m.l - m.r) / cols, ch = 22;
  const height = m.t + m.b + ch * rowLabels.length;
  let body = '';
  rowLabels.forEach((rl, r) => {
    body += text(m.l - 8, m.t + r * ch + ch / 2 + 4, rl, T, { anchor: 'end', size: 11 });
    for (let c = 0; c < cols; c++) {
      const h = fromHour + c, v = grid[r]?.[h] ?? null;
      const fill = v === null ? T.empty : T.ramp[Math.min(T.ramp.length - 1, Math.floor(v * T.ramp.length))];
      body += `<rect x="${f1(m.l + c * cw + 1)}" y="${f1(m.t + r * ch + 1)}" width="${f1(cw - 2)}" height="${ch - 2}" rx="3" fill="${fill}" data-tip="${esc(`${rl} ${h}:00 · ${v === null ? 'no session time' : Math.round(v * 100) + '% on task'}`)}"/>`;
    }
  });
  for (let c = 0; c <= cols; c += 2) body += text(m.l + c * cw, m.t + rowLabels.length * ch + 14, `${fromHour + c}h`, T, { anchor: 'middle', size: 10 });
  // Legend: the ramp from 0% to 100%.
  const ly = height - 14, lw = 18;
  body += text(m.l, ly + 10, '0%', T, { size: 10 });
  T.ramp.forEach((c, i) => { body += `<rect x="${m.l + 24 + i * (lw + 2)}" y="${ly}" width="${lw}" height="10" rx="2" fill="${c}"/>`; });
  body += text(m.l + 24 + T.ramp.length * (lw + 2) + 4, ly + 10, '100% on task', T, { size: 10 });
  return frame(width, height, T, body, title);
}

/** Points with 95% CI whiskers in two dimensions: [{name, x:{mean,lo,hi}, y:{mean,lo,hi}, color}] */
export function ciScatter({ points, width = 640, height = 360, xLabel, yLabel, T = LIGHT, title = '' }) {
  const m = { l: 56, r: 200, t: 20, b: 44 };
  const xs = points.flatMap((p) => [p.x.lo, p.x.hi]), ys = points.flatMap((p) => [p.y.lo, p.y.hi]);
  const xt = niceTicks(Math.min(0, ...xs), Math.max(...xs)), yt = niceTicks(Math.min(...ys), Math.max(...ys));
  const x0 = xt[0], x1 = xt[xt.length - 1], y0 = yt[0], y1 = yt[yt.length - 1];
  const sx = (v) => m.l + ((v - x0) / (x1 - x0)) * (width - m.l - m.r);
  const sy = (v) => height - m.b - ((v - y0) / (y1 - y0)) * (height - m.t - m.b);
  let body = yAxis(yt, sy, m.l, width - m.r, T);
  xt.forEach((v) => { body += text(sx(v), height - m.b + 16, v, T, { anchor: 'middle', size: 11 }); });
  body += text((m.l + width - m.r) / 2, height - 8, xLabel, T, { anchor: 'middle', size: 12 });
  body += text(m.l - 46, m.t - 6, yLabel, T, { size: 12 });
  // Labels sit in a column on the right, in the same vertical order as the points, never overlapping.
  const order = points.map((p, i) => i).sort((a, b) => sy(points[a].y.mean) - sy(points[b].y.mean));
  const labelY = [];
  let prev = -Infinity;
  for (const i of order) { const y = Math.max(sy(points[i].y.mean) + 4, prev + 16); labelY[i] = y; prev = y; }
  points.forEach((p, i) => {
    const cx = sx(p.x.mean), cy = sy(p.y.mean), ly = labelY[i];
    body += `<line x1="${f1(sx(p.x.lo))}" x2="${f1(sx(p.x.hi))}" y1="${f1(cy)}" y2="${f1(cy)}" stroke="${p.color}" stroke-width="2"/>`;
    body += `<line x1="${f1(cx)}" x2="${f1(cx)}" y1="${f1(sy(p.y.lo))}" y2="${f1(sy(p.y.hi))}" stroke="${p.color}" stroke-width="2"/>`;
    body += `<circle cx="${f1(cx)}" cy="${f1(cy)}" r="${p.big ? 7 : 5}" fill="${p.color}" stroke="${T.surface}" stroke-width="2"/>`;
    body += text(cx + 9, cy - 8, p.short ?? '', T, { fill: T.text, size: 11 });
    body += `<line x1="${f1(Math.max(cx, sx(p.x.hi)) + 6)}" x2="${width - m.r + 6}" y1="${f1(cy)}" y2="${f1(ly - 4)}" stroke="${T.grid}"/>`;
    body += text(width - m.r + 10, ly, p.name, T, { fill: p.color === '#8a8a8a' ? T.text : p.color, size: 12, weight: p.big ? 600 : null });
  });
  body += `<line x1="${m.l}" x2="${width - m.r}" y1="${height - m.b}" y2="${height - m.b}" stroke="${T.axis}"/>`;
  return frame(width, height, T, body, title);
}
