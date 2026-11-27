import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';

const m = JSON.parse(readFileSync(join(ROOT, 'extension/manifest.json'), 'utf8'));

test('MV3 with minimal permissions', () => {
  assert.equal(m.manifest_version, 3);
  assert.equal(typeof m.name, 'string');
  assert.match(m.version, /^\d+(\.\d+){1,3}$/);
  assert.deepEqual(m.permissions, ['storage']);
  for (const k of ['host_permissions', 'optional_permissions', 'optional_host_permissions', 'background', 'web_accessible_resources', 'externally_connectable', 'commands', 'update_url', 'key']) {
    assert.ok(!(k in m), k + ' must be absent');
  }
});
test('content script matches exactly the three product URL patterns', () => {
  assert.equal(m.content_scripts.length, 1);
  assert.deepEqual([...m.content_scripts[0].matches].sort(), ['https://www.amazon.in/*/dp/*', 'https://www.amazon.in/dp/*', 'https://www.amazon.in/gp/product/*']);
  assert.equal(m.content_scripts[0].all_frames, false);
  assert.deepEqual(m.content_scripts[0].js, ['content.js']);
  for (const x of m.content_scripts[0].exclude_matches) assert.ok(x.startsWith('https://www.amazon.in/'));
});
test('strict extension-page CSP', () => {
  const csp = m.content_security_policy.extension_pages;
  const d = Object.fromEntries(csp.split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const [k, ...v] = s.split(/\s+/); return [k, v]; }));
  assert.ok(!/unsafe-/.test(csp));
  assert.ok(!/(https?:|\*)/.test(csp));
  assert.deepEqual(d['connect-src'], ["'none'"]);
  assert.deepEqual(d['script-src'], ["'self'"]);
  assert.deepEqual(d['object-src'], ["'none'"]);
});
test('every referenced file exists', () => {
  const files = [...m.content_scripts[0].js, m.options_ui.page, m.action.default_popup, ...Object.values(m.icons), ...Object.values(m.action.default_icon)];
  for (const f of files) assert.ok(existsSync(join(ROOT, 'extension', f)), f);
});