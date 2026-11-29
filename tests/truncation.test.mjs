// 0.3.5: long term lists show the first 3, then "+N more".
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/evaluate.mjs';
import { resultMessage } from '../src/ui.mjs';
import { dom, runContent, makeChrome } from './helpers.mjs';
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const flat = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.mark)).join('');
const facts = (ing) => ({ asin: 'B0SNAP', titleText: 'Sweet Muesli No Added Sugar 500g', bulletTexts: [], ingredients: { text: ing, source: 'important-information' }, nutritionTexts: [], meta: { netQuantity: '500 Grams' }, brand: '' });
const headOf = (ing) => { const r = evaluate(facts(ing)).find((x) => x.tier === 'mismatch'); assert.ok(r, 'a mismatch result'); return flat(resultMessage(r).head); };
test('five added-sugar terms: first 3 then "+2 more", head sentence keeps its shape', () => {
  const h = headOf('Oats, sugar, honey, jaggery, glucose syrup, maltodextrin');
  assert.match(h, /^Label says 'No Added Sugar' \(Title\) \u2014 but ingredients list /);
  assert.match(h, / \+\d+ more/);
  assert.doesNotMatch(h, /and \d+ more/);
  assert.equal((h.match(/'[^']+'/g) || []).length, 4, 'the label quote plus three terms');
});
test('three or fewer terms: no "more"', () => {
  assert.doesNotMatch(headOf('Oats, sugar, honey, jaggery'), /more/);
});
const fakePort = () => {
  const l = { msg: [] };
  const p = { sent: [], onMessage: { addListener: (f) => l.msg.push(f) }, onDisconnect: { addListener() {} }, postMessage(m) { p.sent.push(m); }, disconnect() {}, emit(m) { l.msg.forEach((f) => f(m)); } };
  return p;
};
const gallery = '<div id="imgTagWrapperId"><img id="landingImage" data-a-dynamic-image=\'{"https://m.media-amazon.com/images/I/B0SYNTHimg1._SX679_.jpg":[679,679]}\'></div>';
const page = (ing) => `<!doctype html><html><body><span id="productTitle">Test Muesli High Protein</span>${gallery}<div id="feature-bullets"><ul><li>Crunchy</li></ul></div><div id="important-information"><h4>Ingredients:</h4><p>${ing}</p><h4>Legal Disclaimer:</h4><p>x</p></div></body></html>`;
const diffText = async (pageIng, packIng) => {
  const chrome = makeChrome(); chrome.ports = [];
  chrome.runtime.connect = () => { const p = fakePort(); chrome.ports.push(p); return p; };
  const r = runContent(page(pageIng), 'https://www.amazon.in/dp/B0SYNTH061', { chrome });
  await tick();
  chrome.ports[0].emit({ type: 'text', pass: 1, index: 1, text: 'Ingredients: ' + packIng, confidence: 85 });
  chrome.ports[0].emit({ type: 'done', found: true });
  await tick();
  return r.shadow.querySelector('.alert').textContent;
};
test('page-vs-pack list: six pack-only terms show three, then "+3 more"', async () => {
  const t = await diffText('Oats, Salt.', 'Oats, Salt, Honey, Jaggery, Cashew, Almond, Raisin, Walnut.');
  assert.match(t, /On the pack image, not in the page text: [^;]+; [^;]+; [^;]+ \+3 more/);
});
test('page-vs-pack list: three terms show no "more"', async () => {
  const t = await diffText('Oats, Salt.', 'Oats, Salt, Honey, Jaggery, Cashew.');
  assert.doesNotMatch(t, /more/);
});