import test from 'node:test';
import assert from 'node:assert/strict';
import { findRanges, highlightParts } from '../src/highlight.mjs';

const slice = (text, r) => text.slice(r[0], r[1]);

test('keeps original case and finds every occurrence', () => {
  const t = 'Oats, Jaggery, more jaggery';
  assert.deepEqual(findRanges(t, ['jaggery']).map((r) => slice(t, r)), ['Jaggery', 'jaggery']);
});
test('word boundaries: "gur" does not match inside "guru" or "sugur"', () => {
  assert.deepEqual(findRanges('guru sugur gur', ['gur']).map((r) => r[0]), [11]);
});
test('INS 202 matches "INS 202", "E202" and a bare 202 in brackets, not 2020', () => {
  const t = 'Preservative (INS 202), E202, Preservatives (202, 281), batch 2020';
  const hits = findRanges(t, ['INS 202']).map((r) => slice(t, r));
  assert.deepEqual(hits, ['INS 202', 'E202', '202']);
});
test('multi-word terms tolerate extra whitespace; overlaps keep the longest', () => {
  const t = 'brown   rice syrup';
  assert.equal(slice(t, findRanges(t, ['syrup', 'brown rice syrup'])[0]), 'brown   rice syrup');
  assert.equal(findRanges(t, ['syrup', 'brown rice syrup']).length, 1);
});
test('regex metacharacters in terms are escaped', () => {
  assert.deepEqual(findRanges('a.b (c)', ['(c)']).length, 1);
  assert.deepEqual(findRanges('axb', ['a.b']), []);
});
test('capped at 50 ranges', () => {
  assert.equal(findRanges('honey '.repeat(200), ['honey']).length, 50);
});
test('highlightParts rebuilds the text exactly', () => {
  const t = 'Oats, honey, jaggery.';
  const parts = highlightParts(t, ['honey', 'jaggery']);
  assert.equal(parts.map((p) => p.text).join(''), t);
  assert.deepEqual(parts.filter((p) => p.mark).map((p) => p.text), ['honey', 'jaggery']);
});