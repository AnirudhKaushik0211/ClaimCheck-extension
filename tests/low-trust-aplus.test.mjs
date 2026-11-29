// 0.3.5: brand-story A+ modules and sibling-comparison A+ tables are low-trust. Plain A+ and a real nutrition table are still read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPage, isComparisonTable } from '../src/parser.mjs';
import { detectClaimsFromSources } from '../src/claims.mjs';
import { parseNutrition } from '../src/nutrition.mjs';
import { dom, syntheticHtml } from './helpers.mjs';
const facts = (name) => readPage(dom(syntheticHtml(name)).window.document, '/dp/B0SYNTH001');
const ids = (f) => detectClaimsFromSources(f.claimSources, { brand: f.brand }).map((c) => c.claim);
test('SYNTHETIC brand-story block gives no natural / pure / fresh / organic claim', () => {
  const got = ids(facts('aplus-brand-story'));
  for (const c of ['natural', 'pure', 'fresh', 'organic']) assert.ok(!got.includes(c), c);
});
test('SYNTHETIC a plain A+ paragraph beside the brand story is still a claim source (true positive)', () => {
  const c = detectClaimsFromSources(facts('aplus-brand-story').claimSources).find((x) => x.claim === 'sugar-free');
  assert.ok(c);
  assert.equal(c.confidence, 'stated-in-description');
});
test('SYNTHETIC the same words in an unmarked A+ paragraph still give claims', () => {
  const d = dom('<span id="productTitle">Muesli</span><div id="aplus"><p>Our natural, pure, fresh range.</p></div>').window.document;
  const got = detectClaimsFromSources(readPage(d, '/dp/B0SYNTH001').claimSources).map((c) => c.claim);
  for (const c of ['natural', 'pure', 'fresh']) assert.ok(got.includes(c), c);
});
test('SYNTHETIC comparison A+ table gives no sugar-free claim and no protein value', () => {
  const f = facts('aplus-comparison-table');
  assert.ok(!ids(f).includes('sugar-free'));
  assert.equal(parseNutrition(f.nutritionTexts).found.proteins, undefined);
});
test('SYNTHETIC a genuine A+ nutrition table next to it is still read', () => {
  const f = facts('aplus-comparison-table');
  assert.equal(parseNutrition(f.nutritionTexts).nutriments.fiber_100g, 7);
});
test('A+ ingredients are still read from the raw A+ text', () => {
  const d = dom('<div id="aplus"><div class="aplus-module"><h3>From the brand</h3><p>Ingredients: Oats, jaggery.</p></div></div>').window.document;
  assert.equal(readPage(d, '/dp/B0SYNTH001').ingredients.source, 'aplus-text');
});
test('isComparisonTable: 3 product columns is one, a nutrition header is not', () => {
  const t = (h) => dom(`<table>${h}</table>`).window.document.querySelector('table');
  assert.equal(isComparisonTable(t('<tr><th></th><th>A</th><th>B</th><th>C</th></tr><tr><td>x</td><td>1</td><td>2</td><td>3</td></tr>')), true);
  assert.equal(isComparisonTable(t('<tr><th>Nutrient</th><th>Per 100 g</th><th>Per serving</th><th>%RDA</th></tr><tr><td>x</td><td>1</td><td>2</td><td>3</td></tr>')), false);
  assert.equal(isComparisonTable(t('<tr><th>Nutrition</th><th>Per 100 g</th></tr><tr><td>Fat</td><td>1 g</td></tr>')), false);
});