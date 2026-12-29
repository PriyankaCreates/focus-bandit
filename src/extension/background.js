// Service worker. Watches which site is in focus during a work session, runs the
// shared FocusAgent once a minute, shows reminders, blocks listed sites, and
// learns from the user's clicks. No network requests are made anywhere.
import { FocusAgent, banditPolicy } from '../core/agent.js';
import { emptyStats, pruneStats, recordDecision, recordMinute } from '../core/aggregate.js';
import { LinearThompson } from '../core/bandit.js';
import { Detector } from '../core/detector.js';
import { categorize, normalizeHost } from '../core/domains.js';
import { HostModel } from '../core/hostmodel.js';
import { MODEL_PRIOR } from '../core/model_prior.js';
import { ARMS, DEFAULTS } from '../core/policy.js';
import { Rng, randomSeed } from '../core/rng.js';
import { get, getSettings, set } from './storage.js';

const TICK = 'focus-tick';
const END = 'focus-session-end';
const EVENT_KEEP_MS = 65 * 60000;
const BLOCK_RULE_BASE = 1000;

// Serialise every read-modify-write of storage inside this worker.
let chain = Promise.resolve();
const locked = (fn) => (chain = chain.then(fn, fn));

function freshModel() {
  const b = MODEL_PRIOR.bandit;
  return {
    detector: new Detector(MODEL_PRIOR.detector).toJSON(),
    hostModel: new HostModel().toJSON(),
    bandit: new LinearThompson({ arms: ARMS, dim: b.contextNames.length, kappa: b.kappa, v: b.v, priorMeans: b.priorMeans }).toJSON(),
    agentState: {},
    feedbackCount: 0,
  };
}

async function loadAgent() {
  const [{ model }, settings] = await Promise.all([get('model'), getSettings()]);
  const m = model ?? freshModel();
  const bandit = LinearThompson.fromJSON(m.bandit);
  const agent = new FocusAgent({
    detector: Detector.fromJSON(m.detector),
    hostModel: new HostModel(m.hostModel),
    policy: banditPolicy(bandit),
    settings,
    rng: new Rng(randomSeed()),
    state: m.agentState,
  });
  return { agent, bandit, model: m, settings };
}

async function saveAgent({ agent, bandit, model }) {
  await set({ model: { ...model, detector: agent.detector.toJSON(), hostModel: agent.hostModel.toJSON(), bandit: bandit.toJSON(), agentState: agent.state() } });
}

// ---------- tracking ----------
async function currentHost() {
  const win = await chrome.windows.getLastFocused().catch(() => null);
  if (!win || !win.focused) return null;
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  return tab ? normalizeHost(tab.url) : null;
}

function recordFocus(hostOrNull) {
  return locked(async () => {
    const { session, events = [] } = await get(['session', 'events']);
    if (!session?.active) return;
    const now = Date.now();
    const last = events[events.length - 1];
    if (last && last.host === hostOrNull) return;
    events.push({ t: now, host: hostOrNull });
    while (events.length && now - events[0].t > EVENT_KEEP_MS) events.shift();
    await set({ events });
  });
}

async function refreshFocus() {
  const state = await chrome.idle.queryState(60).catch(() => 'active');
  await recordFocus(state === 'active' ? await currentHost() : null);
}

chrome.tabs.onActivated.addListener(refreshFocus);
chrome.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.url && tab.active) refreshFocus(); });
chrome.windows.onFocusChanged.addListener(refreshFocus);
chrome.idle.setDetectionInterval(60);
chrome.idle.onStateChanged.addListener(refreshFocus);

// ---------- sessions ----------
async function startSession({ minutes, goal }) {
  const now = Date.now();
  const session = { active: true, start: now, end: now + minutes * 60000, goal: (goal ?? '').slice(0, 140) };
  await set({ session, events: [], pending: [] });
  await refreshFocus();
  await chrome.alarms.create(TICK, { periodInMinutes: 1 });
  await chrome.alarms.create(END, { when: session.end });
  await applyBlockRules(true);
  await chrome.action.setBadgeBackgroundColor({ color: '#257de0' });
  await chrome.action.setBadgeText({ text: 'ON' });
  return session;
}

