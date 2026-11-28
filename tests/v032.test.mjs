// 0.3.2: bracket-safe ingredient comparison, partial pack reads, title numbers, A+ nutrition tables, settled pending state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDifference, diffIngredients } from '../src/ingredient-diff.mjs';
import { ocrIngredients } from '../src/ocr-text.mjs';
import { readPage } from '../src/parser.mjs';
import { evaluate } from '../src/evaluate.mjs';
import { dom, runContent, makeChrome } from './helpers.mjs';
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const NESTED = 'Whole Grains (34%) (Rolled Oats, Ragi Flakes, Jowar Flakes, Quinoa Flakes, Brown Rice Flakes}; Protein Blend (25%) {Texturized Soy Protein, Soy Protein Isolate}; Dry Fruits, Nuts & Seeds (22%) {Black Raisin, Cranberry, Almonds, Flax Seeds, Pumpkin Seeds}; Organic J\u2026';
const HALF = 'Whole Grains (34%) (Rolled Oats, Ragi Flakes, Jowar Flakes';
const IMG = 'https://m.media-amazon.com/images/I/B0SYNTHimg1._SL1500_.jpg';
const fakePort = () => {
  const l = { msg: [], disc: [] };
  const p = { sent: [], onMessage: { addListener: (f) => l.msg.push(f) }, onDisconnect: { addListener: (f) => l.disc.push(f) }, postMessage(m) { p.sent.push(m); }, disconnect() {}, emit(m) { l.msg.forEach((f) => f(m)); } };
  return p;
};
const chromeWithPorts = () => { const c = makeChrome(); c.ports = []; c.runtime.connect = () => { const p = fakePort(); c.ports.push(p); return p; }; return c; };
const pack = (t, conf = 85) => ({ type: 'text', pass: 1, index: 1, text: t, confidence: conf });
const finish = (port, texts) => { texts.forEach((t) => port.emit(t)); port.emit({ type: 'done', found: true }); };
const gallery = `<div id="imgTagWrapperId"><img id="landingImage" data-a-dynamic-image='{"https://m.media-amazon.com/images/I/B0SYNTHimg1._SX679_.jpg":[679,679]}'></div>`;
const nestedPage = (ingredients = NESTED) => `<!doctype html><html><body><span id="productTitle">Test Muesli 25g High Protein No Refined Sugar High Fibre Cereal</span>${gallery}
<div id="feature-bullets"><ul><li>Crunchy</li></ul></div><div id="important-information"><h4>Ingredients:</h4><p>${ingredients}</p><h4>Legal Disclaimer:</h4><p>x</p></div></body></html>`;
const url = 'https://www.amazon.in/dp/B0SYNTH060';
test('nested mixed brackets, stray closers and percentages flatten to clean ingredient terms', () => {
  const same = assessDifference(NESTED, NESTED);
  assert.equal(same.differs, false);
  const d = diffIngredients(NESTED, 'Rolled Oats, Honey');
  assert.ok(d.onlyOnPage.length > 0);
  for (const t of [...d.onlyOnPage, ...d.onlyOnPack]) assert.doesNotMatch(t, /[{}()[\]%]/, `no bracket or percent leaks into "${t}"`);
  assert.ok(!d.onlyOnPage.includes('Whole Grains'), 'a group heading is not a missing ingredient');
  assert.ok(!d.onlyOnPage.some((t) => /^Organic J/.test(t)), 'a fragment cut by an ellipsis is dropped');
});
test('a partial read never lists page-only terms and gives no alert; a complete read keeps the old rule', () => {
  const partial = assessDifference(NESTED, HALF, { complete: false });
  assert.equal(partial.partial, true);
  assert.equal(partial.differs, false);
  assert.deepEqual(partial.onlyOnPage, []);
  const noEnd = assessDifference(NESTED, HALF, { complete: true });
  assert.equal(noEnd.partial, true, 'complete but under 60% coverage is still partial');
  const complete = assessDifference('Oats, Almonds, Walnuts, Cashews, Salt.', 'Oats, Almonds, Walnuts, Cashews, Honey, Salt.', { complete: true });
  assert.equal(complete.partial, false);
  assert.equal(complete.differs, true);
  assert.deepEqual(complete.onlyOnPack, ['Honey']);
  const packOnly = assessDifference(NESTED, 'Rolled Oats, Honey', { complete: false });
  assert.equal(packOnly.differs, true, 'a pack-only claim term still alerts on a partial read');
  assert.deepEqual(packOnly.onlyOnPage, []);
});
test('ocrIngredients marks a list complete only at a full stop or a following section', () => {
  assert.equal(ocrIngredients('Ingredients: Oats, Honey, Salt.').complete, true);
  assert.equal(ocrIngredients('Ingredients: Oats, Honey, Salt\nContains: Almonds').complete, true);
  assert.equal(ocrIngredients('Ingredients: Oats, Honey, Salt\nStore in a cool place').complete, true);
  assert.equal(ocrIngredients('Ingredients: Whole Grains (Rolled Oats, Ragi,').complete, false);
});
test('page with a nested list and a half-read pack list: no differ alert, a neutral info line', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(nestedPage(), url, { chrome });
  await tick();
  finish(chrome.ports[0], [pack('Ingredients: ' + HALF)]);
  await tick();
  assert.equal(r.shadow.querySelector('.alert'), null);
  assert.equal(r.shadow.querySelector('button.pill').hasAttribute('data-cc-differ'), false);
  assert.equal(r.shadow.querySelector('.partialnote').textContent, 'Pack ingredients read only in part; not compared');
  assert.doesNotMatch(r.shadow.textContent, /In the page text, not on the pack image/);
  assert.equal(r.shadow.querySelector('.matchnote'), null);
});
test('page with a nested list and a complete pack list with honey: alert, pack-only term listed', async () => {
  const page = nestedPage('Whole Grains (34%) (Rolled Oats, Ragi Flakes, Jowar Flakes}; Dry Fruits (22%) {Black Raisin, Cranberry, Almonds}.');
  const chrome = chromeWithPorts();
  const r = runContent(page, url, { chrome });
  await tick();
  finish(chrome.ports[0], [pack('Ingredients: Whole Grains (Rolled Oats, Ragi Flakes, Jowar Flakes), Dry Fruits (Black Raisin, Cranberry, Almonds), Honey.')]);
  await tick();
  assert.match(r.shadow.querySelector('.alert').textContent, /Page ingredients vs pack image: they differ/);
  assert.match(r.shadow.querySelector('.alert').textContent, /On the pack image, not in the page text: Honey/);
  assert.equal(r.shadow.querySelector('.partialnote'), null);
});
test('title number "25g" next to High Protein is context only; never a nutrition value', () => {
  const d = dom(nestedPage(), url).window.document;
  const facts = readPage(d, '/dp/B0SYNTH060', '');
  const results = evaluate(facts);
  const hp = results.filter((x) => x.claim === 'high-protein');
  assert.equal(hp.length, 1);
  assert.equal(hp[0].tier, 'cannot-check');
  assert.equal(hp[0].reason, 'no-nutrition');
  assert.equal(hp[0].titleMention, '25g');
  assert.ok(!facts.nutritionTexts.some((t) => /25g/.test(t)));
  const hf = results.filter((x) => x.claim === 'high-fibre');
  assert.equal(hf.length, 1, 'High Fibre is detected and handled like High Protein');
  assert.equal(hf[0].tier, 'cannot-check');
  assert.ok(!results.some((x) => x.claim === 'no-refined-sugar' || (x.tier === 'mismatch' && /sugar/.test(x.claim))), 'No Refined Sugar is not a mismatch');
});
test('A+ content nutrition table (Protein 25 g per 100 g) is read as page nutrition', () => {
  const html = `<!doctype html><html><body><span id="productTitle">Test Muesli High Protein</span><div id="feature-bullets"><ul><li>Crunchy</li></ul></div>
<div id="aplus"><div class="aplus-v2"><h3>Nutritional Information</h3><table><tr><th>Nutrient</th><th>Per 100 g</th></tr><tr><td>Energy</td><td>380 kcal</td></tr><tr><td>Protein</td><td>25 g</td></tr><tr><td>Dietary Fibre</td><td>8 g</td></tr></table></div></div></body></html>`;
  const facts = readPage(dom(html, url).window.document, '/dp/B0SYNTH061', '');
  const hp = evaluate(facts).find((x) => x.claim === 'high-protein');
  assert.equal(hp.tier, 'none', 'consistent');
  const kv = `<!doctype html><html><body><span id="productTitle">Test Muesli High Protein</span><table class="a-keyvalue"><tr><th>Protein</th><td>25 g per 100 g</td></tr></table></body></html>`;
  assert.equal(evaluate(readPage(dom(kv, url).window.document, '/dp/B0SYNTH062', '')).find((x) => x.claim === 'high-protein').tier, 'none');
  const line = `<!doctype html><html><body><span id="productTitle">Test Muesli High Protein</span><div id="productDescription"><p>Nutrition: Protein 25 g per 100 g.</p></div></body></html>`;
  assert.equal(evaluate(readPage(dom(line, url).window.document, '/dp/B0SYNTH063', '')).find((x) => x.claim === 'high-protein').tier, 'none');
});
test('a pending nutrient claim shows Checking pack images under its own headline, then the settled state', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(nestedPage(), url, { chrome });
  await tick();
  const text = () => r.shadow.textContent;
  assert.match(r.shadow.querySelector('button.pill').textContent, /Checking pack images/);
  assert.ok(r.shadow.querySelector('[data-cc-bucket="pending"]'), 'pending bucket while the job runs');
  assert.doesNotMatch(text(), /no nutrition values on this page/);
  assert.match(text(), /Title mentions "25g"; basis not stated/);
  finish(chrome.ports[0], [pack('Ingredients: Oats.')]);
  await tick();
  assert.equal(r.shadow.querySelector('[data-cc-bucket="pending"]'), null);
  assert.ok(r.shadow.querySelector('[data-cc-bucket="nothing"]'));
  assert.match(text(), /No nutrition table was read clearly from the pack images/);
  assert.doesNotMatch(text(), /Reading pack images|Checking pack images/);
});
test('a failed job settles too, with no stuck Reading line', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(nestedPage(), url, { chrome });
  await tick();
  chrome.ports[0].emit({ type: 'error', error: 'failed' });
  await tick();
  assert.equal(r.shadow.querySelector('[data-cc-bucket="pending"]'), null);
  assert.doesNotMatch(r.shadow.textContent, /Reading pack images|Checking pack images/);
});
