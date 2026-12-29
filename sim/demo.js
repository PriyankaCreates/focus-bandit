// Builds a few weeks of dashboard data from one simulated user running the
// shipped model. Used by the dashboard's "demo data" switch and for the README
// preview. It is simulated data and is labelled as such wherever it is shown.
import { banditPolicy } from '../src/core/agent.js';
import { emptyStats } from '../src/core/aggregate.js';
import { LinearThompson } from '../src/core/bandit.js';
import { Detector } from '../src/core/detector.js';
import { HostModel } from '../src/core/hostmodel.js';
import { MODEL_PRIOR } from '../src/core/model_prior.js';
import { ARMS } from '../src/core/policy.js';
import { Rng } from '../src/core/rng.js';
import { runUser } from './engine.js';
import { sampleUser } from './users.js';

export function demoData(endT = Date.now(), days = 35, userId = 424242) {
  const end = new Date(endT);
  const startDate = [end.getFullYear(), end.getMonth(), end.getDate() - days + 1];
  const params = sampleUser(new Rng(userId), userId);
  params.sessionsPerDay = 3;
  const stats = emptyStats();
  let bandit;
  const res = runUser(params, () => {
    const b = MODEL_PRIOR.bandit;
    bandit = new LinearThompson({ arms: ARMS, dim: b.contextNames.length, kappa: b.kappa, v: b.v, priorMeans: b.priorMeans });
    return { detector: new Detector(MODEL_PRIOR.detector), hostModel: new HostModel(), policy: banditPolicy(bandit) };
  }, { days, seed: userId, stats, startDate });
  const notHelpfulCount = res.perDay.reduce((a, d) => a + d.notHelpful, 0);
  return { stats, model: { bandit: bandit.toJSON(), feedbackCount: res.agent.detector.nUpdates + notHelpfulCount, notHelpfulCount }, demo: true };
}
