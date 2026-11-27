import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';
const dir = join(ROOT, 'extension/vendor/ocr');
const src = JSON.parse(readFileSync(join(dir, 'SOURCE.json'), 'utf8'));
const walk = (d, base = '') => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name), base + e.name + '/') : [base + e.name]));
test('every vendored OCR file matches its recorded sha256 and size', () => {
  assert.ok(src.files.length >= 8);
  for (const f of src.files) {
    const buf = readFileSync(join(dir, f.file));
    assert.equal(createHash('sha256').update(buf).digest('hex'), f.sha256, f.file);
    assert.equal(buf.length, f.bytes, f.file);
  }
  assert.equal(src.totalBytes, src.files.reduce((n, f) => n + f.bytes, 0));
});
test('the folder holds exactly the recorded files plus SOURCE.json, with the three licences', () => {
  assert.deepEqual(walk(dir).sort(), [...src.files.map((f) => f.file), 'SOURCE.json'].sort());
  for (const l of ['LICENSE.tesseract.js.txt', 'LICENSE.tesseract.js-core.txt', 'LICENSE.tessdata.txt']) {
    assert.ok(existsSync(join(dir, l)), l);
    assert.match(readFileSync(join(dir, l), 'utf8'), /Apache License/);
  }
});
test('only the fast model and the two LSTM cores are bundled; versions are pinned', () => {
  const names = src.files.map((f) => f.file);
  assert.ok(names.includes('fast/eng.traineddata'));
  assert.ok(!names.some((n) => n.startsWith('best/')));
  assert.ok(names.includes('tesseract-core-relaxedsimd-lstm.wasm.js') && names.includes('tesseract-core-simd-lstm.wasm.js'));
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies['tesseract.js'], src.packages['tesseract.js']);
  assert.equal(pkg.devDependencies['tesseract.js-core'], src.packages['tesseract.js-core']);
  assert.ok(statSync(join(dir, 'fast/eng.traineddata')).size > 1e6);
});
