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
  assert.deepEqual(JSON.parse(JSON.stringify(chrome.ports[0].sent)), [{ type: 'start', urls: [IMG] }]);
  assert.match(r.shadow.textContent, /Reading pack images/);
  const port = chrome.ports[0];
  port.emit({ type: 'progress', pass: 1, index: 1, total: 1 });
  port.emit(pack('INGREDIENTS: Oats, Jaggery, Palm Oil, Salt, Cocoa', 50));
  port.emit({ type: 'found', index: 1 });
  assert.match(r.shadow.textContent, /Quick read \(lower accuracy\)/);
  assert.match(msgs(r)[0], /^Possible mismatch \(from image\): label says 'No Added Sugar'/);
  const host = r.document.querySelector('[data-claimcheck="host"]');
  port.emit(pack('INGREDIENTS: Oats, Jaggery, Palm Oil, Salt, Cocoa', 80, 2));
  port.emit({ type: 'done', found: true });
  await tick();
  assert.equal(r.document.querySelector('[data-claimcheck="host"]'), host, 'updated in place, same node');
  assert.match(r.shadow.textContent, /Refined read/);
  assert.match(r.shadow.textContent, /Read from pack image \(OCR\) \u2014 may contain errors/);
  assert.ok([...r.shadow.querySelectorAll('pre')].some((p) => /Jaggery/.test(p.textContent)));
  const cached = chrome.store['ocr:B0SYNTH001'];
  assert.equal(cached.found, true);
  assert.equal(cached.refined, true);
});
test('nothing found: neutral wording, never "no mismatch"; negative result is cached', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', ''), url(), { chrome });
  await tick();
  finish(chrome.ports[0], [pack('just a banner')], false);
  await tick();
  assert.match(r.shadow.textContent, /Could not find an ingredients list in pack images \u2014 could not verify/);
  assert.ok(!/No conflict found/.test(r.shadow.textContent));
  assert.equal(chrome.store['ocr:B0SYNTH001'].found, false);
});
test('low-confidence OCR text never produces "no conflict"', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Preservatives', ''), url(), { chrome });
  await tick();
  finish(chrome.ports[0], [pack('Ingredients: Oats, Almonds, Walnuts, Salt, Cocoa', 55)]);
  await tick();
  assert.ok(!/No conflict found/.test(r.shadow.textContent));
  assert.match(r.shadow.textContent, /Could not verify: the pack image text was read with low confidence/);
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
  const pos = chromeWithPorts({ 'ocr:B0SYNTH001': { ts: Date.now(), found: true, text: 'Oats, Jaggery, Salt', snippet: 'Oats, Jaggery, Salt', refined: true, confidence: 90, imageIndex: 1 } });
  const r = runContent(page('Muesli No Added Sugar', ''), url(), { chrome: pos });
  await tick();
  assert.equal(pos.ports.length, 0);
  assert.match(msgs(r)[0], /^Possible mismatch \(from image\)/);
  const neg = chromeWithPorts({ 'ocr:B0SYNTH001': { ts: Date.now(), found: false } });
  const r2 = runContent(page('Muesli No Added Sugar', ''), url(), { chrome: neg });
  await tick();
  assert.equal(neg.ports.length, 0);
  assert.match(r2.shadow.textContent, /could not verify/);
  const old = chromeWithPorts({ 'ocr:B0SYNTH001': { ts: Date.now() - 40 * 86400000, found: true, text: 'Oats', snippet: 'Oats' } });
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
  assert.match(before[0], /^No conflict found/);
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
  assert.match(alert.textContent, /Page and pack ingredients differ \(read by OCR \u2014 check the photo\)/);
  assert.match(alert.textContent, /On the pack image, not in the page text: Honey/);
  assert.match(alert.textContent, /gallery image 1/);
  assert.match(r.shadow.querySelector('.pill').textContent, /page and pack differ/);
  assert.equal(r.shadow.querySelector('.pill').getAttribute('data-cc-top'), 'none', 'not a rules finding');
  assert.ok(/^No conflict found/.test(msgs(r).find((m) => /label says/.test(m))), 'rule results unchanged');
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
test('page text present and a claim, Auto-compare off (default): no image request until Compare with pack is clicked', async () => {
  const chrome = chromeWithPorts();
  const r = runContent(page('Muesli No Added Sugar', PAGE_TEXT), url(), { chrome });
  await tick();
  assert.equal(chrome.ports.length, 0, 'no OCR, no image download');
  byText(r, 'Compare with pack').click();
  await tick();
  assert.equal(chrome.ports.length, 1);
});
test('auto-read off with page text: no OCR, Compare with pack button runs it on click', async () => {
  const chrome = chromeWithPorts({ settings: { autoRead: false } });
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
