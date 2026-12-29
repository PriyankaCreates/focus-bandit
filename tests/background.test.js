// Runs the real service worker against a small in-memory stand-in for the
// chrome.* APIs: start a session, drift for a while, click a reminder, stop.
import assert from 'node:assert/strict';
import test from 'node:test';

let now = new Date(2026, 11, 21, 10, 0).getTime();
const realNow = Date.now;
Date.now = () => now;

const store = {};
const L = {};
const rules = [];
const injected = [];
let activeTab = { id: 1, url: 'https://github.com/me/repo', active: true };
const on = (name) => ({ addListener: (f) => { L[name] = f; } });

globalThis.chrome = {
  storage: { local: {
    get: async (keys) => {
      const ks = keys === null ? Object.keys(store) : Array.isArray(keys) ? keys : [keys];
      return Object.fromEntries(ks.filter((k) => k in store).map((k) => [k, structuredClone(store[k])]));
    },
    set: async (o) => { for (const [k, v] of Object.entries(o)) store[k] = structuredClone(v); },
    clear: async () => { for (const k of Object.keys(store)) delete store[k]; },
  } },
  tabs: { onActivated: on('activated'), onUpdated: on('updated'), query: async () => [activeTab], update: async () => {} },
  windows: { onFocusChanged: on('focus'), getLastFocused: async () => ({ id: 1, focused: true }) },
  idle: { setDetectionInterval: () => {}, onStateChanged: on('idle'), queryState: async () => 'active' },
  alarms: { create: async () => {}, clear: async () => {}, onAlarm: on('alarm') },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {} },
  declarativeNetRequest: {
    getDynamicRules: async () => rules.slice(),
    updateDynamicRules: async ({ removeRuleIds, addRules }) => {
      for (const id of removeRuleIds) { const i = rules.findIndex((r) => r.id === id); if (i >= 0) rules.splice(i, 1); }
      rules.push(...addRules);
    },
  },
  runtime: { getURL: (p) => `chrome-extension://test/${p}`, onMessage: on('message'), onStartup: on('startup'), sendMessage: async () => {} },
  scripting: { executeScript: async (o) => { injected.push(o); } },
};

const send = (msg) => new Promise((resolve) => L.message(msg, {}, resolve));

test('a full focus session through the service worker', async () => {
  store.settings = { blockedSites: ['reddit.com'] };
  await import('../src/extension/background.js');

  await send({ type: 'start', minutes: 50, goal: 'write the intro' });
  assert.equal(store.session.active, true);
  assert.equal(rules.length, 1);
  assert.equal(rules[0].condition.requestDomains[0], 'reddit.com');

  const visit = async (url) => { activeTab = { ...activeTab, url }; await L.activated({ tabId: 1 }); };
  const sites = ['https://www.youtube.com/watch?v=1', 'https://x.com/home', 'https://instagram.com/', 'https://cricbuzz.com/live'];
  for (let m = 0; m < 40; m++) {
    // 10 calm minutes on work sites, then 30 minutes of hopping between distractions.
    if (m < 10) { if (m % 4 === 0) await visit(m % 8 ? 'https://docs.google.com/d/1' : 'https://github.com/me/repo'); }
    else for (let k = 0; k < 4; k++) { now += 12000; await visit(sites[(m + k) % sites.length]); }
    now = new Date(2026, 11, 21, 10, m + 1).getTime();
    await L.alarm({ name: 'focus-tick' });
    if (injected.length === 1 && !store.clicked) {
      const id = store.pending.find((d) => d.arm !== 'wait').id;
      await send({ type: 'feedback', id, kind: 'notHelpful' });
      store.clicked = true;
    }
  }
  // Only site names are stored, never paths or queries.
  assert.ok(store.events.every((e) => e.host === null || !/[/?#]/.test(e.host)));
  assert.ok(store.events.some((e) => e.host === 'youtube.com'));
  assert.ok(store.lastTick.p > 0.6, `drift probability ${store.lastTick.p}`);
  assert.ok(injected.length >= 1, 'at least one reminder shown');
  assert.equal(injected[0].target.tabId, 1);
  // Every reminder card offers "Not helpful".
  for (const inj of injected) assert.ok(inj.args[0].buttons.some(([kind]) => kind === 'notHelpful'));

  await send({ type: 'stop' });
  assert.equal(store.session.active, false);
  assert.equal(rules.length, 0);
  const day = store.stats.days['2026-12-21'];
  assert.equal(day.sessionMin, 40);
  assert.ok(day.onTaskMin >= 5 && day.onTaskMin < 25, `on-task minutes ${day.onTaskMin}`);
  const decisions = Object.values(day.arms).reduce((a, [n]) => a + n, 0);
  assert.ok(decisions >= 3);
  assert.equal(store.model.feedbackCount, 1);
  assert.equal(store.model.notHelpfulCount, 1);
  assert.equal(Object.values(day.arms).reduce((a, v) => a + v[2], 0), 1);
  assert.ok(store.model.bandit.n.reduce((a, b) => a + b, 0) === decisions);
  Date.now = realNow;
});
