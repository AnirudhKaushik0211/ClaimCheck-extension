// 0.3.5: numbers that belong to a unit (pack size, named sugar) are not nutrition values.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseNutrition } from '../src/nutrition.mjs';
const n = (s) => parseNutrition([s]);
test('"Palm Sugar 100g pack" gives no sugars value', () => {
  const r = n('Organic Palm Sugar 100g pack, natural sweetener');
  assert.equal(r.found.sugars, undefined);
  assert.equal(r.nutriments.sugars_100g, undefined);
});
test('a per-serving value next to "Pack of 100g" stays per serving', () => {
  const r = n('Protein 25g per serving. Pack of 100g.');
  assert.equal(r.nutriments.proteins_serving, 25);
  assert.equal(r.nutriments.proteins_100g, undefined);
});
test('"Net weight 100g" does not make a value per 100', () => {
  const r = n('Protein 20g | Net weight 100g');
  assert.equal(r.nutriments.proteins_100g, undefined);
});
const KEEP = [
  ['Nutrition per 100g: Protein 12g, Sugar 4g', { proteins_100g: 12, sugars_100g: 4 }],
  ['Protein 20g/100g', { proteins_100g: 20 }],
  ['Fibre 6g (10% of RDA) per 100g', { fiber_100g: 6 }],
  ['Sugar-free sweetener. Sugar 98g per 100g', { sugars_100g: 98 }],
  ['Dates 100g: Sugars 60g', { sugars_100g: 60 }],
  ['Serving size 30g. Protein 5g per serving', { proteins_serving: 5 }]
];
for (const [text, want] of KEEP) {
  test(`true positive still read: ${text}`, () => {
    const r = n(text);
    for (const [k, v] of Object.entries(want)) assert.equal(r.nutriments[k], v, k);
  });
}