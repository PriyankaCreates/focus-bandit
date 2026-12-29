// Ranking metrics and confidence intervals for the offline evaluation.
export function auroc(scores, labels) {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[a] - scores[b]);
  let rank = 0, sumPos = 0, nPos = 0, nNeg = 0;
  let i = 0;
  while (i < idx.length) {
    let j = i;
    while (j + 1 < idx.length && scores[idx[j + 1]] === scores[idx[i]]) j++;
    const avg = (i + j) / 2 + 1;
    for (let k = i; k <= j; k++) { if (labels[idx[k]]) { sumPos += avg; nPos++; } else nNeg++; }
    rank = j + 1; i = j + 1;
  }
  if (!nPos || !nNeg) return NaN;
  return (sumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg);
}

// Average precision (area under the precision-recall curve, step-wise).
export function averagePrecision(scores, labels) {
  const idx = scores.map((s, i) => i).sort((a, b) => scores[b] - scores[a]);
  const nPos = labels.reduce((a, b) => a + (b ? 1 : 0), 0);
  if (!nPos) return NaN;
  let tp = 0, ap = 0;
  idx.forEach((k, r) => { if (labels[k]) { tp++; ap += tp / (r + 1); } });
  return ap / nPos;
}

export function rocCurve(scores, labels, points = 101) {
  const sorted = scores.slice().sort((a, b) => a - b);
  const nPos = labels.filter(Boolean).length, nNeg = labels.length - nPos;
  const out = [];
  for (let q = 0; q < points; q++) {
    const thr = sorted[Math.min(sorted.length - 1, Math.floor((q / (points - 1)) * (sorted.length - 1)))];
    let tp = 0, fp = 0;
    for (let i = 0; i < scores.length; i++) if (scores[i] >= thr) { if (labels[i]) tp++; else fp++; }
    out.push({ fpr: fp / nNeg, tpr: tp / nPos });
  }
  out.push({ fpr: 0, tpr: 0 });
  return out.sort((a, b) => a.fpr - b.fpr || a.tpr - b.tpr);
}

export function meanCI(values) {
  const v = values.filter((x) => Number.isFinite(x));
  const n = v.length;
  const m = v.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, n - 1));
  const h = 1.96 * sd / Math.sqrt(n);
  return { mean: m, lo: m - h, hi: m + h, n };
}

// Paired difference CI (a - b), same users.
export function pairedCI(a, b) { return meanCI(a.map((x, i) => x - b[i])); }
