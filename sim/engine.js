// Runs a simulated user through days of work sessions with the same FocusAgent
// the extension uses. The agent only sees tab events and clicks; the engine
// keeps score with the user's hidden state.
import { FocusAgent } from '../src/core/agent.js';
import { recordDecision, recordMinute } from '../src/core/aggregate.js';
import { DEFAULTS, ARM_COST, ARMS } from '../src/core/policy.js';
import { Rng } from '../src/core/rng.js';
import { SimUser } from './users.js';

export const START_DATE = [2026, 10, 2]; // Monday 2 November 2026 (local time)
const START_HOURS = [9.5, 11, 14.5, 16, 19.5];

export function sessionPlan(params, rng, days, start = START_DATE) {
  const plan = [];
  for (let d = 0; d < days; d++) {
    const date = new Date(start[0], start[1], start[2] + d);
    const weekend = date.getDay() === 0 || date.getDay() === 6;
    const n = weekend ? (rng.bernoulli(0.4) ? 1 : 0) : params.sessionsPerDay;
    const hours = START_HOURS.slice(0, Math.max(n, 0)).map((h) => h + rng.uniform(-0.25, 0.25));
    for (const h of hours) {
      const start = new Date(date); start.setHours(0, 0, 0, 0);
      plan.push({ day: d, start: start.getTime() + Math.round(h * 3600000), lengthMin: params.sessionLen });
    }
  }
  return plan;
}

/**
 * @param params   user parameters from sampleUser
 * @param makeParts (rng) -> {detector, hostModel, policy, settings}
 * @param opts {days, seed, collect, stats}
 */
export function runUser(params, makeParts, opts = {}) {
  const days = opts.days ?? 20;
  const rng = new Rng(opts.seed ?? params.id * 7919 + 13);
  const userRng = new Rng((opts.seed ?? params.id * 7919 + 13) ^ 0x5bd1e995);
  const user = new SimUser(params, userRng);
  const parts = makeParts(new Rng((opts.seed ?? 1) * 31 + 7));
  const agent = new FocusAgent({ ...parts, rng });
  const plan = sessionPlan(params, new Rng(params.id * 104729 + 3), days, opts.startDate);

  const perDay = Array.from({ length: days }, () => ({ sessionMin: 0, focusedMin: 0, offMin: 0, breakMin: 0, nudges: 0, annoyed: 0, notHelpful: 0, decisions: 0, reward: 0, successes: 0, falseNudges: 0 }));
  const logs = [];
  const windows = [];

  for (const s of plan) {
    const session = { start: s.start, end: s.start + s.lengthMin * 60000 };
    const events = user.startSession(s.start);
    const hour = new Date(s.start).getHours();
    let pending = [];
    const D = perDay[s.day];
    const resolveDue = (now, force = false) => {
      const keep = [];
      for (const dec of pending) {
        if (force || now >= dec.t + DEFAULTS.outcomeMs) {
          const out = agent.resolve(dec, events, session);
          D.reward += out.reward; if (out.success) D.successes++;
          logs.push({ arm: dec.armIdx, x: dec.x, r: out.reward, success: out.success });
          if (opts.stats) recordDecision(opts.stats, dec.t, dec.arm, out.success, dec.feedback.notHelpful);
        } else keep.push(dec);
      }
      pending = keep;
    };
    for (let m = 0; m < s.lengthMin; m++) {
      const t = s.start + m * 60000;
      const progress = m / s.lengthMin;
      for (const e of user.minute(t, progress, hour)) events.push(e);
      const now = t + 60000;
      resolveDue(now);
      D.sessionMin++;
      if (user.state === 'focused') D.focusedMin++;
      else if (user.state === 'break') D.breakMin++;
      else D.offMin++;
      const recentNudges = agent.nudgeTimes.filter((x) => now - x < 30 * 60000).length;
      const ctx = { recentNudges, progress };
      const res = agent.tick(now, events, session, { oracle: () => user.expectedRewards(ctx, ARM_COST) });
      if (opts.collect && m >= 4) windows.push({ fx: res.fx, y: user.offTask() ? 1 : 0, user: params.id, day: s.day, p: res.p });
      if (opts.stats) recordMinute(opts.stats, now, res);
      if (res.decision) {
        const dec = res.decision;
        const wasOff = user.offTask();
        const r = user.respond(dec.arm, ctx);
        dec.feedback = r.fb;
        D.decisions++;
        if (dec.arm !== 'wait') { D.nudges++; if (!wasOff) D.falseNudges++; }
        if (r.annoyed) D.annoyed++;
        if (r.fb.notHelpful) D.notHelpful++;
        pending.push(dec);
      }
    }
    resolveDue(session.end + DEFAULTS.outcomeMs, true);
  }
  return { perDay, logs, windows, agent };
}

// Policies used in the offline comparison.
export const policies = {
  never: () => ({ choose: () => null }),
  fixed: (arm) => () => ({ choose: () => ARMS.indexOf(arm) }),
  random: () => ({ choose: (x, rng) => rng.int(ARMS.length) }),
  oracle: () => ({
    choose: (x, rng, info) => {
      const er = info.oracle();
      let best = 0; ARMS.forEach((a, i) => { if (er[a] > er[ARMS[best]]) best = i; });
      return best;
    },
  }),
  epsGreedy: (eps = 0.1) => () => {
    const n = ARMS.map(() => 0), s = ARMS.map(() => 0);
    return {
      choose: (x, rng) => {
        if (rng.bernoulli(eps) || n.some((c) => c === 0)) return rng.int(ARMS.length);
        let best = 0; for (let a = 1; a < ARMS.length; a++) if (s[a] / n[a] > s[best] / n[best]) best = a;
        return best;
      },
      update: (a, x, r) => { n[a]++; s[a] += r; },
    };
  },
};
