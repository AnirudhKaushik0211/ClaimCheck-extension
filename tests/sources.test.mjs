// Claim sources: parser fixtures, per-source detection, negations, de-duplication, ingredients fallback order.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readPage, readImageUrls, importantClaimText, stripNonClaimText } from '../src/parser.mjs';
import { detectClaimsFromSources } from '../src/claims.mjs';
import { evaluate } from '../src/evaluate.mjs';
import { dom, syntheticHtml } from './helpers.mjs';
const facts = (name, path = '/dp/B0SYNTH001') => readPage(dom(syntheticHtml(name)).window.document, path);
const claims = (name) => detectClaimsFromSources(facts(name).claimSources);
const byClaim = (list, id) => list.find((c) => c.claim === id);
test('Specialty row: claim read from the details table, labelled with the row', () => {
  const c = claims('details-specialty');
  assert.deepEqual(byClaim(c, 'cholesterol').sources, ['Product details: Specialty']);
  assert.equal(byClaim(c, 'cholesterol').confidence, 'stated-on-page');
  assert.deepEqual(byClaim(c, 'trans-fat-free').sources, ['Product details: Specialty']);
});
test('Specialty in the product-overview table and in the product-facts grid layouts', () => {
  const overview = '<div id="productOverview_feature_div"><table><tr class="po-specialty"><td><span>Specialty</span></td><td><span>Cholesterol Free, Trans Fat Free</span></td></tr></table></div>';
  const facts2 = '<div id="productFactsDesktop_feature_div"><div class="product-facts-detail"><div class="a-col-left">Special Feature</div><div class="a-col-right">Sugar Free</div></div></div>';
  const a = detectClaimsFromSources(readPage(dom(overview).window.document, '/dp/B0SYNTH001').claimSources);
  assert.deepEqual(a.map((c) => [c.claim, c.sources]), [['trans-fat-free', ['Product details: Specialty']], ['cholesterol', ['Product details: Specialty']]]);
  const b = detectClaimsFromSources(readPage(dom(facts2).window.document, '/dp/B0SYNTH001').claimSources);
  assert.deepEqual(b.map((c) => [c.claim, c.sources]), [['sugar-free', ['Product details: Special feature']]]);
});
test('Specialty in the lazy-loaded item_details expander and in the details side sheet (voyager tables)', () => {
  const lazy = '<div class="a-expander-content btf-lazy-load-target" id="item_details"><table class="a-keyvalue voyager-ns-desktop-table"><tbody><tr><th class="a-color-secondary a-size-base voyager-ns-desktop-table-label"> Specialty </th><td class="a-size-base voyager-ns-desktop-table-value"> Cholesterol Free, Trans Fat Free </td></tr></tbody></table></div>';
  const sheet = '<div class="voyager-side-sheet-attribute-section"><table class="a-keyvalue prodDetTable"><tbody><tr><th class="a-color-secondary a-size-base prodDetSectionEntry"> Specialty </th><td class="a-size-base prodDetAttrValue"> Cholesterol Free, Trans Fat Free </td></tr></tbody></table></div>';
  for (const html of [lazy, sheet, lazy + sheet]) {
    const a = detectClaimsFromSources(readPage(dom(html).window.document, '/dp/B0SYNTH001').claimSources);
    assert.deepEqual(a.map((c) => [c.claim, c.sources]), [['trans-fat-free', ['Product details: Specialty']], ['cholesterol', ['Product details: Specialty']]]);
  }
});
test('Diet type row is a claim source', () => {
  const c = claims('details-diet');
  assert.deepEqual(byClaim(c, 'sugar-free').sources, ['Product details: Diet type']);
});
test('description-only claim is "stated in description"', () => {
  const f = facts('description-only-claim');
  const c = byClaim(detectClaimsFromSources(f.claimSources), 'no-added-sugar');
  assert.deepEqual(c.sources, ['Description']);
  assert.equal(c.confidence, 'stated-in-description');
  const r = evaluate(f).find((x) => x.claim === 'no-added-sugar');
  assert.equal(r.confidence, 'stated-in-description');
  assert.equal(r.tier, 'mismatch');
});
test('A+ text claim is read and labelled', () => {
  const c = byClaim(claims('aplus-claim'), 'sugar-free');
  assert.deepEqual(c.sources, ['A+ content']);
  assert.equal(c.confidence, 'stated-in-description');
});
test('a description about another variant gives no claim for this product', () => {
  assert.equal(byClaim(claims('description-other-variant'), 'no-added-sugar'), undefined);
});
test('negations, comparisons, questions and disclaimers produce no claim', () => {
  assert.deepEqual(claims('negations'), []);
});
test('health-claim wording is not mapped to a nutrient claim', () => {
  assert.deepEqual(claims('health-claim'), []);
});
test('de-duplication: the same claim in title and description keeps both labels', () => {
  const list = detectClaimsFromSources([
    { label: 'Title', kind: 'title', text: 'Muesli No Added Sugar' },
    { label: 'Description', kind: 'description', text: 'Made with no added sugar.' }
  ]);
  assert.equal(list.length, 1);
  assert.deepEqual(list[0].sources, ['Title', 'Description']);
  assert.equal(list[0].confidence, 'stated-on-page');
});
test('claim phrases inside the ingredients list or legal text are ignored', () => {
  const d = dom('<div id="productDescription">Tasty. Ingredients: Oats, Sugar Free Chocolate, salt. Directions: eat.</div>').window.document;
  assert.deepEqual(detectClaimsFromSources(readPage(d, '/dp/B0SYNTH001').claimSources), []);
  assert.equal(stripNonClaimText('A. Legal Disclaimer: no added sugar'), 'A. ');
});
test('#important-information: only the lead and unknown headings are claim text', () => {
  assert.equal(importantClaimText('Lead no added sugar\nIngredients:\nOats\nDirections:\nsugar free\nSafety Information:\nx\nExtra Info:\nzero sugar').trim(), 'Lead no added sugar\nExtra Info:\nzero sugar');
});
test('ingredients text fallback order: important information, description, A+, details row', () => {
  assert.equal(facts('ingredients-in-details-row').ingredients.source, 'product-details');
  assert.equal(facts('ingredients-in-details-row').ingredients.text, 'Oats, honey, almonds');
  assert.equal(facts('description-fallback').ingredients.source, 'product-description');
  assert.equal(facts('aplus-fallback').ingredients.source, 'aplus-text');
  assert.equal(facts('details-specialty').ingredients.source, 'important-information');
});
test('image URLs: main image first, only allowlisted hosts, thumbnails enlarged, no duplicates', () => {
  const f = facts('image-only-ingredients');
  assert.deepEqual(f.imageUrls, ['https://m.media-amazon.com/images/I/B0SYNTHimg1._SL1500_.jpg', 'https://m.media-amazon.com/images/I/B0SYNTHimg2._SL1500_.jpg']);
  assert.equal(f.ingredients.source, null);
  const d = dom('<script>var data = {"colorImages":{"initial":[{"hiRes":"https://m.media-amazon.com/images/I/AAA1.jpg","large":"https://m.media-amazon.com/images/I/AAA1._SL500_.jpg"},{"hiRes":"https://m.media-amazon.com/images/I/BBB2.jpg"},{"hiRes":"http://m.media-amazon.com/images/I/CCC3.jpg"}]}};</script>').window.document;
  assert.deepEqual(readImageUrls(d), ['https://m.media-amazon.com/images/I/AAA1.jpg', 'https://m.media-amazon.com/images/I/BBB2.jpg']);
});
test('hostile source text stays text', () => {
  const f = readPage(dom('<span id="productTitle">&lt;img src=x onerror=1&gt; No Added Sugar</span>').window.document, '/dp/B0SYNTH001');
  assert.match(f.titleText, /<img src=x/);
});
