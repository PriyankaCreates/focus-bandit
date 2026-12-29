import { categorize } from './domains.js';
import { extractFeatures, segmentsInWindow } from './features.js';
import { ARMS, DEFAULTS, contextVector, observeOutcome } from './policy.js';

// The decision loop shared by the extension's service worker and the simulator.
// Once a minute during a work session: score the last 5 minutes, and if the
// user looks like they drifted, ask the policy what (if anything) to do. Two
// minutes later, read what happened and learn from it.
export class FocusAgent {
  /**
   * @param detector  Detector
   * @param hostModel HostModel
   * @param policy    {choose(x, rng, info) -> arm index, update(arm, x, r)}
   * @param settings  {workSites, blockedSites, distractingSites, threshold}
   */
  constructor({ detector, hostModel, policy, settings = {}, rng, state = {} }) {
    this.detector = detector;
    this.hostModel = hostModel;
    this.policy = policy;
    this.settings = settings;
    this.rng = rng;
    this.threshold = settings.threshold ?? DEFAULTS.threshold;
    this.lastDecisionT = state.lastDecisionT ?? -Infinity;
    this.nudgeTimes = state.nudgeTimes ?? [];
    this.driftSince = state.driftSince ?? null;
  }

  featureCtx(session) {
    return {
      categoryOf: (h) => categorize(h, this.settings),
      hostScore: (h, cat) => this.hostModel.score(h, cat),
      sessionStart: session.start,
      sessionLengthMs: session.end - session.start,
    };
  }

  /** Called once a minute. Returns {p, onTask (share, 1 - p), drifting, offHostSeconds, decision|null}. */
  tick(now, events, session, info = {}) {
    const ctx = this.featureCtx(session);
    const { x: fx, shares } = extractFeatures(events, now, ctx);
    const p = this.detector.predict(fx);
    const drifting = p >= this.threshold;
    if (drifting) { if (this.driftSince === null) this.driftSince = now; } else this.driftSince = null;

    // Seconds on sites that currently look off-task, for the dashboard.
    const offHostSeconds = {};
    for (const s of segmentsInWindow(events, now - 60000, now)) {
      if (s.host === null) continue;
      const cat = ctx.categoryOf(s.host);
      if (this.hostModel.score(s.host, cat) >= 0.5) offHostSeconds[s.host] = (offHostSeconds[s.host] ?? 0) + (s.end - s.start) / 1000;
    }

    let decision = null;
    this.nudgeTimes = this.nudgeTimes.filter((t) => now - t < 30 * 60000);
    const lastNudge = this.nudgeTimes.length ? this.nudgeTimes[this.nudgeTimes.length - 1] : -Infinity;
    if (drifting && now - this.lastDecisionT >= DEFAULTS.decisionGapMs && now - lastNudge >= DEFAULTS.cooldownMs) {
      const hour = new Date(now).getHours();
      const x = contextVector({
        p,
        recentNudges: this.nudgeTimes.length,
        progress: ctx.sessionLengthMs ? (now - session.start) / ctx.sessionLengthMs : 0.5,
        hour,
        driftStreakMin: (now - this.driftSince) / 60000,
        switchesPerMin: fx[0],
      });
      const armIdx = this.policy.choose(x, this.rng, { ...info, p, now });
      if (armIdx !== null && armIdx !== undefined) {
        decision = { t: now, arm: ARMS[armIdx], armIdx, x, fx, shares, p, feedback: {} };
        this.lastDecisionT = now;
        if (armIdx !== 0) this.nudgeTimes.push(now);
      }
    }
    return { p, onTask: 1 - p, drifting, offHostSeconds, decision, fx, shares };
  }

  /** Called once the outcome window has passed. Returns the observed outcome. */
  resolve(decision, events, session) {
    const ctx = this.featureCtx(session);
    const out = observeOutcome(events, decision.t, ctx, decision.arm, decision.feedback);
    this.policy.update?.(decision.armIdx, decision.x, out.reward);
    // Explicit clicks double as labels for the drift detector and the per-site
    // model. Only clicks are used: learning from "the nudge worked" would feed the
    // detector one-sided labels and slowly make it see drift everywhere.
    const fb = decision.feedback;
    if (fb.onTask) this.label(decision, 0, 1);
    else if (fb.backToWork) this.label(decision, 1, 1);
    return out;
  }

  label(decision, y, w) {
    this.detector.update(decision.fx, y, w);
    this.hostModel.update(decision.shares, y, w);
  }

  state() { return { lastDecisionT: this.lastDecisionT, nudgeTimes: this.nudgeTimes, driftSince: this.driftSince }; }
}

export function banditPolicy(bandit) {
  return {
    bandit,
    choose: (x, rng) => bandit.select(x, rng).arm,
    update: (a, x, r) => bandit.update(a, x, r),
  };
}
