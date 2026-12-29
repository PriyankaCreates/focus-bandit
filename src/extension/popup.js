import { dayKey } from '../core/aggregate.js';
import { get, getSettings } from './storage.js';

const $ = (id) => document.getElementById(id);

async function render() {
  const { session, stats } = await get(['session', 'stats']);
  const active = session?.active && Date.now() < session.end;
  $('idle').hidden = active; $('active').hidden = !active;
  if (!active) {
    const s = await getSettings();
    $('mins').value = String(s.defaultSessionMin);
    return;
  }
  $('goalText').textContent = session.goal ? `Goal: ${session.goal}` : 'Focus session';
  const left = Math.max(0, Math.round((session.end - Date.now()) / 60000));
  $('left').textContent = `${left} min`;
  const d = stats?.days?.[dayKey(Date.now())];
  if (d && d.sessionMin) {
    const pct = Math.round((100 * d.onTaskMin) / d.sessionMin);
    $('focusBar').style.width = `${pct}%`;
    $('focusText').textContent = `${pct}% of today's session time on task (${Math.round(d.onTaskMin)} of ${d.sessionMin} min)`;
  } else {
    $('focusText').textContent = 'Your first reading comes after a few minutes.';
  }
}

$('start').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'start', minutes: Number($('mins').value), goal: $('goal').value.trim() });
  render();
});
$('stop').addEventListener('click', async () => { await chrome.runtime.sendMessage({ type: 'stop' }); render(); });
render();
setInterval(render, 15000);
