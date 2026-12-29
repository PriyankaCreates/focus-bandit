import { cleanDomain } from '../core/domains.js';
import { get, getSettings, set } from './storage.js';

const $ = (id) => document.getElementById(id);
const lines = (s) => [...new Set(s.split(/[\s,]+/).map(cleanDomain).filter(Boolean))];

async function load() {
  const s = await getSettings();
  $('blocked').value = s.blockedSites.join('\n');
  $('work').value = s.workSites.join('\n');
  $('distract').value = s.distractingSites.join('\n');
  $('goalMin').value = s.dailyGoalMin;
  $('sessionMin').value = String(s.defaultSessionMin);
  $('reminders').checked = s.remindersOn;
  const { model } = await get('model');
  const n = model?.bandit?.n?.reduce((a, b) => a + b, 0) ?? 0;
  $('modelInfo').textContent = model
    ? `The model has made ${n} decisions and learned from ${model.feedbackCount ?? 0} of your clicks so far (${model.notHelpfulCount ?? 0} reminders marked "Not helpful").`
    : 'The model starts from its built-in prior and adapts once you run focus sessions.';
}

$('save').addEventListener('click', async () => {
  const settings = {
    ...(await getSettings()),
    blockedSites: lines($('blocked').value),
    workSites: lines($('work').value),
    distractingSites: lines($('distract').value),
    dailyGoalMin: Math.max(15, Number($('goalMin').value) || 180),
    defaultSessionMin: Number($('sessionMin').value),
    remindersOn: $('reminders').checked,
  };
  await set({ settings });
  await chrome.runtime.sendMessage({ type: 'settingsChanged' });
  $('saved').hidden = false; setTimeout(() => ($('saved').hidden = true), 1500);
  load();
});

$('export').addEventListener('click', async () => {
  const data = await chrome.storage.local.get(null);
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = 'focus-bandit-data.json'; a.click();
});
$('reset').addEventListener('click', async () => {
  if (!confirm('Reset what the model has learned about you? Your history and settings stay.')) return;
  await chrome.runtime.sendMessage({ type: 'resetModel' }); load();
});
$('wipe').addEventListener('click', async () => {
  if (!confirm('Delete all Focus Bandit data on this device, including history, settings and the learned model?')) return;
  await chrome.runtime.sendMessage({ type: 'deleteAll' }); load();
});
load();
