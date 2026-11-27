import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRecord, validateRecord, MAX_RECORDS, REASONS } from '../src/feedback-schema.mjs';
import { saveFeedback } from '../src/feedback.mjs';
import { makeChrome } from './helpers.mjs';

const state = () => ({
  asin: 'B0SYNTH001', pageUrl: 'https://www.amazon.in/dp/B0SYNTH001?tag=abc#frag',
  result: { claim: 'no-added-sugar', claimPhrase: 'No Added Sugar', tier: 'mismatch', terms: [{ text: 'jaggery', kind: 'added-sugar' }] },
  facts: { ingredients: { source: 'important-information', text: 'Oats, jaggery' } }
});
const info = { version: '0.1.0', rulesCommit: 'a'.repeat(40) };

test('makeRecord builds a valid record without query or hash in the URL', () => {
  const r = makeRecord(state(), { reason: 'other', note: 'x\u0000y'.repeat(200) }, info);
  assert.equal(r.pageUrl, 'https://www.amazon.in/dp/B0SYNTH001');
  assert.equal(r.note.length, 280);
  assert.ok(!/[\u0000-\u001f]/.test(r.note));
  assert.deepEqual(validateRecord(r), r);
  assert.match(r.id, /^[0-9a-f-]{36}$/);
});
test('schema 2 records carry claim sources and the OCR flag; schema 1 records still load', () => {
  const s = state();
  s.result = { ...s.result, claimSources: ['Title', 'Product details: Specialty', 'x'.repeat(80)], viaOcr: true };
  const r = makeRecord(s, { reason: 'other', note: '' }, info);
  assert.equal(r.schema, 2);
  assert.deepEqual(r.claimSources.slice(0, 2), ['Title', 'Product details: Specialty']);
  assert.equal(r.claimSources[2].length, 40);
  assert.equal(r.viaOcr, true);
  const old = { ...r, schema: 1 }; delete old.claimSources; delete old.viaOcr;
  const v = validateRecord(old);
  assert.deepEqual([v.schema, v.claimSources, v.viaOcr], [2, [], false]);
  assert.equal(validateRecord({ ...r, ingredientsSource: 'ocr' }).ingredientsSource, 'ocr');
});
test('validateRecord rejects bad input and drops unknown fields', () => {
  const r = makeRecord(state(), { reason: 'other', note: '' }, info);
  assert.equal(validateRecord(null), null);
  assert.equal(validateRecord({ ...r, schema: 3 }), null);
  assert.equal(validateRecord({ ...r, claim: 'not-a-claim' }), null);
  assert.equal(validateRecord({ ...r, reason: 'nope' }), null);
  assert.equal(validateRecord({ ...r, ts: 'yesterday' }), null);
  assert.ok(!('evil' in validateRecord({ ...r, evil: 1 })));
  assert.ok(Object.keys(REASONS).includes('claim-misread'));
});
test('saveFeedback stores under fb:<id> and respects the 500 cap', async () => {
  const c = makeChrome(); globalThis.chrome = c;
  const r = makeRecord(state(), { reason: 'other', note: '' }, info);
  assert.deepEqual(await saveFeedback(r), { ok: true });
  assert.ok(('fb:' + r.id) in c.store);
  for (let i = 0; i < MAX_RECORDS; i++) c.store['fb:' + i] = {};
  assert.deepEqual(await saveFeedback(r), { ok: false, error: 'full' });
  delete globalThis.chrome;
});
test('saveFeedback reports storage-unavailable and write-failed without throwing', async () => {
  delete globalThis.chrome;
  assert.deepEqual(await saveFeedback({ id: 'a' }), { ok: false, error: 'storage-unavailable' });
  globalThis.chrome = makeChrome({ failSet: true });
  const warn = console.warn; console.warn = () => {};
  try { assert.deepEqual(await saveFeedback({ id: 'a' }), { ok: false, error: 'write-failed' }); } finally { console.warn = warn; delete globalThis.chrome; }
});