// Synthetic browsing users. Each user has a hidden state per minute
// (focused, drifting, procrastinating, on a break) and a personal response to
// each kind of intervention. Nothing here is fitted to real people: it is a
// test bed with known ground truth, built so that no single fixed rule is best.
import { sigmoid } from '../src/core/detector.js';

export const STATES = ['focused', 'drifting', 'procrastinating', 'break'];

const WORK_KNOWN = ['github.com', 'stackoverflow.com', 'docs.google.com', 'overleaf.com', 'arxiv.org', 'colab.research.google.com', 'kaggle.com', 'notion.so'];
const WORK_UNKNOWN = ['huggingface.co', 'wandb.ai', 'leetcode.com', 'jira.example-corp.com', 'canvas.instructure.com', 'pytorch.org', 'outlook.office.com'];
const NEUTRAL = ['mail.google.com', 'calendar.google.com', 'en.wikipedia.org', 'web.whatsapp.com', 'slack.com', 'drive.google.com'];
const DISTRACT_KNOWN = ['youtube.com', 'reddit.com', 'x.com', 'instagram.com', 'netflix.com', 'twitch.tv'];
const DISTRACT_UNKNOWN = ['cricbuzz.com', '9gag.com', 'myanimelist.net', 'chess.com', 'news.ycombinator.com', 'amazon.in', 'flipkart.com', 'quora.com'];

function pick(rng, pool, n) { return rng.shuffle(pool).slice(0, n); }

export function sampleUser(rng, id) {
  const style = rng.weighted(['binge', 'flitter', 'mixed'], [0.35, 0.35, 0.3]);
  const focusStyle = rng.bernoulli(0.5) ? 'deep' : 'research';
  const work = [...pick(rng, WORK_KNOWN, 2 + rng.int(3)), ...pick(rng, WORK_UNKNOWN, 1 + rng.int(3))];
  // Some research-style users watch lectures on a site the default list calls distracting.
  const lectureUser = focusStyle === 'research' && rng.bernoulli(0.35);
  if (lectureUser) work.push('youtube.com');
  const distractKnown = pick(rng, DISTRACT_KNOWN.filter((h) => !(lectureUser && h === 'youtube.com')), 1 + rng.int(2));
  const distract = [...distractKnown, ...pick(rng, DISTRACT_UNKNOWN, 1 + rng.int(3))];
  const neutral = pick(rng, NEUTRAL, 2 + rng.int(3));
  return {
    id, style, focusStyle, lectureUser,
    hosts: { work, neutral, distract },
    h0: rng.uniform(0.02, 0.07),          // focused -> drifting, per minute
    fatigue: rng.uniform(0.3, 1.5),       // hazard grows with time into session
    slump: rng.uniform(0, 0.8),           // afternoon multiplier
    dToP: rng.uniform(0.1, 0.35),
    dToF: rng.uniform(0.08, 0.25),
    pToF: rng.uniform(0.03, 0.1),
    driftRate: rng.uniform(2, 4),
    // Personal response to each intervention (log-odds of getting back on task within 2 min).
    resp: { nudge: rng.normal(0, 1.2), goal: rng.normal(-0.3, 1.2), break: rng.normal(-0.6, 1.2) },
    annoy: { nudge: rng.normal(-2.4, 0.7), goal: rng.normal(-2.0, 0.7), break: rng.normal(-1.7, 0.7) },
    habituation: rng.uniform(0.1, 0.4),
    sessionsPerDay: 2 + rng.int(3),
    sessionLen: rng.choice([25, 50, 50, 90]),
  };
}

export class SimUser {
  constructor(params, rng) {
    this.p = params;
    this.rng = rng;
    this.state = 'focused';
    this.breakLeft = 0;
    this.recharged = 0;
    this.host = null;
    this.prev = null;
    this.episodeStyle = params.style === 'mixed' ? 'binge' : params.style;
  }

  startSession(t) {
    this.state = this.rng.bernoulli(0.85) ? 'focused' : 'drifting';
    this.breakLeft = 0;
    this.recharged = 0;
    this.prev = null;
    this.host = this.rng.choice(this.p.hosts.work);
    return [{ t, host: this.host }];
  }

  hazard(progress, hour) {
    let h = this.p.h0 * (1 + this.p.fatigue * progress);
    if (hour >= 13 && hour < 17) h *= 1 + this.p.slump;
    if (this.recharged > 0) h *= 0.5;
    return Math.min(0.5, h);
  }

  transition(progress, hour) {
    const r = this.rng;
    if (this.recharged > 0) this.recharged--;
    switch (this.state) {
      case 'focused': if (r.bernoulli(this.hazard(progress, hour))) this.state = 'drifting'; break;
      case 'drifting': {
        const u = r.random();
        if (u < this.p.dToP) this.enterProcrastination();
        else if (u < this.p.dToP + this.p.dToF) this.state = 'focused';
        break;
      }
      case 'procrastinating': if (r.bernoulli(this.p.pToF)) this.state = 'focused'; break;
      case 'break':
        this.breakLeft--;
        if (this.breakLeft <= 0) { this.state = 'focused'; this.recharged = 15; }
        break;
    }
  }

