import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './helpers.mjs';

const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const info = JSON.parse(readFileSync(join(ROOT, 'src/vendor/rules.SOURCE.json'), 'utf8'));

test('vendored rules.mjs matches the hash recorded by sync-rules', () => {
  assert.equal(sha(join(ROOT, 'src/vendor/rules.mjs')), info.sha256, 'the vendored copy was edited by hand');
  assert.match(info.fileLastCommit, /^[0-9a-f]{40}$/);
  assert.match(info.repoHead, /^[0-9a-f]{40}$/);
  assert.equal(info.source, 'off-claims');
});

test('vendored rules.mjs equals the current off-claims source (else re-sync needed)', (t) => {
  const src = join(ROOT, '..', 'off-claims', 'src', 'rules.mjs');
  if (!existsSync(src)) { t.skip('../off-claims/src/rules.mjs not present on this machine'); return; }
  assert.equal(sha(src), info.sha256, 're-sync needed: run npm run sync');
});

test('known-products fixture copy matches its recorded hash', () => {
  const rec = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/off-claims/SOURCE.json'), 'utf8'));
  assert.equal(sha(join(ROOT, 'tests/fixtures/off-claims/known-products.json')), rec.sha256);
});