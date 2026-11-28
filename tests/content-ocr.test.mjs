// Built content.js in jsdom with a fake chrome: navigation, automatic pack-image reading, cache, compare and the 'differ' alert.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runContent, makeChrome, dom, CONTENT_JS, syntheticHtml } from './helpers.mjs';
import { assessDifference, diffIngredients } from '../src/ingredient-diff.mjs';
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const IMG = 'https://m.media-amazon.com/images/I/B0SYNTHimg1._SL1500_.jpg';
function fakePort() {
  const l = { msg: [], disc: [] };
  const p = {
    sent: [], disconnected: false,
    onMessage: { addListener: (f) => l.msg.push(f) }, onDisconnect: { addListener: (f) => l.disc.push(f) },
    postMessage(m) { p.sent.push(m); }, disconnect() { p.disconnected = true; },
    emit(m) { l.msg.forEach((f) => f(m)); }
  };
  return p;
}
function chromeWithPorts(store = {}) {
  const c = makeChrome();
  Object.assign(c.store, store);
  c.ports = [];
  c.runtime.connect = () => { const p = fakePort(); c.ports.push(p); return p; };
  return c;
}
const page = (title, ingredients, { image = true } = {}) => `<!doctype html><html><body>
<span id="productTitle">${title}</span>
<div id="feature-bullets"><ul><li>Crunchy muesli</li></ul></div>
${image ? `<div id="imgTagWrapperId"><img id="landingImage" data-a-dynamic-image='{"https://m.media-amazon.com/images/I/B0SYNTHimg1._SX679_.jpg":[679,679]}'></div>` : ''}
${ingredients ? `<div id="important-information"><h4>Ingredients:</h4><p>${ingredients}</p><h4>Legal Disclaimer:</h4><p>x</p></div>` : ''}
</body></html>`;
const url = (asin = 'B0SYNTH001') => `https://www.amazon.in/dp/${asin}`;
const pack = (t, conf = 85, pass = 1, index = 1) => ({ type: 'text', pass, index, text: t, confidence: conf });
const buttons = (r) => [...r.shadow.querySelectorAll('button')];
const byText = (r, t) => buttons(r).find((b) => b.textContent === t);
const msgs = (r) => [...r.shadow.querySelectorAll('p.msg')].map((p) => p.textContent);
const finish = (port, texts, found = true) => { texts.forEach((t) => port.emit(t)); if (found) port.emit({ type: 'found', index: texts[0].index }); port.emit({ type: 'done', found }); };
test('claim with no page ingredients: reading starts by itself, shows progress, then a result labelled as OCR', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', ''), url(), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent)), [{ type: 'start', urls: [IMG], want: { ingredients: true, nutrition: false, disclaimer: false }, skip: [] }]);
  assert.match(r.shadow.textContent, /Reading pack images/);
  const port = chrome.ports[0];
  port.emit({ type: 'progress', pass: 1, index: 1, total: 1 });
  port.emit(pack('INGREDIENTS: Oats, Jaggery, Palm Oil, Salt, Cocoa', 50));
  port.emit({ type: 'found', index: 1 });
  assert.match(r.shadow.textContent, /Quick read \(lower accuracy\)/);
  assert.match(msgs(r)[0], /^Label says 'No Added Sugar'.* \u2014 but ingredients list/);
  assert.equal(r.shadow.querySelector('p.tag').textContent, 'Possible mismatch (from image)');
  const host = r.document.querySelector('[data-claimcheck="host"]');
  port.emit(pack('INGREDIENTS: Oats, Jaggery, Palm Oil, Salt, Cocoa', 80, 2));
  port.emit({ type: 'done', found: true });
  await tick();
  assert.equal(r.document.querySelector('[data-claimcheck="host"]'), host, 'updated in place, same node');
  assert.match(r.shadow.textContent, /Refined read/);
  assert.match(r.shadow.textContent, /Read from pack image \(OCR\) \u2014 may contain errors/);
  assert.ok([...r.shadow.querySelectorAll('pre')].some((p) => /Jaggery/.test(p.textContent)));
  const cached = chrome.store['ocr:img:B0SYNTHimg1'];
  assert.equal(cached.reads.p1.confidence, 50, 'every read is cached per image id');
  assert.equal(cached.reads.p2.confidence, 80);
});
test('nothing found: neutral wording, never "no mismatch"; negative result is cached', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', ''), url(), { chrome });
  await tick();
  finish(chrome.ports[0], [pack('just a banner')], false);
  await tick();
  assert.match(r.shadow.textContent, /Could not find an ingredients list in pack images \u2014 could not verify/);
  assert.ok(!/no conflict found/.test(r.shadow.textContent));
  assert.equal(chrome.store['ocr:img:B0SYNTHimg1'].reads.p1.text, 'just a banner', 'an image with nothing found is cached too');
});
test('low-confidence OCR text never produces "no conflict"', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Preservatives', ''), url(), { chrome });
  await tick();
  finish(chrome.ports[0], [pack('Ingredients: Oats, Almonds, Walnuts, Salt, Cocoa', 55)]);
  await tick();
  assert.ok(!/no conflict found/.test(r.shadow.textContent));
  assert.match(r.shadow.textContent, /Can't verify 'No Preservatives' \u2014 the pack image text was read with low confidence/);
});
test('Auto-read pack images off: no image request, a Read pack images button that works', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: false } });
  const r = runContent(page('Muesli No Added Sugar', ''), url(), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 0);
  assert.match(r.shadow.textContent, /Auto-read pack images is off in options/);
  byText(r, 'Read pack images').click();
  assert.equal(chrome.ports.length, 1);
});
test('cache: a positive entry skips OCR; a negative entry skips OCR and says so', async () => {
  const pos = chromeWithPorts({ 'ocr:img:B0SYNTHimg1': { ts: Date.now(), reads: { p1: { text: 'Ingredients: Oats, Jaggery, Salt', confidence: 90 } } } });
  const r = runContent(page('Muesli No Added Sugar', ''), url(), { chrome: pos });
  await tick();
  assert.equal(pos.ports.length, 0);
  assert.equal(r.shadow.querySelector('p.tag').textContent, 'Possible mismatch (from image)');
  const neg = chromeWithPorts({ 'ocr:img:B0SYNTHimg1': { ts: Date.now(), reads: { p1: { text: 'a banner', confidence: 90 } } } });
  const r2 = runContent(page('Muesli No Added Sugar', ''), url(), { chrome: neg });
  await tick();
  assert.equal(neg.ports.length, 0);
  assert.match(r2.shadow.textContent, /could not verify/);
  const old = chromeWithPorts({ 'ocr:img:B0SYNTHimg1': { ts: Date.now() - 40 * 86400000, reads: { p1: { text: 'Ingredients: Oats', confidence: 90 } } } });
  runContent(page('Muesli No Added Sugar', ''), url(), { chrome: old });
  await tick();
  assert.equal(old.ports.length, 1, 'expired entries are ignored');
});
test('Cancel stops the job', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', ''), url(), { chrome });
  await tick();
  byText(r, 'Cancel').click();
  assert.equal(chrome.ports[0].disconnected, true);
  assert.match(r.shadow.textContent, /Reading pack images was cancelled/);
  assert.ok(byText(r, 'Read pack images'));
});
test('in-page navigation: new ASIN runs once and replaces the badge; same ASIN with a query does nothing; cart removes it', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', 'Oats, honey, salt.', { image: false }), url('B0SYNTH001'), { chrome });
  const w = r.window;
  const first = r.document.querySelector('[data-claimcheck="host"]');
  assert.ok(first);
  const wrap1 = first.shadowRoot.querySelector('.wrap');
  w.history.pushState({}, '', '/dp/B0SYNTH001?th=1&psc=1');
  w.dispatchEvent(new w.PopStateEvent('popstate'));
  await tick(900);
  assert.equal(r.document.querySelector('[data-claimcheck="host"]'), first);
  assert.equal(first.shadowRoot.querySelector('.wrap'), wrap1, 'same ASIN: no rerun');
  r.document.querySelector('#productTitle').textContent = 'Other Bites Zero Sugar';
  w.history.pushState({}, '', '/Other-Bites/dp/B0SYNTH002');
  w.dispatchEvent(new w.PopStateEvent('popstate'));
  await tick(900);
  const hosts = r.document.querySelectorAll('[data-claimcheck="host"]');
  assert.equal(hosts.length, 1);
  assert.notEqual(hosts[0], first, 'badge replaced');
  assert.match(hosts[0].shadowRoot.querySelector('.pill').textContent, /ClaimCheck/);
  assert.match(hosts[0].shadowRoot.textContent, /Zero Sugar/);
  w.history.pushState({}, '', '/gp/cart/view.html');
  w.dispatchEvent(new w.PopStateEvent('popstate'));
  await tick(900);
  assert.equal(r.document.querySelectorAll('[data-claimcheck="host"]').length, 0);
});
test('navigation to another ASIN aborts a running OCR job', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', ''), url('B0SYNTH001'), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1);
  r.window.history.pushState({}, '', '/dp/B0SYNTH002');
  r.window.dispatchEvent(new r.window.PopStateEvent('popstate'));
  await tick(900);
  assert.equal(chrome.ports[0].disconnected, true);
  chrome.ports[0].emit(pack('INGREDIENTS: Oats, Jaggery, Palm Oil, Salt, Cocoa'));
  assert.ok(!/Jaggery/.test(r.document.querySelector('[data-claimcheck="host"]')?.shadowRoot.textContent || ''), 'late messages from the old job are ignored');
});
const PAGE_TEXT = 'Oats, Almonds, Walnuts, Cashews, Salt.';
const PACK_WITH_HONEY = 'INGREDIENTS: Oats, Almonds, Walnuts, Cashews, Honey (2%), Salt.';
test('page text present, a claim and Auto-compare on: compare runs by itself; honey only on the pack shows the Page and pack differ alert, rule results stay on the page text', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: true, autoCompare: true } });
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1, 'compare starts automatically when Auto-compare is on');
  const before = msgs(r);
  assert.match(before[0], /^\u2713 Label says/);
  finish(chrome.ports[0], [pack(PACK_WITH_HONEY, 50)]);
  await tick();
  assert.ok(!r.shadow.querySelector('.alert'), 'quick read with low confidence: no alert yet');
  assert.match(r.shadow.textContent, /Differs from pack text read by OCR/);
});
test('compare with a refined read raises the alert, lists terms on one side only, and never says inaccurate', async () => {
  const chrome = chromeWithPorts({ settings: { autoCompare: true } });
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  const port = chrome.ports[0];
  port.emit(pack(PACK_WITH_HONEY, 50));
  port.emit({ type: 'found', index: 1 });
  port.emit(pack(PACK_WITH_HONEY, 80, 2));
  port.emit({ type: 'done', found: true });
  await tick();
  const alert = r.shadow.querySelector('.alert');
  assert.ok(alert);
  assert.match(alert.textContent, /Page ingredients vs pack image: they differ \(read by OCR; check the photo\)\./);
  assert.match(alert.textContent, /On the pack image, not in the page text: Honey/);
  assert.match(alert.textContent, /gallery image 1/);
  assert.match(r.shadow.querySelector('.pill').textContent, /page and pack differ/);
  assert.equal(r.shadow.querySelector('.pill').getAttribute('data-cc-top'), 'pass', 'not a rules finding');
  assert.ok(/^\u2713/.test(msgs(r).find((m) => /abel says/.test(m))), 'rule results unchanged');
  assert.ok(!/inaccurate/i.test(r.shadow.textContent));
  assert.equal(r.shadow.querySelectorAll('.block.mismatch').length, 0);
});
test('a confident quick read (70 or more) raises the alert at once', async () => {
  const chrome = chromeWithPorts({ settings: { autoCompare: true } });
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  finish(chrome.ports[0], [pack(PACK_WITH_HONEY, 88)]);
  await tick();
  assert.ok(r.shadow.querySelector('.alert'));
});
test('same ingredients on page and pack: no alert', async () => {
  const chrome = chromeWithPorts({ settings: { autoCompare: true } });
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  finish(chrome.ports[0], [pack('Ingredients: Oats, Almonds, Walnuts, Cashew Nuts, Salt.', 88)]);
  await tick();
  assert.equal(r.shadow.querySelector('.alert'), null);
  assert.match(r.shadow.textContent, /No differences found against the pack text read by OCR/);
});
test('page text present and a claim, Auto-compare turned off: no image request until Compare with pack is clicked', async () => {
  const chrome = chromeWithPorts({ settings: { autoCompare: false } });
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 0, 'no OCR, no image download');
  byText(r, 'Compare with pack').click();
  await tick();
  assert.equal(chrome.ports.length, 1);
});
test('auto-read and auto-compare off with page text: no OCR, Compare with pack button runs it on click', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: false, autoCompare: false } });
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 0);
  byText(r, 'Compare with pack').click();
  await tick();
  assert.equal(chrome.ports.length, 1);
});
test('the compare result is cached and a second visit makes no image request', async () => {
  const chrome = chromeWithPorts({ settings: { autoCompare: true } });
  runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  finish(chrome.ports[0], [pack(PACK_WITH_HONEY, 88)]);
  await tick();
  const again = chromeWithPorts(JSON.parse(JSON.stringify(chrome.store)));
  const r2 = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome: again });
  await tick();
  assert.equal(again.ports.length, 0);
  assert.ok(r2.shadow.querySelector('.alert'));
});
test('Auto-compare is on by default: with page text and a claim the compare runs by itself and a match shows the Ingredients match pack note', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1);
  assert.match(r.shadow.textContent, /Checking pack\u2026/);
  finish(chrome.ports[0], [pack('Ingredients: Oats, Almonds, Walnuts, Cashews, Salt.', 88)]);
  await tick();
  assert.equal(r.shadow.querySelector('.alert'), null);
  assert.match(r.shadow.querySelector('.matchnote').textContent, /^Ingredients match pack \(read by OCR \u2014 check the photo\)/);
});
const OIL_PAGE = (ingredients = 'Cold Pressed Example Oil') => `<!doctype html><html><body>
<span id="productTitle">Example Cold Pressed Sunflower Oil 1 L</span>
<div id="imgTagWrapperId"><img id="landingImage" data-a-dynamic-image='{"https://m.media-amazon.com/images/I/B0SYNTHimg1._SX679_.jpg":[679,679]}'></div>
<table id="productDetails_techSpec_section_1"><tr><th>Specialty</th><td>Trans Fat Free, Cholesterol Free</td></tr></table>
<div id="productDescription"><p>Cholesterol free and light.</p></div>
${ingredients ? `<div id="important-information"><h4>Ingredients:</h4><p>${ingredients}</p><h4>Legal Disclaimer:</h4><p>x</p></div>` : ''}
</body></html>`;
const LABEL_LINES = ['Ingredients: Cold Pressed Example Oil', 'Store in a dry place.', 'Nutritional Information (Typical values)', 'Per 100 g Per serve % RDA', 'Energy 900 kcal 4.5', 'Total Fat 100 g 14.9', 'Trans fat 0 g 0', 'Cholesterol 0 mg 0'];
const labelText = (conf = 90) => ({ type: 'text', pass: 1, index: 1, text: LABEL_LINES.join('\n'), confidence: conf, lines: LABEL_LINES.map((t) => ({ t, c: conf })) });
test('nutrient claims Cannot check on the page: the pack read looks for the nutrition table, the rows pass, and the compare comes free', async () => {
  const chrome = chromeWithPorts({ settings: { autoCompare: false } });
  const r = runContent(OIL_PAGE(), url('B0SYNTH050'), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1, 'auto-read runs for the nutrient claims even with Auto-compare off');
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent[0].want)), { ingredients: true, nutrition: true, disclaimer: false });
  assert.match(r.shadow.textContent, /Checking pack images\u2026/, 'a pending claim shows under its own headline');
  assert.doesNotMatch(r.shadow.textContent, /no declared cholesterol value/, 'not Cannot check while the job is running');
  const sourceLines = [...new Set([...r.shadow.querySelectorAll('.chip')].map((c) => c.parentNode.textContent))];
  assert.deepEqual(sourceLines, ['Product details: Specialty', 'Product details: Specialty \u00b7 Description'], 'sources are deduped and joined with a middle dot');
  finish(chrome.ports[0], [labelText()]);
  await tick();
  const m = msgs(r);
  assert.ok(m.some((x) => /^\u2713 Label says 'Trans Fat Free'.* \u2014 pack image shows trans fat 0 g per 100 g, which meets the limit\.$/.test(x)), m.join(' | '));
  assert.ok(m.some((x) => /^\u2713 Label says 'Cholesterol Free'.* \u2014 pack image shows cholesterol 0 mg per 100 g, which meets the limit\.$/.test(x)), m.join(' | '));
  assert.match(r.shadow.textContent, /Read on the pack: "Trans fat 0 g 0" \(gallery image 1\)/);
  assert.ok(byText(r, 'Open the pack image'));
  assert.match(r.shadow.querySelector('.pill').textContent, /checks passed \(pack read by OCR\)/);
  // the pack nutrition table: rows read clearly, pack per 100 g, no per-serve column (the % RDA numbers have no unit)
  const table = r.shadow.querySelector('details.packnut');
  assert.match(table.querySelector('summary').textContent, /^Nutrition from pack \(read by OCR \u2014 check the photo\)$/);
  const cells = [...table.querySelectorAll('tr')].map((tr) => [...tr.children].map((c) => c.textContent));
  assert.deepEqual(cells, [['Nutrient', 'Pack per 100 g'], ['Energy', '900 kcal'], ['Total fat', '100 g'], ['Trans fat', '0 g'], ['Cholesterol', '0 mg']]);
  // the same OCR result also compares page and pack ingredients, at no extra OCR cost
  assert.equal(chrome.ports.length, 1);
  assert.match(r.shadow.querySelector('.matchnote').textContent, /Ingredients match pack/);
  assert.ok(!/OFF|off-claims|lab value/.test(r.shadow.textContent));
});
test('matrix (a) Auto-read on, Auto-compare on: one job wants ingredients, nutrition and the disclaimer search as the page needs', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: true, autoCompare: true } });
  runContent(OIL_PAGE(), url('B0SYNTH051'), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent[0].want)), { ingredients: true, nutrition: true, disclaimer: false });
});
test('matrix (b) Auto-read off, Auto-compare on, page ingredients and an uncheckable nutrient claim: the job wants ingredients only', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: false, autoCompare: true } });
  const r = runContent(OIL_PAGE(), url('B0SYNTH052'), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1, 'compare still runs');
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent[0].want)), { ingredients: true, nutrition: false, disclaimer: false });
  finish(chrome.ports[0], [labelText()]);
  await tick();
  assert.match(r.shadow.querySelector('.matchnote').textContent, /Ingredients match pack/);
});
test('matrix (c) Auto-read on, Auto-compare off: validation reads nutrition; no comparison output until the button is clicked', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: true, autoCompare: false } });
  const r = runContent(OIL_PAGE(), url('B0SYNTH053'), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent[0].want)), { ingredients: true, nutrition: true, disclaimer: false });
  finish(chrome.ports[0], [labelText()]);
  await tick();
  assert.ok(msgs(r).some((x) => /pack image shows/.test(x)));
});
test('matrix (d) both off: no automatic OCR; a click reads everything', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: false, autoCompare: false } });
  const r = runContent(OIL_PAGE(), url('B0SYNTH054'), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 0);
  byText(r, 'Compare with pack').click();
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent[0].want)), { ingredients: true, nutrition: true, disclaimer: false });
});
test('pack nutrition rows below the confidence floor are not used: the claims stay Cannot check', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(OIL_PAGE(), url('B0SYNTH052'), { chrome });
  await tick();
  finish(chrome.ports[0], [labelText(60)]);
  await tick();
  assert.ok(!/which meets the limit/.test(r.shadow.textContent));
  assert.match(r.shadow.textContent, /no nutrition values on this page/);
  assert.match(r.shadow.textContent, /No nutrition table was read clearly from the pack images\./);
  assert.equal(r.shadow.querySelector('details.packnut'), null);
});
test('Reg 6(1)(b): the pack read searches all gallery text for the statement; found, or not found once every image was read', async () => {
  const sugarPage = page('Juice No Added Sugar', 'Water, apple pulp, milk solids');
  const chrome = chromeWithPorts({ settings: { autoCompare: false } });
  const r = runContent(sugarPage, url('B0SYNTH053'), { chrome });
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent[0].want)), { ingredients: true, nutrition: false, disclaimer: true });
  finish(chrome.ports[0], [pack('Best before 6 months. CONTALNS NATURALY OCCURING SUGARS', 80)], false);
  await tick();
  const note = msgs(r).find((x) => /^Note:/.test(x));
  assert.match(note, /the pack image shows 'Contains naturally occurring sugars' \(read by OCR\)\./);
  assert.match(r.shadow.textContent, /Read from gallery image 1\./);
  const c2 = chromeWithPorts({ settings: { autoCompare: false } });
  const r2 = runContent(sugarPage, url('B0SYNTH054'), { chrome: c2 });
  await tick();
  finish(c2.ports[0], [pack('Best before 6 months', 80)], false);
  await tick();
  assert.match(msgs(r2).find((x) => /^Note:/.test(x)), /not found on the page or the pack images read\./);
  assert.equal(r2.shadow.querySelectorAll('.block.mismatch').length, 0, 'never a mismatch');
});
test('assessDifference: Farmley-like pack-only honey, synonyms, plurals, OCR noise, thresholds', () => {
  const page1 = 'Dates, Almonds, Pista, Cashews, Ghee';
  assert.equal(assessDifference(page1, 'Dates, Almonds, Cashew Nuts, Pistachios, Ghee').differs, false, 'synonyms and plurals');
  const honey = assessDifference(page1, 'Dates, Almonds, Cashew Nuts, Pistachios, Ghee, Honey (0.5%)');
  assert.equal(honey.differs, true);
  assert.deepEqual(honey.onlyOnPack, ['Honey']);
  assert.deepEqual(honey.claimTerms, ['Honey']);
  assert.equal(assessDifference('Oats, Maltodextrin, Almonds', 'Oats, Matodextrin, Almond').differs, false, 'OCR noise');
  assert.equal(assessDifference('Oats, Salt', 'Oats, Salt, Cinnamon').differs, false, 'one non-claim word is below the threshold');
  assert.equal(assessDifference('Oats, Salt', 'Oats, Salt, Cinnamon, Cardamom').differs, true, 'two substantive words');
  assert.equal(assessDifference('Oats, Salt', 'Oats, Salt, Preservative (INS 211)').differs, true, 'preservative on one side only');
  assert.equal(assessDifference('Oats, Cane Sugar', 'Oats').differs, true);
  assert.equal(assessDifference('Date, Oats', 'Dates, Oats').differs, false);
  assert.deepEqual(diffIngredients('Oats, Honey, Salt', 'Oats, Cane Sugar, Salt'), { onlyOnPack: ['Cane Sugar'], onlyOnPage: ['Honey'] });
});
test('built script loads with no chrome object and with hostile page text', () => {
  const d = dom(syntheticHtml('xss'), url());
  d.window.eval(CONTENT_JS());
  assert.ok(d.window.document.querySelector('[data-claimcheck="host"]'));
});