async function stopSession() {
  await chrome.alarms.clear(TICK);
  await chrome.alarms.clear(END);
  await applyBlockRules(false);
  await chrome.action.setBadgeText({ text: '' });
  await locked(async () => {
    const { session, pending = [], events = [] } = await get(['session', 'pending', 'events']);
    if (!session?.active) return;
    // Resolve anything still waiting on its outcome with the data we have.
    if (pending.length) {
      const ctx = await loadAgent();
      const { stats = emptyStats() } = await get('stats');
      for (const dec of pending) { const out = ctx.agent.resolve(dec, events, session); recordDecision(stats, dec.t, dec.arm, out.success, dec.feedback.notHelpful); }
      await saveAgent(ctx);
      await set({ stats });
    }
    await set({ session: { ...session, active: false, endedAt: Date.now() }, pending: [], events: [] });
  });
}

async function applyBlockRules(on) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  const removeRuleIds = existing.map((r) => r.id).filter((id) => id >= BLOCK_RULE_BASE);
  const addRules = [];
  if (on) {
    const settings = await getSettings();
    settings.blockedSites.forEach((site, i) => {
      addRules.push({
        id: BLOCK_RULE_BASE + i,
        priority: 1,
        action: { type: 'redirect', redirect: { url: chrome.runtime.getURL(`src/extension/blocked.html?site=${encodeURIComponent(site)}`) } },
        condition: { requestDomains: [site], resourceTypes: ['main_frame'] },
      });
    });
  }
  await chrome.declarativeNetRequest.updateDynamicRules({ removeRuleIds, addRules });
}

// ---------- the once-a-minute loop ----------
async function tick() {
  let toShow = null;
  await locked(async () => {
    const { session, events = [], pending = [], stats: s } = await get(['session', 'events', 'pending', 'stats']);
    if (!session?.active) return;
    const now = Date.now();
    if (now >= session.end) return;
    const stats = s ?? emptyStats();
    const ctx = await loadAgent();
    const { agent, settings } = ctx;

    // Outcomes first, so the bandit has learned before it decides again.
    const still = [];
    for (const dec of pending) {
      if (now >= dec.t + DEFAULTS.outcomeMs) {
        const out = agent.resolve(dec, events, session);
        recordDecision(stats, dec.t, dec.arm, out.success, dec.feedback.notHelpful);
      } else still.push(dec);
    }

    const res = agent.tick(now, events, session);
    recordMinute(stats, now, res);
    if (res.decision) {
      if (!settings.remindersOn && res.decision.arm !== 'wait') {
        // Reminders are switched off: keep tracking, take no action.
        agent.nudgeTimes.pop();
      } else {
        const dec = { ...res.decision, id: `${now}` };
        still.push(dec);
        if (dec.arm !== 'wait') toShow = { dec, session };
      }
    }
    pruneStats(stats, now);
    await saveAgent(ctx);
    await set({ pending: still, stats, lastTick: { t: now, p: res.p } });
  });
  if (toShow) await showReminder(toShow.dec, toShow.session);
}

async function showReminder(dec, session) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const minsLeft = Math.max(1, Math.round((session.end - Date.now()) / 60000));
  const minsIn = Math.round((Date.now() - session.start) / 60000);
  const copy = {
    nudge: { text: `Still on track? ${minsLeft} min left in this focus session.`, buttons: [['backToWork', 'Back to work'], ['onTask', "I'm on task"], ['notHelpful', 'Not helpful']] },
    goal: { text: session.goal ? `Your goal for this session: "${session.goal}". ${minsLeft} min to go.` : `You set ${minsLeft} more minutes for focused work. Pick one thing to finish.`, buttons: [['backToWork', 'Back to it'], ['onTask', "I'm on task"], ['notHelpful', 'Not helpful']] },
    break: { text: `${minsIn} minutes in. A 5-minute break away from the screen, then back?`, buttons: [['break', 'Taking a break'], ['onTask', "I'm on task"], ['notHelpful', 'Not helpful']] },
  }[dec.arm];
  if (!tab?.id || !/^https?:/.test(tab.url ?? '')) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: injectToast, args: [{ id: dec.id, ...copy }] });
  } catch { /* some pages (Chrome Web Store, PDFs) do not allow scripts; skip quietly */ }
}

