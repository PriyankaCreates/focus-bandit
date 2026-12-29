import { CATEGORY_PRIOR } from './domains.js';

// Per-site "how often is this site part of an off-task stretch" estimate.
// A Beta-style blend of the category prior and the user's own feedback, so an
// unknown site the user keeps drifting to is learned, and a default-distracting
// site the user really works on (lecture videos, say) is unlearned.
export class HostModel {
  constructor(state = {}) {
    this.k = state.k ?? 4;
    this.counts = state.counts ? { ...state.counts } : {};
  }
  score(host, category) {
    const prior = CATEGORY_PRIOR[category] ?? 0.35;
    const c = this.counts[host];
    if (!c) return prior;
    return (c[0] + this.k * prior) / (c[0] + c[1] + this.k);
  }
  // shares: {host: fraction of the labelled window spent there}
  update(shares, label, weight = 1) {
    for (const [host, s] of Object.entries(shares)) {
      if (!host || host === 'null') continue;
      const c = this.counts[host] ?? [0, 0];
      if (label) c[0] += weight * s; else c[1] += weight * s;
      this.counts[host] = c;
    }
  }
  toJSON() { return { k: this.k, counts: this.counts }; }
}
