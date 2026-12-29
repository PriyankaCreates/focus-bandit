// Hostname handling and the starting categories. Only hostnames are ever stored,
// never full URLs, page titles or page content.

export const DEFAULT_DISTRACTING = [
  'youtube.com', 'reddit.com', 'x.com', 'twitter.com', 'instagram.com', 'facebook.com',
  'tiktok.com', 'netflix.com', 'primevideo.com', 'hotstar.com', 'twitch.tv', 'pinterest.com',
];

export const DEFAULT_WORK = [
  'github.com', 'gitlab.com', 'stackoverflow.com', 'docs.google.com', 'overleaf.com',
  'arxiv.org', 'colab.research.google.com', 'kaggle.com', 'notion.so', 'figma.com',
];

export function normalizeHost(url) {
  if (!url) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return u.hostname.toLowerCase().replace(/^www\./, '') || null;
}

export function cleanDomain(input) {
  if (!input) return null;
  let s = String(input).trim().toLowerCase();
  if (!s) return null;
  if (!/^[a-z]+:\/\//.test(s)) s = 'https://' + s;
  const h = normalizeHost(s);
  if (!h || !/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(h)) return null;
  return h;
}

// True when host is the domain itself or one of its subdomains.
export function matchesDomain(host, domain) {
  if (!host || !domain) return false;
  return host === domain || host.endsWith('.' + domain);
}

export function inList(host, list) {
  return list.some((d) => matchesDomain(host, d));
}

export function categorize(host, settings = {}) {
  if (!host) return 'away';
  const work = settings.workSites ?? DEFAULT_WORK;
  const block = settings.blockedSites ?? [];
  const distract = settings.distractingSites ?? DEFAULT_DISTRACTING;
  // The user's own work list wins over the default distracting list
  // (for example a lecture channel on youtube.com added as work).
  if (inList(host, work)) return 'work';
  if (inList(host, block) || inList(host, distract)) return 'distract';
  return 'neutral';
}

export const CATEGORY_PRIOR = { work: 0.1, neutral: 0.35, distract: 0.8, away: 0.2 };