// Runs inside the page. It only adds a small reminder; it reads nothing from the page.
function injectToast(payload) {
  const old = document.getElementById('focus-bandit-toast');
  if (old) old.remove();
  const host = document.createElement('div');
  host.id = 'focus-bandit-toast';
  host.style.cssText = 'position:fixed;right:20px;bottom:20px;z-index:2147483647;';
  const root = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = `
    .t{font:14px/1.4 system-ui,sans-serif;background:#191919;color:#efefef;border-radius:12px;padding:14px 16px;max-width:320px;box-shadow:0 6px 24px rgba(0,0,0,.25);opacity:0;transform:translateY(8px);transition:all .25s}
    .t.in{opacity:1;transform:none}.row{display:flex;gap:8px;margin-top:10px;flex-wrap:wrap}
    button{font:inherit;font-size:13px;border:0;border-radius:8px;padding:6px 10px;cursor:pointer;background:#333;color:#efefef}
    button.p{background:#338ced;color:#fff}`;
  const box = document.createElement('div');
  box.className = 't';
  const p = document.createElement('div');
  p.textContent = payload.text;
  const row = document.createElement('div');
  row.className = 'row';
  let done = false;
  const close = (kind) => {
    if (done) return; done = true;
    if (kind) chrome.runtime.sendMessage({ type: 'feedback', id: payload.id, kind });
    box.classList.remove('in'); setTimeout(() => host.remove(), 300);
  };
  payload.buttons.forEach(([kind, label], i) => {
    const b = document.createElement('button');
    b.textContent = label; if (i === 0) b.className = 'p';
    b.addEventListener('click', () => close(kind));
    row.appendChild(b);
  });
  box.append(p, row);
  root.append(style, box);
  document.documentElement.appendChild(host);
  requestAnimationFrame(() => box.classList.add('in'));
  setTimeout(() => close(null), 25000);
}

async function onFeedback({ id, kind }) {
  await locked(async () => {
    const { pending = [], model } = await get(['pending', 'model']);
    const dec = pending.find((d) => d.id === id);
    if (!dec) return;
    if (kind === 'onTask') dec.feedback.onTask = true;
    else if (kind === 'notHelpful') dec.feedback.notHelpful = true;
    else dec.feedback.backToWork = true; // "Back to work" or "Taking a break"
    const m = model ? { ...model, feedbackCount: (model.feedbackCount ?? 0) + 1, notHelpfulCount: (model.notHelpfulCount ?? 0) + (kind === 'notHelpful' ? 1 : 0) } : model;
    await set({ pending, model: m });
  });
  if (kind === 'backToWork') await jumpToWorkTab();
}

async function jumpToWorkTab() {
  const settings = await getSettings();
  const tabs = await chrome.tabs.query({ lastFocusedWindow: true });
  const work = tabs.filter((t) => categorize(normalizeHost(t.url), settings) === 'work').sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  if (work[0]) await chrome.tabs.update(work[0].id, { active: true });
}

chrome.alarms.onAlarm.addListener((a) => (a.name === TICK ? tick() : a.name === END ? stopSession() : undefined));

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    switch (msg.type) {
      case 'start': return startSession(msg);
      case 'stop': return stopSession();
      case 'feedback': return onFeedback(msg);
      case 'settingsChanged': { const { session } = await get('session'); if (session?.active) await applyBlockRules(true); return true; }
      case 'resetModel': return set({ model: freshModel() });
      case 'deleteAll': await stopSession(); await chrome.storage.local.clear(); return true;
      default: return null;
    }
  })().then(reply, (e) => reply({ error: String(e) }));
  return true;
});

chrome.runtime.onStartup.addListener(async () => {
  const { session } = await get('session');
  if (session?.active && Date.now() >= session.end) await stopSession();
});
