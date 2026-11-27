import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './helpers.mjs';
import { BANNED, BANNED_ALLOWED_IN } from '../scripts/build.mjs';
const BUNDLES = ['content.js', 'options.js', 'popup.js', 'background.js', 'offscreen.js'];
const count = (code, tok) => code.split(tok).length - 1;
test('build into a temp dir succeeds; banned tokens appear only where allowed; no imports or exports', () => {
  const out = mkdtempSync(join(tmpdir(), 'cc-build-'));
  try {
    execFileSync(process.execPath, [join(ROOT, 'scripts/build.mjs'), '--out', out]);
    assert.deepEqual(readdirSync(out).sort(), [...BUNDLES].sort());
    for (const f of BUNDLES) {
      const code = readFileSync(join(out, f), 'utf8');
      for (const tok of BANNED) {
        const allowed = f === 'offscreen.js' && (BANNED_ALLOWED_IN[tok] || []).length > 0;
        if (allowed) assert.equal(count(code, tok), 1, `${f} must contain ${tok} exactly once`);
        else assert.ok(!code.includes(tok), `${f} contains ${tok}`);
      }
      assert.ok(!/^(?:import|export)\s/m.test(code), f + ' has import/export');
      assert.doesNotThrow(() => new vm.Script(code, { filename: f }), f + ' must parse as a classic script');
      assert.equal(code, readFileSync(join(ROOT, 'extension', f), 'utf8'), f + ' in extension/ is stale: run npm run build');
    }
  } finally { rmSync(out, { recursive: true, force: true }); }
});
test('network access exists only in the image loader module', () => {
  assert.deepEqual(BANNED_ALLOWED_IN, { 'fetch(': ['ocr-image-loader'] });
  for (const f of readdirSync(join(ROOT, 'src')).filter((x) => x.endsWith('.mjs') && x !== 'ocr-image-loader.mjs')) {
    if (f === 'vendor') continue;
    assert.ok(!readFileSync(join(ROOT, 'src', f), 'utf8').includes('fetch('), f);
  }
});
test('extension/ contains only the expected files', () => {
  const top = readdirSync(join(ROOT, 'extension')).sort();
  assert.deepEqual(top, ['background.js', 'content.js', 'icons', 'manifest.json', 'offscreen.html', 'offscreen.js', 'options.css', 'options.html', 'options.js', 'popup.css', 'popup.html', 'popup.js', 'vendor']);
  assert.deepEqual(readdirSync(join(ROOT, 'extension', 'icons')).sort(), ['128.png', '16.png', '48.png']);
  assert.deepEqual(readdirSync(join(ROOT, 'extension', 'vendor')), ['ocr']);
});
test('extension pages use no inline script, style or handlers (CSP)', () => {
  for (const f of ['options.html', 'popup.html', 'offscreen.html']) {
    const h = readFileSync(join(ROOT, 'extension', f), 'utf8');
    assert.ok(!/<script(?![^>]*\bsrc=)/i.test(h), f + ' inline script');
    assert.ok(!/\son\w+\s*=/i.test(h), f + ' inline handler');
    assert.ok(!/<style|\sstyle\s*=/i.test(h), f + ' inline style');
  }
  assert.deepEqual([...readFileSync(join(ROOT, 'extension/offscreen.html'), 'utf8').matchAll(/src="([^"]+)"/g)].map((m) => m[1]), ['vendor/ocr/tesseract.min.js', 'offscreen.js']);
});
