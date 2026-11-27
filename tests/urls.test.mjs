import test from 'node:test';
import assert from 'node:assert/strict';
import { asinFromUrl, isProductPage } from '../src/urls.mjs';
import { URL_TABLE } from './url-table.mjs';
test('URL table has at least 40 cases, positive and negative', () => {
  assert.ok(URL_TABLE.length >= 40);
  assert.ok(URL_TABLE.some(([, e]) => e) && URL_TABLE.some(([, e]) => !e));
});
for (const [url, expected] of URL_TABLE) {
  test(`${expected ? 'product' : 'not a product'}: ${url}`, () => {
    const u = new URL(url);
    assert.equal(isProductPage(u.hostname, u.pathname, u.search), expected);
  });
}
test('ASIN extraction', () => {
  const g = (u) => { const x = new URL(u); return asinFromUrl(x.hostname, x.pathname, x.search); };
  assert.equal(g('https://www.amazon.in/Tata-Simply-Better/dp/B0DJW59678/ref=sr_1_1_sspa?th=1'), 'B0DJW59678');
  assert.equal(g('https://www.amazon.in/exec/obidos/ASIN/B0SYNTH001/tag'), 'B0SYNTH001');
  assert.equal(g('https://www.amazon.in/gp/product?asin=B0SYNTH003'), 'B0SYNTH003');
  assert.equal(g('https://www.amazon.in/dp/0123456789'), '0123456789');
  assert.equal(g('https://www.amazon.in/gp/cart/view.html?asin=B0SYNTH001'), null);
  assert.equal(asinFromUrl('www.amazon.in', '/dp/B0SYNTH001', ''), 'B0SYNTH001');
  assert.equal(asinFromUrl('www.amazon.in', undefined, ''), null);
});
