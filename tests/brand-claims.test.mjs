// 0.3.5: a brand name that contains a claim word is a name, not a claim. Claim families are left alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectClaimsFromSources } from '../src/claims.mjs';
import { evaluate } from '../src/evaluate.mjs';
const src = (title, bullets = '') => [{ label: 'Title', kind: 'title', text: title }, ...(bullets ? [{ label: 'Bullets', kind: 'bullets', text: bullets }] : [])];
const ids = (list) => list.map((c) => c.claim);
test('brand "Sugar Free": the brand is not a sugar-free claim, a real claim in the title is kept', () => {
  const c = detectClaimsFromSources(src('Sugar Free Gold Low Calorie Sweetener 500 pellets'), { brand: 'Sugar Free' });
  assert.ok(ids(c).includes('low-energy'));
  assert.ok(!ids(c).includes('sugar-free'));
});
test('the same words used again as a claim are still a claim', () => {
  assert.ok(ids(detectClaimsFromSources(src('Sugar Free Gold Sweetener', 'Zero sugar'), { brand: 'Sugar Free' })).includes('sugar-free'));
  assert.ok(ids(detectClaimsFromSources(src('Sugar Free Gold Sweetener, Sugar Free'), { brand: 'Sugar Free' })).includes('sugar-free'));
});
test('without the option the title is read as before', () => {
  assert.ok(ids(detectClaimsFromSources(src('Sugar Free Gold Low Calorie Sweetener'))).includes('sugar-free'));
  assert.ok(ids(detectClaimsFromSources(src('Sugar Free Gold Low Calorie Sweetener'), { brand: '' })).includes('sugar-free'));
  assert.ok(ids(detectClaimsFromSources(src('Sugar Free Gold Low Calorie Sweetener'), { brand: 'Su' })).includes('sugar-free'));
});
test('claim families are not masked: Organic India still gives organic, still cannot check', () => {
  const sources = src('Organic India Tulsi Tea');
  assert.ok(ids(detectClaimsFromSources(sources, { brand: 'Organic India' })).includes('organic'));
  const r = evaluate({ asin: 'B0SYNTH001', titleText: 'Organic India Tulsi Tea', brand: 'Organic India', bulletTexts: [], claimSources: sources, ingredients: { text: 'Tulsi, Tea', source: 'product-details' }, nutritionTexts: [], meta: {}, hasTitle: true });
  assert.ok(r.some((x) => x.claim === 'organic'));
  assert.ok(r.filter((x) => x.claim === 'organic').every((x) => x.tier === 'cannot-check'));
});
test('Pure Nutrition: pure is a family claim and is kept', () => {
  assert.ok(ids(detectClaimsFromSources(src('Pure Nutrition Protein Bar'), { brand: 'Pure Nutrition' })).includes('pure'));
});
test('brand with regex characters does not throw', () => {
  assert.doesNotThrow(() => detectClaimsFromSources(src('A+ (Sugar Free) Co. Bar'), { brand: 'A+ (Sugar Free) Co.' }));
});