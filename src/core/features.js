// Turns a stream of tab-focus events into a fixed-length feature vector for a
// sliding window. An event {t, host} means "from time t (ms) the user was looking
// at host"; host === null means away (no browser window focused, or idle).

export const WINDOW_MS = 5 * 60 * 1000;
const SHORT_DWELL_S = 15;
const PINGPONG_S = 60;

export const FEATURE_NAMES = [
  'switches_per_min',
  'distinct_sites',
  'distracting_share_list',
  'distracting_share_learned',
  'switches_to_distracting_share',
  'log_mean_dwell_s',
  'short_dwell_share',
  'pingpong_per_min',
  'away_share',
  'log_min_since_work',
  'session_progress',
];

// Clips the event stream to [t0, tEnd] and returns segments {host, start, end}.
export function segmentsInWindow(events, t0, tEnd) {
  const segs = [];
  let i = lastIndexAtOrBefore(events, t0);
  if (i < 0) i = 0;
  for (; i < events.length && events[i].t <= tEnd; i++) {
    const start = Math.max(events[i].t, t0);
    const end = Math.min(i + 1 < events.length ? events[i + 1].t : tEnd, tEnd);
    if (end > start) segs.push({ host: events[i].host, start, end });
  }
  return segs;
}

export function lastIndexAtOrBefore(events, t) {
  let lo = 0, hi = events.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (events[mid].t <= t) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

/**
 * @param events sorted [{t, host}]
 * @param tEnd window end (ms)
 * @param ctx {categoryOf(host), hostScore(host), sessionStart, sessionLengthMs}
 * @returns {x: number[], shares: {host: fraction}, activeMs}
 */
export function extractFeatures(events, tEnd, ctx) {
  const t0 = tEnd - WINDOW_MS;
  const segs = segmentsInWindow(events, t0, tEnd);
  const minutes = WINDOW_MS / 60000;

  let activeMs = 0, awayMs = 0, listMs = 0, learnedMs = 0;
  const hostMs = {};
  let shortCount = 0, activeSegs = 0, dwellSum = 0;
  for (const s of segs) {
    const d = s.end - s.start;
    if (s.host === null) { awayMs += d; continue; }
    activeMs += d;
    activeSegs++;
    dwellSum += d;
    if (d < SHORT_DWELL_S * 1000) shortCount++;
    hostMs[s.host] = (hostMs[s.host] ?? 0) + d;
    const cat = ctx.categoryOf(s.host);
    if (cat === 'distract') listMs += d;
    learnedMs += d * ctx.hostScore(s.host, cat);
  }

  // Switches: changes of site that start inside the window.
  let switches = 0, toDistract = 0, pingpong = 0;
  const startIdx = Math.max(0, lastIndexAtOrBefore(events, t0));
  for (let i = startIdx + 1; i < events.length && events[i].t <= tEnd; i++) {
    if (events[i].t <= t0) continue;
    if (events[i].host === events[i - 1].host) continue;
    if (events[i].host === null) continue;
    switches++;
    if (ctx.categoryOf(events[i].host) === 'distract') toDistract++;
    if (i >= 2 && events[i].host === events[i - 2].host && events[i - 1].host !== events[i].host &&
        events[i].t - events[i - 2].t < PINGPONG_S * 1000) pingpong++;
  }

  // Minutes since a work site was last in focus (capped at 60).
  let sinceWork = 60;
  for (let i = lastIndexAtOrBefore(events, tEnd); i >= 0; i--) {
    const e = events[i];
    if (tEnd - e.t > 60 * 60000) break;
    if (e.host !== null && ctx.categoryOf(e.host) === 'work') {
      const endOfSeg = i + 1 < events.length ? Math.min(events[i + 1].t, tEnd) : tEnd;
      sinceWork = Math.max(0, (tEnd - endOfSeg) / 60000);
      break;
    }
  }

  const progress = ctx.sessionStart != null && ctx.sessionLengthMs
    ? Math.min(1.5, Math.max(0, (tEnd - ctx.sessionStart) / ctx.sessionLengthMs)) : 0.5;

  const shares = {};
  for (const [h, ms] of Object.entries(hostMs)) shares[h] = ms / Math.max(1, activeMs);

  const x = [
    switches / minutes,
    Object.keys(hostMs).length,
    activeMs > 0 ? listMs / activeMs : 0,
    activeMs > 0 ? learnedMs / activeMs : 0.35,
    switches > 0 ? toDistract / switches : 0,
    Math.log1p(activeSegs > 0 ? dwellSum / activeSegs / 1000 : 0),
    activeSegs > 0 ? shortCount / activeSegs : 0,
    pingpong / minutes,
    awayMs / WINDOW_MS,
    Math.log1p(sinceWork),
    progress,
  ];
  return { x, shares, activeMs };
}
