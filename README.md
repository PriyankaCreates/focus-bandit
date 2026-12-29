# Ulysses

*In Homer's Odyssey, Ulysses (Odysseus) had his crew tie him to the mast so he could sail past the Sirens without steering toward their song. This Chrome extension does the same for the sites that pull you off task.*

![Tests](https://img.shields.io/badge/tests-20%20passing-brightgreen) ![Manifest](https://img.shields.io/badge/Chrome-Manifest%20V3-blue) ![Privacy](https://img.shields.io/badge/network%20requests-none-brightgreen) ![License](https://img.shields.io/badge/license-MIT-lightgrey)

**A Chrome extension that notices when you drift off task from how you switch tabs, nudges you back during work sessions, blocks the sites you choose, and learns on your own device which kind of nudge actually works for you. No accounts, no servers, no network requests.**

![On 200 held-out simulated users, the on-device bandit gets the same focus as always-on reminders with about half the annoying ones.](figures/headline.png)

## Headline findings

All numbers are from an offline study on simulated users (there is no real user data in this repo); see [How it was evaluated](#how-it-was-evaluated) and [Limitations](#limitations).

1. **Tab-switching alone is a weak drift signal; a small learned detector is much better.** A rule on tab-switch rate ranks off-task minutes at AUROC 0.64, and "time on block-list sites" at 0.76. A logistic-regression detector over eleven window features (switch rate, ping-pong between two sites, dwell times, time since the last work site, a learned per-site score and more) reaches **0.87**. It is worst for the users the rules get most wrong: people who procrastinate by sitting quietly on one video site (switch-rate rule: 0.35, detector: 0.85).
2. **The bandit matches always-on reminders on focus with about half the annoyance.** Compared with showing a subtle nudge every time the detector fires, the contextual bandit gives **+0.6 focused minutes per session hour** (95% CI +0.1 to +1.0), **45% fewer reminders** (2.3 vs 4.1 per hour) and **54% fewer reminders the user found annoying** (0.67 vs 1.46 per hour). Against no reminders at all it adds **+5.4 focused minutes per hour** (38.1 to 43.5).
3. **No single fixed reminder wins, and the bandit is not the best at everything.** Always showing the goal reminder gives the most focus of any deployable policy (44.7 min/hour) but annoys 2.4 times as often as the bandit. An oracle that sees the user's hidden state gets 46.2 min/hour at 0.40 annoyances/hour, so there is room left: most of the gap is the detector's mistakes (24% of the bandit's reminders hit a user who was actually on task).
4. **Learning on-device works, and a population prior helps early.** Each user's bandit improves its observed reward per decision steadily over 20 days. Starting from a prior fitted on simulated training users beats a cold start (+0.036 reward per decision, 95% CI +0.021 to +0.050). Personalising the detector from about ten clicks over ten days nudges AUROC from 0.870 to 0.879 and cuts false alarms at the shipped threshold from 7.1% to 5.9% of on-task minutes.

## What it does

![Dashboard preview, drawn by the extension's own chart code from five weeks of simulated demo data.](figures/dashboard_preview.png)

*Dashboard preview, drawn by the extension's own chart code from five weeks of simulated demo data (the dashboard has a "Show demo data" switch that generates the same thing in your browser).*

- **Focus sessions.** Start a 25, 50 or 90-minute session from the toolbar popup, with an optional goal ("finish section 3").
- **Drift detection.** Once a minute during a session, the detector scores the last five minutes of tab activity.
- **Reminders that adapt.** When it thinks you have drifted, the bandit chooses between holding off, a subtle nudge, a goal reminder and a break suggestion. Reminders are small cards in the corner of the page with one-click answers: *Back to work* (jumps to your most recent work tab), *I'm on task* and *Not helpful*. Every reminder type has a *Not helpful* button, and that click goes straight into the bandit's reward.
- **Blocking.** Sites on your block list redirect to a calm "paused" page during sessions and unblock when the session ends.
- **Dashboard.** Focus score and productivity score per day with 7-day averages, focused hours per week, a weekday-by-hour heatmap of when you focus best, the sites your drift goes to, which reminders bring you back, and what the model currently prefers in a few typical situations. Every chart has a "Show data" table and hover tooltips, and it follows your light or dark theme.

**Focus score** = share of session minutes on task, where each minute counts as 1 minus the detector's drift probability (summing probabilities keeps totals unbiased when the detector is unsure). **Productivity score** = on-task minutes against your daily goal (default 180), capped at 100.

## Install (load unpacked)

1. Download or clone this repo.
2. Open `chrome://extensions`, switch on **Developer mode** (top right).
3. Click **Load unpacked** and pick the repo folder (the one with `manifest.json`).
4. Pin Ulysses, open **Settings** to add your block list and work sites, and start a session from the popup.

No build step and no dependencies: the extension is plain ES modules. Chrome 116 or later.

## How it works

```
tab events ──► 5-minute window features ──► drift detector (logistic regression) ──► p(drift)
 (site name +                 │                     ▲                                     │
  timestamp only)             │      clicks: "I'm on task" / "Back to work"               │ p ≥ 0.6, no reminder
                              ▼                     │                                     ▼ in the last 3 min
                       per-site model  ◄────────────┤                        contextual bandit (Thompson sampling)
                       (what you drift to)          │                         hold off | nudge | goal | break
                                                    │                                     │
                                   reward 2 min later: back on work sites? ◄──────────────┘
                                   minus a small cost per interruption and a penalty for "Not helpful"
```

**Drift detector.** Logistic regression on eleven features of the last five minutes: tab switches per minute, distinct sites, time share on listed distracting sites, time share weighted by the learned per-site score, share of switches that land on distracting sites, log mean dwell, share of very short visits (under 15 s), A-B-A ping-pong per minute, time away from the browser, minutes since the last work site, and progress through the session. It ships with weights fitted on simulated training users and then takes small SGD steps on your explicit clicks, with an L2 pull back to the shipped weights so a handful of clicks cannot wreck it. It deliberately ignores the weaker "the nudge worked" signal: those labels are one-sided and in testing they slowly taught the detector to see drift everywhere.

**Per-site model.** A Beta-style estimate per site of how often it is part of an off-task stretch, starting from its category (work, neutral, distracting). It learns distracting sites that are on no list (a cricket score site, a chess site) and unlearns default ones you really work on (lecture videos on YouTube).

**Bandit.** Linear Thompson sampling, one Bayesian linear regression per action over an 8-number context: drift probability, reminders in the last 30 minutes, session progress, afternoon or not, how long the drift has lasted, switching rate and an interaction term. Reward is what the extension can observe two minutes later: 1 if the second minute after the decision was mostly on work-like sites with few switches (or, for a break suggestion, away from the browser), minus a cost of 0.05 to 0.15 per reminder type, minus 0.6 for "Not helpful" and 0.2 for "I'm on task". "Hold off" is an action too, so the bandit learns when to stay quiet. It starts from a population prior fitted on simulated training users. This is the one-step (bandit) form of reinforcement learning: each decision is scored on its own short-term outcome.

**One codebase for the extension and the study.** The service worker and the simulator both drive the same `FocusAgent` class (`src/core/agent.js`), and the dashboard and the README figures are drawn by the same chart code (`src/core/charts.js`). The numbers above come from the code that ships.

## Privacy

- Stores only **site names** (like `reddit.com`) with timestamps, and only **during focus sessions**. Never full addresses, page titles, page content, keystrokes or browsing history outside sessions.
- Raw tab events are kept for 65 minutes; after that only daily totals remain (minutes per day and hour, minutes per drifting site, reminder counts), for 180 days.
- **Nothing leaves your device.** There is no `fetch`, no analytics and no remote code. The manifest's content security policy sets `connect-src 'none'`, and `tests/privacy.test.js` fails the build if any network API appears in the code.
- Settings has **Export my data**, **Reset what the model learned** and **Delete all data**.
- Why `<all_urls>` host access: Chrome requires it to show the reminder card on the page you are on and to redirect blocked sites to the extension's paused page. The only code injected into pages is `injectToast` in `background.js`, which adds the card and reads nothing from the page.

## How it was evaluated

There is no real user data here, so the study uses a simulator with known ground truth (`sim/users.js`). Each synthetic user has a hidden state per minute (focused, drifting, procrastinating, on a break) and generates tab events from it, with:

- **Different ways of drifting:** binge (long quiet stretches on one distracting site), flitter (rapid switching, ping-pong between sites) or a mix.
- **Different ways of working:** deep (few switches) or research-style (many tabs while focused); some research users watch lectures on a site the default list calls distracting.
- **Personal sites:** work tools and distractions that are on no default list.
- **Personal responses to each reminder type,** which also depend on context (break suggestions work better late in a session, goal reminders early), **habituation** to repeated reminders, and a chance of being annoyed (much higher when the user was actually on task).

The extension's code only ever sees tab events and clicks. Scores use the hidden state.

**Protocol.** 300 training users fit the shipped detector (10 days each, about 181k scored windows) and the bandit prior (10 days of uniformly random reminders). 200 different held-out users are then run for 20 working days (two to four 25 to 90-minute sessions a day, fewer at weekends) under each policy, each starting from the shipped prior and learning on its own. Intervals are 95% confidence intervals across users; differences are paired by user.

### Drift detection (held-out users, days 11 to 20)

| Detector | AUROC | Average precision |
|---|---|---|
| Tab-switch rate (rule) | 0.642 | 0.659 |
| Time on block-list sites (rule) | 0.755 | 0.680 |
| Logistic regression, shipped prior | 0.870 | 0.828 |
| Same, personalised from the user's clicks in days 1 to 10 | **0.879** | **0.838** |

At the shipped threshold (0.6) the personalised detector flags 59% of off-task minutes with 87% precision. By subgroup (shipped prior / personalised): binge-style procrastinators 0.854 / 0.862 (switch-rate rule: 0.351); lecture-video users 0.866 / 0.872 (block-list rule: 0.603).

![ROC curves](figures/detector_roc.png)

### Reminder policies (200 held-out users, 20 days)

| Policy | Focused min per session hour | Reminders per hour | Annoyed per hour | Reminders when actually on task |
|---|---|---|---|---|
| Never remind | 38.1 (37.3 to 38.9) | 0 | 0 | – |
| Always subtle nudge | 43.0 (42.2 to 43.7) | 4.13 | 1.46 | 23% |
| Always goal reminder | 44.7 (44.0 to 45.4) | 3.85 | 1.61 | 27% |
| Always break suggestion | 43.8 (43.2 to 44.4) | 2.99 | 1.27 | 28% |
| Random reminder | 43.6 (43.0 to 44.3) | 2.97 | 1.03 | 26% |
| Epsilon-greedy, no context | 42.2 (41.4 to 42.9) | 1.64 | 0.53 | 28% |
| Contextual bandit, cold start | 43.5 (42.9 to 44.1) | 2.39 | 0.74 | 25% |
| **Contextual bandit, shipped prior** | **43.5 (42.9 to 44.1)** | **2.26** | **0.67** | 24% |
| Oracle (sees the hidden state) | 46.2 (45.6 to 46.7) | 2.28 | 0.40 | 0% |

"Annoyed" counts reminders the simulated user found annoying, whether or not they clicked "Not helpful". Full results, per-day learning curves and per-style breakdowns: [`results/policy.json`](results/policy.json), [`results/detector.json`](results/detector.json).

![Learning curve](figures/learning_curve.png)

## Limitations

- **Simulated users, not people.** The simulator is built so that no fixed rule is best and the right reminder depends on the person and the moment, which is the situation a bandit is meant for. Real behaviour will differ, and the effect sizes here say how well the method copes with that kind of world, not how much it will help you. The next step is a small opt-in pilot with real sessions, logging only what the dashboard already keeps.
- **The reward is a proxy.** "Back on work-like sites two minutes later" misses reading on paper, thinking away from the screen and work on sites the model has not learned. A reminder's effect beyond two minutes is not credited.
- **The bandit is myopic.** It optimises each decision's short-term outcome, not focus over the whole session. A full RL formulation (for example, with session-level returns) is future work.
- **"Annoyance" is observed only when you say so.** Every reminder card has a *Not helpful* button, the click is the largest penalty in the bandit's reward, and the dashboard shows how often you mark each reminder type as not helpful. A reminder you find annoying but just ignore is still invisible; in the simulation about 30% of annoyance is silent like this.
- **Detector labels come from clicks.** *Not helpful* says the reminder was unwelcome, not whether you were on task, so it trains the bandit but not the drift detector. Users who never click leave the detector at its shipped weights.
- **The dashboard preview is drawn from simulated data** by the extension's own chart code, not a screenshot of a real profile.

## Repository layout

```
manifest.json               Manifest V3
src/core/                   shared by the extension and the simulator
  agent.js                  once-a-minute decision loop (FocusAgent)
  features.js               tab events -> window features
  detector.js               logistic regression, online updates, Newton fit
  hostmodel.js              learned per-site drift score
  bandit.js                 linear Thompson sampling, population prior fit
  policy.js                 actions, context vector, observed reward
  aggregate.js              daily roll-ups for the dashboard
  charts.js                 dependency-free SVG charts
  model_prior.js            shipped weights (generated by sim/evaluate.js)
src/extension/              service worker, popup, settings, dashboard, block page
sim/                        simulated users, engine, evaluation, figures, demo data
results/                    detector.json, policy.json
figures/                    README figures (PNG and SVG)
tests/                      unit tests, a full session through the service worker with mocked chrome.* APIs, privacy checks
```

## Reproduce

Node 20 or later, no dependencies.

```bash
npm test                 # unit tests and the service-worker session test
npm run evaluate         # retrain the shipped prior and rerun the study (a few minutes)
npm run figures          # redraw figures (PNG export needs the optional @resvg/resvg-js package)
```

## References

- Agrawal, S. and Goyal, N. (2013). Thompson sampling for contextual bandits with linear payoffs. *ICML 2013*.
- Li, L., Chu, W., Langford, J. and Schapire, R. E. (2010). A contextual-bandit approach to personalized news article recommendation. *WWW 2010*.
- Russo, D. et al. (2018). A tutorial on Thompson sampling. *Foundations and Trends in Machine Learning* 11(1).
- Liao, P., Greenewald, K., Klasnja, P. and Murphy, S. (2020). Personalized HeartSteps: a reinforcement learning algorithm for optimizing physical activity. *Proc. ACM IMWUT* 4(1).
- Mark, G., Gudith, D. and Klocke, U. (2008). The cost of interrupted work: more speed and stress. *CHI 2008*.

## License

MIT
