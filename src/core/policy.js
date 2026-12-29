import { extractFeatures, segmentsInWindow } from './features.js';

// What the extension can do when the detector thinks the user has drifted.
export const ARMS = ['wait', 'nudge', 'goal', 'break'];
export const ARM_LABELS = {
  wait: 'Hold off',
  nudge: 'Subtle nudge',
  goal: 'Goal reminder',
  break: 'Break suggestion',
};
// Small built-in cost per interruption so the bandit only nudges when it helps.
export const ARM_COST = { wait: 0, nudge: 0.05, goal: 0.1, break: 0.15 };

export const DEFAULTS = {
  threshold: 0.6,          // detector probability that counts as "drifting"
  decisionGapMs: 2 * 60000, // at most one decision per 2 minutes
  outcomeMs: 2 * 60000,     // the outcome of a decision is read 2 minutes later
  cooldownMs: 3 * 60000,    // no two visible nudges within 3 minutes
};

export const CONTEXT_NAMES = [
  'bias', 'p_drift', 'recent_nudges', 'session_progress', 'afternoon',
  'drift_streak', 'log_switch_rate', 'p_x_progress',
];

export function contextVector({ p, recentNudges, progress, hour, driftStreakMin, switchesPerMin }) {
  const prog = Math.min(1.5, Math.max(0, progress));
  return [
    1,
    p,
    Math.min(recentNudges, 6) / 3,
    prog,
    hour >= 13 ? 1 : 0,
    Math.min(driftStreakMin, 20) / 10,
    Math.log1p(switchesPerMin) / 2,
    p * prog,
  ];
}

/**
 * Observable outcome of a decision, read from the tab stream in the two minutes
 * after it, plus the user's clicks on the reminder card. This is the only reward
 * signal the extension (and therefore the bandit in the simulator) gets: it
 * never sees the user's true state.
 */
export function observeOutcome(events, tDecision, ctx, arm, feedback = {}) {
  // Read the second minute after the decision, so a quick glance back at work
  // does not count, and a nudge gets a minute to work.
  const start = tDecision + 60000;
  const end = tDecision + 2 * 60000;
  const segs = segmentsInWindow(events, start, end);
  let active = 0, workLike = 0, away = 0;
  for (const s of segs) {
    const d = s.end - s.start;
    if (s.host === null) { away += d; continue; }
    active += d;
    if (ctx.hostScore(s.host, ctx.categoryOf(s.host)) < 0.3) workLike += d;
  }
  let switches = 0;
  for (let i = 1; i < events.length; i++) {
    if (events[i].t > start && events[i].t <= end && events[i].host !== null && events[i].host !== events[i - 1].host) switches++;
  }
  const total = Math.max(1, end - start);
  let success = active > 0.5 * total && workLike >= 0.6 * active && switches <= 3;
  if (arm === 'break' && away >= 0.5 * total) success = true;
  let r = (success ? 1 : 0) - ARM_COST[arm];
  // "Not helpful" is the user saying the reminder itself was unwelcome: a direct,
  // not inferred, annoyance signal, and the largest penalty in the reward.
  if (feedback.notHelpful) r -= 0.6;
  if (feedback.onTask) r -= 0.2;
  return { success, reward: r };
}

export { extractFeatures };
