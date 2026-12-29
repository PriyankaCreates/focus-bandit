// Thin promise wrappers around chrome.storage.local. All data lives here, on this device.
import { DEFAULT_DISTRACTING, DEFAULT_WORK } from '../core/domains.js';

export const DEFAULT_SETTINGS = {
  blockedSites: [],
  workSites: DEFAULT_WORK,
  distractingSites: DEFAULT_DISTRACTING,
  dailyGoalMin: 180,
  defaultSessionMin: 50,
  remindersOn: true,
};

export async function get(keys) { return chrome.storage.local.get(keys); }
export async function set(obj) { return chrome.storage.local.set(obj); }

export async function getSettings() {
  const { settings } = await get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings ?? {}) };
}
