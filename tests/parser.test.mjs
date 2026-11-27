import test from 'node:test';
import assert from 'node:assert/strict';
import { readPage, extractIngredients, asinFromPath } from '../src/parser.mjs';
import { dom, amazonHtml, syntheticHtml } from './helpers.mjs';

const facts = (html, path = '/dp/B000000000') => readPage(dom(html).window.document, path);

test('B0SYNTH001 (synthetic): ingredients from #important-information stop at the legal disclaimer', () => {
  const f = facts(amazonHtml('B0SYNTH001'), '/dp/B0SYNTH001');
  assert.equal(f.asin, 'B0SYNTH001');
  assert.equal(f.ingredients.source, 'important-information');
  assert.ok(f.ingredients.text.startsWith('Whole Grains (Rolled Oats 26%'));
  assert.ok(f.ingredients.text.endsWith('Pink Salt.'));
  assert.ok(!/legal disclaimer|actual product packaging/i.test(f.ingredients.text));
  assert.match(f.titleText, /Sunrise Foods/);
  assert.ok(f.bulletTexts.length >= 5);
  assert.equal(f.meta.manufacturer, 'Example Foods Private Limited');
  assert.equal(f.meta.netQuantity, '700.0 Grams');
  assert.match(f.meta.genericName, /^Breakfast Cereal/);
  assert.ok(f.hasTitle);
});
test('every synthetic fixture yields ingredients, a title and a net quantity', () => {
  for (const a of ['B0SYNTH001', 'B0SYNTH002', 'B0SYNTH003', 'B0SYNTH004', 'B0SYNTH005']) {
    const f = facts(amazonHtml(a), '/dp/' + a);
    assert.equal(f.ingredients.source, 'important-information', a);
    assert.ok(f.ingredients.text.length > 20, a);
    assert.ok(f.titleText.length > 10, a);
    assert.match(f.meta.netQuantity, /^\d+(\.\d+)? Grams$/, a);
  }
});
test('Date-bite ingredients stop at "Directions:" and keep the whole list', () => {
  const f = facts(amazonHtml('B0SYNTH003'));
  assert.equal(f.ingredients.text, 'Dates, Dried Apple, Pista, Cashews, Almonds, Honey, Cinnamon, Pure Ghee');
});
test('fallback chain: description, then A+ text, then none', () => {
  const d = facts(syntheticHtml('description-fallback'));
  assert.equal(d.ingredients.source, 'product-description');
  assert.equal(d.ingredients.text, 'Oats, jaggery, raisins.');
  const a = facts(syntheticHtml('aplus-fallback'));
  assert.equal(a.ingredients.source, 'aplus-text');
  assert.equal(a.ingredients.text, 'Oats, honey, almonds.');
  const n = facts(syntheticHtml('no-ingredients'));
  assert.deepEqual(n.ingredients, { text: '', source: null, truncated: false });
});
test('a page with nothing at all does not throw', () => {
  const f = facts('<html><body></body></html>');
  assert.equal(f.titleText, '');
  assert.deepEqual(f.bulletTexts, []);
  assert.equal(f.ingredients.source, null);
  assert.equal(f.hasTitle, false);
});
test('only the first label is used; long text is capped and flagged', () => {
  assert.equal(extractIngredients('Ingredients: Oats. Legal Disclaimer: x. Ingredients: Evil').text, 'Oats.');
  const r = extractIngredients('Ingredients: ' + 'a, '.repeat(2000));
  assert.equal(r.text.length, 2500);
  assert.equal(r.truncated, true);
  assert.equal(extractIngredients('Ingredients: '), null);
  assert.equal(extractIngredients('no label here'), null);
});
test('asinFromPath', () => {
  assert.equal(asinFromPath('/dp/B0SYNTH001'), 'B0SYNTH001');
  assert.equal(asinFromPath('/Some-Title/dp/B0SYNTH001/ref=x'), 'B0SYNTH001');
  assert.equal(asinFromPath('/gp/product/B0SYNTH001'), 'B0SYNTH001');
  assert.equal(asinFromPath('/gp/cart/view.html'), null);
});
test('script and style content is never read as text', () => {
  const f = facts('<div id="important-information"><script>Ingredients: evil</script><p>Ingredients: Oats</p></div>');
  assert.equal(f.ingredients.text, 'Oats');
});