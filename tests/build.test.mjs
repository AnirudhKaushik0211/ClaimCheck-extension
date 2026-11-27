import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from './helpers.mjs';
import { BANNED } from '../scripts/build.mjs';

const BUNDLES = ['content.js', 'options.js', 'popup.js'];

test('build into a temp dir succeeds; output has no banned tokens, imports or exports', () => {
  const out = mkdtempSync(join(tmpdir(), 'cc-build-'));
  try {
    execFileSync(process.execPath, [join(ROOT, 'scripts/build.mjs'), '--out', out]);
    assert.deepEqual(readdirSync(out).sort(), [...BUNDLES].sort());
    for (const f of BUNDLES) {
      const code = readFileSync(join(out, f), 'utf8');
      for (const tok of BANNED) assert.ok(!code.includes(tok), `${f} contains ${tok}`);
      assert.ok(!/^(?:import|export)\s/m.test(code), f + ' has import/export');
      assert.doesNotThrow(() => new vm.Script(code, { filename: f }), f + ' must parse as a classic script');
      assert.equal(code, readFileSync(join(ROOT, 'extension', f), 'utf8'), f + ' in extension/ is stale: run npm run build');
    }
  } finally { rmSync(out, { recursive: true, force: true }); }
});
test('extension/ contains only the expected files', () => {
  const list = (d) => readdirSync(join(ROOT, 'extension', d), { withFileTypes: true });
  const top = readdirSync(join(ROOT, 'extension')).sort();
  assert.deepEqual(top, ['content.js', 'icons', 'manifest.json', 'options.css', 'options.html', 'options.js', 'popup.css', 'popup.html', 'popup.js']);
  assert.deepEqual(list('icons').map((e) => e.name).sort(), ['128.png', '16.png', '48.png']);
});
test('extension pages use no inline script, style or handlers (CSP)', () => {
  for (const f of ['options.html', 'popup.html']) {
    const h = readFileSync(join(ROOT, 'extension', f), 'utf8');
    assert.ok(!/<script(?![^>]*\bsrc=)/i.test(h), f + ' inline script');
    assert.ok(!/\son\w+\s*=/i.test(h), f + ' inline handler');
    assert.ok(!/<style|\sstyle\s*=/i.test(h), f + ' inline style');
  }
});