// Whole-unit reading (0.3.5): named sugars, sugar compounds, pack sizes, word boundaries.
import test from 'node:test';
import assert from 'node:assert/strict';
import { unitsIn, overlapsUnit, isWholeWord, withoutPackSizes } from '../src/units.mjs';
const kinds = (s) => unitsIn(s).map((u) => u.kind);
test('named sugars are one unit', () => {
  assert.deepEqual(kinds('Organic Palmyra Palm Sugar'), ['named-sugar']);
  assert.deepEqual(kinds('Jaggery sugar free'), ['named-sugar']);
  assert.deepEqual(kinds('Sugar free'), []);
});
test('sugar compounds: sugarcane, sugar-cane, sugar alcohols, sugar crash', () => {
  for (const s of ['sugarcane', 'sugar-cane', 'sugar alcohols', 'No sugar crash']) assert.ok(kinds(s).includes('sugar-compound'), s);
});
test('pack sizes: Pack of 100g, Net weight 100g, 100g pack, 2 x 100g', () => {
  for (const s of ['Pack of 100g', 'Net weight 100g', '100g pack', '2 x 100g', '2 \u00d7 100 g']) assert.ok(kinds(s).includes('pack-size'), s);
});
test('per-100 statements and serving sizes are not pack sizes', () => {
  assert.deepEqual(kinds('per 100g'), []);
  assert.deepEqual(kinds('Nutrition 100 g'), []);
  assert.deepEqual(kinds('Serving size 30g'), []);
});
test('overlapsUnit counts a partial overlap', () => {
  assert.equal(overlapsUnit('Palm sugar free', 5, 15, ['named-sugar']), true);
  assert.equal(overlapsUnit('Palm Sugar Bites, Sugar Free', 18, 28, ['named-sugar']), false);
});
test('isWholeWord looks at the characters around the span', () => {
  assert.equal(isWholeWord('sugarfree', 0, 5), false);
  assert.equal(isWholeWord('no sugar free.', 3, 13), true);
  assert.equal(isWholeWord('(Gluten Free)', 1, 12), true);
});
test('withoutPackSizes keeps offsets', () => {
  const s = 'Protein 20g | Net weight 100g';
  const t = withoutPackSizes(s);
  assert.equal(t.length, s.length);
  assert.ok(!/100/.test(t) && /Protein 20g/.test(t));
});