import { get } from './storage.js';

const site = new URLSearchParams(location.search).get('site') ?? 'This site';
document.getElementById('title').textContent = `${site} is paused`;
const { session } = await get('session');
if (session?.active) {
  const left = Math.max(1, Math.round((session.end - Date.now()) / 60000));
  document.getElementById('msg').textContent = `It's on your block list for focus sessions. ${left} minutes to go, and it unblocks when the session ends.`;
  if (session.goal) document.getElementById('goal').textContent = `Your goal: ${session.goal}`;
}
document.getElementById('back').addEventListener('click', () => history.length > 1 ? history.back() : window.close());
