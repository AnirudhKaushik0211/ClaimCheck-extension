import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';
import { isProductPage } from '../src/urls.mjs';
import { URL_TABLE } from './url-table.mjs';
const m = JSON.parse(readFileSync(join(ROOT, 'extension/manifest.json'), 'utf8'));
test('MV3 with the documented permissions only', () => {
  assert.equal(m.manifest_version, 3);
  assert.equal(typeof m.name, 'string');
  assert.equal(m.version, '0.3.0');
  assert.deepEqual(m.permissions, ['storage', 'offscreen']);
  assert.deepEqual(m.host_permissions, ['https://m.media-amazon.com/images/*']);
  assert.deepEqual(m.background, { service_worker: 'background.js' });
  for (const k of ['optional_permissions', 'optional_host_permissions', 'web_accessible_resources', 'externally_connectable', 'commands', 'update_url', 'key']) {
    assert.ok(!(k in m), k + ' must be absent');
  }
});
test('content script matches the three Amazon.in hosts and excludes non-product paths', () => {
  assert.equal(m.content_scripts.length, 1);
  const cs = m.content_scripts[0];
  assert.deepEqual([...cs.matches].sort(), ['https://amazon.in/*', 'https://m.amazon.in/*', 'https://www.amazon.in/*']);
  assert.equal(cs.all_frames, false);
  assert.deepEqual(cs.js, ['content.js']);
  for (const x of cs.exclude_matches) assert.match(x, /^https:\/\/(?:www\.|m\.)?amazon\.in\//);
  for (const p of ['/gp/cart/*', '/gp/buy/*', '/ap/*', '/s?*', '/*/checkout/*', '/hz/wishlist/*']) {
    for (const h of ['www.amazon.in', 'amazon.in', 'm.amazon.in']) assert.ok(cs.exclude_matches.includes('https://' + h + p), h + p);
  }
});
const toRegExp = (pattern) => {
  const [, scheme, host, path] = /^(\w+):\/\/([^/]+)(\/.*)$/.exec(pattern);
  const esc = (s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${scheme}://${esc(host)}${esc(path)}$`);
};
const injected = (url) => {
  const u = new URL(url);
  const target = u.origin + u.pathname + u.search;
  const cs = m.content_scripts[0];
  return cs.matches.some((p) => toRegExp(p).test(target)) && !cs.exclude_matches.some((p) => toRegExp(p).test(target));
};
test('manifest patterns and the in-script guard agree on the URL table', () => {
  for (const [url, expected] of URL_TABLE) {
    const u = new URL(url);
    const guard = isProductPage(u.hostname, u.pathname, u.search);
    assert.equal(guard, expected, 'guard: ' + url);
    if (expected) assert.ok(injected(url), 'manifest must inject on ' + url);
    if (!injected(url)) assert.equal(guard, false, 'manifest excludes but guard accepts: ' + url);
  }
});
test('strict extension-page CSP', () => {
  const csp = m.content_security_policy.extension_pages;
  const d = Object.fromEntries(csp.split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const [k, ...v] = s.split(/\s+/); return [k, v]; }));
  assert.ok(!/unsafe-(?!.*wasm)/.test(csp.replace("'wasm-unsafe-eval'", '')));
  assert.ok(!/\*/.test(csp));
  assert.deepEqual(d['connect-src'], ["'self'", 'https://m.media-amazon.com/images/']);
  assert.deepEqual(d['script-src'], ["'self'", "'wasm-unsafe-eval'"]);
  assert.deepEqual(d['worker-src'], ["'self'"]);
  assert.deepEqual(d['object-src'], ["'none'"]);
  assert.deepEqual(d['default-src'], ["'none'"]);
  const hosts = csp.match(/https?:\/\/[^\s;]+/g);
  assert.deepEqual(hosts, ['https://m.media-amazon.com/images/']);
});
test('every referenced file exists', () => {
  const files = [...m.content_scripts[0].js, m.options_ui.page, m.action.default_popup, m.background.service_worker, 'offscreen.html', ...Object.values(m.icons), ...Object.values(m.action.default_icon)];
  for (const f of files) assert.ok(existsSync(join(ROOT, 'extension', f)), f);
});
