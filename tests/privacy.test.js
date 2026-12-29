// Guards the privacy promise in the README: the extension makes no network
// requests and loads no remote code.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const shipped = [...walk(path.join(ROOT, 'src')), ...walk(path.join(ROOT, 'sim'))].filter((f) => /\.(js|html)$/.test(f));

test('no network APIs anywhere in the extension code', () => {
  const banned = [/\bfetch\s*\(/, /XMLHttpRequest/, /WebSocket/, /sendBeacon/, /EventSource/, /importScripts/, /<script[^>]+src=["']https?:/i, /import\s*\(\s*["']https?:/];
  for (const f of shipped) {
    const src = fs.readFileSync(f, 'utf8');
    for (const re of banned) assert.ok(!re.test(src), `${path.relative(ROOT, f)} matches ${re}`);
  }
});

test('manifest blocks remote connections and remote code', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  assert.equal(m.manifest_version, 3);
  const csp = m.content_security_policy.extension_pages;
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /script-src 'self'/);
  assert.ok(!m.permissions.includes('history') && !m.permissions.includes('webRequest'));
});

test('every file the manifest and pages point to exists', () => {
  const m = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
  const refs = [m.background.service_worker, m.action.default_popup, m.options_page, ...Object.values(m.icons), ...m.web_accessible_resources[0].resources];
  for (const r of refs) assert.ok(fs.existsSync(path.join(ROOT, r)), r);
  for (const f of shipped.filter((x) => x.endsWith('.html'))) {
    for (const [, ref] of fs.readFileSync(f, 'utf8').matchAll(/(?:src|href)="([^"#:]+)"/g)) {
      assert.ok(fs.existsSync(path.join(path.dirname(f), ref)), `${path.relative(ROOT, f)} -> ${ref}`);
    }
  }
});
