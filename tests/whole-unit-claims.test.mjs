// 0.3.5 claim detection: whole units, range cues, counterpart mentions, comparison words. Every false positive has a true-positive pair.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPageClaims } from '../src/claims.mjs';
const ids = (title) => detectPageClaims(title, []).map((c) => c.claim);
const NONE = [
  'Jaggery sugar free alternative', 'Palm sugar free', 'No sugar crash formula', 'No sugar alcohols added', 'sugarcane',
  'Sugar-coated', 'Choose from no sugar, jaggery and honey varieties', 'Salted, Unsalted, Sugar Free options in our range',
  'Buy sugar free or regular', 'Sugar free / regular', 'No-sugar and regular variants', 'A healthy alternative to sugar free sweeteners'
];
for (const t of NONE) {
  test(`false positive, no sugar claim: "${t}"`, () => {
    const found = ids(t).filter((c) => ['sugar-free', 'low-sugar', 'no-added-sugar'].includes(c));
    assert.deepEqual(found, []);
  });
}
const KEEP = [
  ['Sugar Free', 'sugar-free'], ['No Added Sugar', 'no-added-sugar'], ['Zero Sugar', 'sugar-free'],
  ['Gluten Free, No Added Sugar', 'no-added-sugar'], ['Gluten Free, No Added Sugar', 'gluten-free'],
  ['Palm Sugar Bites, Sugar Free', 'sugar-free'], ['Sugar free and no preservatives', 'sugar-free'], ['Sugar free and no preservatives', 'no-preservatives']
];
for (const [t, id] of KEEP) {
  test(`true positive still detected: "${t}" -> ${id}`, () => assert.ok(ids(t).includes(id)));
}
test('a word boundary is required: no match inside a longer word', () => {
  assert.deepEqual(ids('Unsugar-freeish blend').filter((c) => c === 'sugar-free'), []);
});
test('range cue skips the whole clause; the next clause is still read', () => {
  assert.deepEqual(ids('Our range includes sugar free bars. Gluten free.'), ['gluten-free']);
});