  enterProcrastination() {
    this.state = 'procrastinating';
    if (this.p.style === 'mixed') this.episodeStyle = this.rng.bernoulli(0.5) ? 'binge' : 'flitter';
  }

  // Generates the tab events for one minute starting at t.
  minute(t, progress, hour) {
    this.transition(progress, hour);
    const r = this.rng, H = this.p.hosts, ev = [];
    if (this.state === 'break') {
      if (this.host !== null) { ev.push({ t, host: null }); this.host = null; }
      return ev;
    }
    if (this.host === null) { this.host = r.choice(H.work); ev.push({ t: t + r.int(5000), host: this.host }); }

    let lambda, mix;
    if (this.state === 'focused') {
      lambda = this.p.focusStyle === 'deep' ? 0.6 : 2.2;
      mix = this.p.focusStyle === 'deep' ? [0.85, 0.15, 0] : [0.65, 0.35, 0];
    } else if (this.state === 'drifting') {
      lambda = this.p.driftRate; mix = [0.35, 0.35, 0.3];
    } else if (this.episodeStyle === 'binge') {
      lambda = 0.35; mix = [0.04, 0.04, 0.92];
    } else {
      lambda = 4.5; mix = [0.15, 0.2, 0.65];
    }
    const k = r.poisson(lambda);
    const times = Array.from({ length: k }, () => t + 1000 + r.int(58000)).sort((a, b) => a - b);
    for (const tt of times) {
      let next;
      if (this.state === 'procrastinating' && this.episodeStyle === 'flitter' && this.prev && r.bernoulli(0.5)) {
        next = this.prev;
      } else {
        const cat = r.weighted(['work', 'neutral', 'distract'], mix);
        const pool = H[cat];
        // Binge episodes stick to one favourite distraction.
        next = cat === 'distract' && this.state === 'procrastinating' && this.episodeStyle === 'binge' && H.distract.includes(this.host)
          ? this.host : r.choice(pool);
      }
      if (next === this.host) continue;
      this.prev = this.host;
      this.host = next;
      ev.push({ t: tt, host: next });
    }
    // Short interruptions away from the browser (a phone call, someone at the desk).
    if (r.bernoulli(0.04)) {
      const a = t + 2000 + r.int(30000);
      if (!ev.length || a > ev[ev.length - 1].t) { ev.push({ t: a, host: null }); ev.push({ t: a + 10000 + r.int(20000), host: this.host }); }
    }
    return ev;
  }

  offTask() { return this.state === 'drifting' || this.state === 'procrastinating'; }

  // True log-odds of getting back on task within two minutes after an intervention.
  respLogit(arm, ctx) {
    const p = this.p;
    let z = p.resp[arm] - p.habituation * ctx.recentNudges;
    if (arm === 'break') z += 1.8 * ctx.progress + (this.episodeStyle === 'binge' && this.state === 'procrastinating' ? 0.8 : 0);
    if (arm === 'goal') z += 0.8 * (1 - Math.min(1, ctx.progress)) + (this.episodeStyle === 'flitter' ? 0.4 : 0);
    if (arm === 'nudge') z += this.state === 'drifting' ? 0.6 : -0.8;
    return z;
  }
  annoyProb(arm, ctx) {
    return sigmoid(this.p.annoy[arm] + (this.offTask() ? 0 : 2.0) + 0.5 * ctx.recentNudges);
  }

  // Applies an intervention and returns the user's (observable) clicks.
  respond(arm, ctx) {
    const fb = {};
    if (arm === 'wait') return { fb, annoyed: false, refocused: false };
    const r = this.rng;
    const annoyed = r.bernoulli(this.annoyProb(arm, ctx));
    // Every reminder card has a "Not helpful" button; most annoyed users press it.
    if (annoyed && r.bernoulli(0.7)) fb.notHelpful = true;
    let refocused = false;
    if (!this.offTask()) {
      if (!annoyed && r.bernoulli(0.5)) fb.onTask = true;
    } else if (r.bernoulli(sigmoid(this.respLogit(arm, ctx)))) {
      refocused = true;
      if (arm === 'break') { this.state = 'break'; this.breakLeft = 3 + r.int(3); }
      else { this.state = 'focused'; if (r.bernoulli(0.4)) fb.backToWork = true; }
    }
    return { fb, annoyed, refocused };
  }

  // Expected observable reward of each arm right now (used only by the oracle).
  expectedRewards(ctx, costs) {
    const natural = this.state === 'drifting' ? this.p.dToF + (1 - this.p.dToF - this.p.dToP) * this.p.dToF
      : this.state === 'procrastinating' ? 1 - (1 - this.p.pToF) ** 2 : 1;
    const out = {};
    for (const arm of ['wait', 'nudge', 'goal', 'break']) {
      if (arm === 'wait') { out[arm] = natural; continue; }
      const pa = this.annoyProb(arm, ctx);
      const pNot = pa * 0.7;
      if (!this.offTask()) { out[arm] = 1 - costs[arm] - 0.6 * pNot - 0.2 * (1 - pa) * 0.5; continue; }
      const pr = sigmoid(this.respLogit(arm, ctx));
      out[arm] = pr + (1 - pr) * natural - costs[arm] - 0.6 * pNot;
    }
    return out;
  }
}
