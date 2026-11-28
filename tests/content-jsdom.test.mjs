// Layer 2: the BUILT extension/content.js is evaluated inside a jsdom page and its Shadow DOM is inspected.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { amazonHtml, syntheticHtml, injectClaim, dom, runContent, makeChrome, pageUrl, CONTENT_JS } from './helpers.mjs';

const withClaim = (asin, phrase) => {
  const d = dom(amazonHtml(asin), pageUrl(asin));
  injectClaim(d.window.document, phrase);
  return d.window.document.documentElement.outerHTML;
};
const msgs = (shadow) => [...shadow.querySelectorAll('p.msg')].map((p) => p.textContent);
const pill = (shadow) => shadow.querySelector('button.pill');
const marks = (el) => [...el.querySelectorAll('mark')].map((m) => m.textContent);

// the footer shows the first 7 characters of the synced rules hash
const RULES_SHA = JSON.parse(readFileSync(new URL('../src/vendor/rules.SOURCE.json', import.meta.url), 'utf8')).sha256;
test('B0SYNTH001 (claim injected): possible mismatch sentence with highlighted words', () => {
  const r = runContent(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  assert.ok(r.host, 'host exists');
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: 1 possible mismatch');
  const first = r.shadow.querySelector('p.msg');
  assert.match(first.textContent, /^Label says 'No Added Sugar' \(.+\) \u2014 but ingredients list '.*Date Syrup.*', '.*Jaggery.*'.*\.$/);
  assert.ok(marks(first).includes('Date Syrup') && marks(first).includes('Jaggery'));
  assert.ok(!msgs(r.shadow).some((m) => /Raisins|Cranberries/i.test(m)), 'whole dried fruit is not flagged or listed');
});
test('rule citation is shown with regulation, sub-clause and Version IV date; no "unverified" text anywhere', () => {
  const r = runContent(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  const rule = r.shadow.querySelector('details.rule').textContent;
  assert.match(rule, /Rule used: No added sugar/);
  assert.match(rule, /FSS \(Advertising and Claims\) Regulations, 2018, compendium Version IV \(14\.12\.2022\), Reg 6\(1\)\(a\)\(i\)-\(iv\) and 6\(1\)\(b\)/);
  assert.ok(!/unverified/i.test(r.shadow.textContent));
});
test('protein rule shows the Schedule I citation, the RDA assumption and why 46 g is used', () => {
  const d = dom(amazonHtml('B0SYNTH003'), pageUrl('B0SYNTH003'));
  injectClaim(d.window.document, 'High Protein');
  const p = d.window.document.createElement('p'); p.textContent = 'Protein 10 G per 100 g';
  d.window.document.querySelector('#productDescription').appendChild(p);
  const r = runContent(d.window.document.documentElement.outerHTML, pageUrl('B0SYNTH003'));
  const rules = [...r.shadow.querySelectorAll('details.rule')].map((x) => x.textContent);
  const protein = rules.find((x) => /Rule used: High protein/.test(x));
  assert.match(protein, /Schedule I item 11 \(Protein\)/);
  assert.match(protein, /Version IV \(14\.12\.2022\)/);
  assert.match(protein, /the regulation names no reference person/);
  assert.match(protein, /about 46 g for an adult woman and about 54 g for an adult man/);
  assert.match(protein, /benefit of the doubt/);
  assert.ok(msgs(r.shadow).some((m) => /^Note: label says 'High Protein'.* \u2014 borderline: protein 10 g per 100 g passes at RDA 46 g \(adult woman\) but would fail at 54 g \(adult man, needs 10\.8 g\)\.$/.test(m)));
});
test('sweetener Info note is rendered, names the sweetener, is not a mismatch and has no Wrong flag? button', () => {
  const r = runContent(syntheticHtml('sweetener'), pageUrl());
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: ✓ 1 check passed');
  assert.notEqual(pill(r.shadow).getAttribute('data-cc-top'), 'mismatch');
  const m = msgs(r.shadow);
  assert.ok(m.some((x) => /^Info: label says 'Zero Sugar'.* \u2014 ingredients contain 'sucralose', 'maltitol' \(a sweetener, not a sugar\)\.$/.test(x)), m.join(' | '));
  assert.ok(m.some((x) => /^\u2713 Label says 'Zero Sugar'.* \u2014 no conflict found in the nutrition on this page\.$/.test(x)));
  assert.equal(r.shadow.querySelector('.block.info button.btn'), null);
  const det = [...r.shadow.querySelectorAll('details')].find((d) => /Ingredients text read from this page/.test(d.textContent));
  assert.ok(marks(det).includes('Sucralose') && marks(det).includes('maltitol'));
});
test('nutrient claim mismatch and Cannot check render with the values or reason', () => {
  const d = dom(syntheticHtml('sweetener'), pageUrl());
  d.window.document.querySelector('#productTitle').textContent = 'Low Fat Cocoa Bites with Probiotics';
  const r = runContent(d.window.document.documentElement.outerHTML, pageUrl());
  const m = msgs(r.shadow);
  assert.ok(m.some((x) => /^Label says 'Low Fat'.* \u2014 but fat is 30 g per 100 g \(needs at most 3 g\)\.$/.test(x)), m.join(' | '));
  assert.ok(m.some((x) => /^Can't check '.*' from page text \u2014 needs a count of colony forming units \(CFU\) per recommended daily serving, a lab test\.$/.test(x)));
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: 1 possible mismatch');
});test('ingredients footer shows source and highlights matched words; footer names rules commit', () => {
  const r = runContent(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  const det = [...r.shadow.querySelectorAll('details')].find((d) => /Ingredients text read from this page/.test(d.textContent));
  assert.match(det.querySelector('summary').textContent, /source: Important information/);
  assert.ok(marks(det).includes('Jaggery'));
  // The footer names the public rules by the first 7 characters of the vendored rules file's sha256, not the private repo.
  assert.equal(r.shadow.querySelector('p.foot').textContent, `Text only. Not legal advice. Rules: ClaimCheck rules ${RULES_SHA.slice(0, 7)}.`);
  assert.ok(!/off-claims|\bOFF\b|Open Food Facts/.test(r.shadow.textContent));
});
test('B0SYNTH002 synthetic page ("No Refined Sugar" and "Lactose Free" in the title): never a mismatch, "No Refined Sugar" shows nothing, lactose is Cannot check', () => {
  const r = runContent(amazonHtml('B0SYNTH002'), pageUrl('B0SYNTH002'));
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: Nothing checkable');
  assert.equal(r.shadow.querySelectorAll('.block.mismatch').length, 0);
  const m2 = msgs(r.shadow);
  assert.equal(m2.length, 2);
  assert.match(m2[0], /^Can't check '.*' from page text \u2014 no nutrition values on this page\.$/);
  assert.match(m2[1], /^Can't check 'Lactose Free' from page text \u2014 lactose must not exceed 0\.1 per cent\., a lab test\.$/);
  assert.ok(!/refined/i.test(msgs(r.shadow).join(' ')));
});
test('B0SYNTH002 with "No Added Sugar" injected: mismatch on date paste', () => {
  const r = runContent(withClaim('B0SYNTH002', 'No Added Sugar'), pageUrl('B0SYNTH002'));
  assert.match(r.shadow.querySelector('p.msg').textContent, /ingredients list 'Date Paste'/);
});
test('B0SYNTH003 title claim: mismatch on honey', () => {
  const r = runContent(amazonHtml('B0SYNTH003'), pageUrl('B0SYNTH003'));
  assert.match(r.shadow.querySelector('p.msg').textContent, /^Label says 'No Added Sugar'.* \u2014 but ingredients list 'Honey'/);
});
test('B0SYNTH003 high protein cases', () => {
  let html = withClaim('B0SYNTH003', 'High Protein');
  assert.ok(msgs(runContent(html, pageUrl('B0SYNTH003')).shadow).some((x) => /no nutrition values on this page/.test(x)));
  const d = dom(amazonHtml('B0SYNTH003'), pageUrl('B0SYNTH003'));
  injectClaim(d.window.document, 'High Protein');
  const p = d.window.document.createElement('p'); p.textContent = 'Protein 8.9 G per 100 g';
  d.window.document.querySelector('#productDescription').appendChild(p);
  const r = runContent(d.window.document.documentElement.outerHTML, pageUrl('B0SYNTH003'));
  assert.ok(msgs(r.shadow).some((x) => /^Label says 'High Protein'.* \u2014 but protein is 8\.9 g per 100 g \(needs 9\.2 g\), RDA 46 g\.$/.test(x)));
});
test('B0SYNTH004 and B0SYNTH005: claim detected from the title', () => {
  const k = runContent(amazonHtml('B0SYNTH004'), pageUrl('B0SYNTH004'));
  assert.equal(pill(k.shadow).textContent, 'ClaimCheck: 1 note');
  assert.match(k.shadow.querySelector('p.msg').textContent, /^Note: label says '0% Added Sugar'.* \u2014 the page text doesn't show 'Contains naturally occurring sugars'\.$/);
  assert.ok(!/RAISINS/.test(k.shadow.textContent.split('Rule used')[0]), 'whole dried fruit is not listed as a concern');
  const b = runContent(amazonHtml('B0SYNTH005'), pageUrl('B0SYNTH005'));
  assert.equal(pill(b.shadow).textContent, 'ClaimCheck: 1 note');
  assert.ok(msgs(b.shadow).some((m) => /^\u2713 Label says 'no artificial preservatives'/.test(m)));
});
test('no ingredients: "No ingredients text on this page" state', () => {
  const r = runContent(syntheticHtml('no-ingredients'), pageUrl());
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: Nothing checkable');
  assert.match(r.shadow.querySelector('p.msg').textContent, /^Can't check '.*' from page text \u2014 no ingredients text on this page/);
  assert.ok(r.shadow.textContent.includes('No ingredients text on this page'));
});
test('no claim on a /dp/ page: no badge', () => {
  assert.equal(runContent(syntheticHtml('no-claim'), pageUrl()).host, null);
});
test('URL guard: cart, buy, sign-in, account, search and non-Amazon pages show nothing', () => {
  const html = withClaim('B0SYNTH001', 'No Added Sugar');
  for (const u of ['https://www.amazon.in/gp/cart/view.html', 'https://www.amazon.in/gp/buy/spc/handlers/display.html', 'https://www.amazon.in/ap/signin',
    'https://www.amazon.in/gp/your-account/order-history', 'https://www.amazon.in/s?k=muesli', 'https://www.amazon.in/', 'https://www.amazon.in/gp/css/homepage.html',
    'https://www.amazon.in/dp/B0SYNTH001/checkout/x', 'https://example.com/dp/B0SYNTH001', 'https://www.amazon.in/dp/short']) {
    assert.equal(runContent(html, u).host, null, u);
  }
  for (const u of ['https://www.amazon.in/dp/B0SYNTH001', 'https://www.amazon.in/Some-Title/dp/B0SYNTH001/ref=sr_1_1?x=1', 'https://www.amazon.in/gp/product/B0SYNTH001']) {
    assert.ok(runContent(html, u).host, u);
  }
});
test('Dismiss removes the host; Escape closes the panel; pill toggles it', () => {
  const r = runContent(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  const panel = r.shadow.querySelector('.panel');
  assert.equal(panel.hidden, true);
  pill(r.shadow).click();
  assert.equal(panel.hidden, false);
  assert.equal(pill(r.shadow).getAttribute('aria-expanded'), 'true');
  r.shadow.querySelector('.wrap').dispatchEvent(new r.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
  assert.equal(panel.hidden, true);
  [...r.shadow.querySelectorAll('button')].find((b) => b.textContent === 'Dismiss').click();
  assert.equal(r.document.querySelector('[data-claimcheck="host"]'), null);
});
test('Wrong flag? saves a record under fb:<uuid> in chrome.storage.local, built from state', async () => {
  const chrome = makeChrome();
  const r = runContent(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'), { chrome });
  const flag = [...r.shadow.querySelectorAll('button')].find((b) => b.textContent === 'Wrong flag?');
  flag.click();
  const save = [...r.shadow.querySelectorAll('button')].find((b) => b.textContent === 'Save');
  assert.equal(save.disabled, true, 'Save needs a reason');
  const radio = r.shadow.querySelector('input[type=radio][value="ingredient-not-covered"]');
  radio.checked = true; radio.dispatchEvent(new r.window.Event('change', { bubbles: true }));
  r.shadow.querySelector('textarea').value = 'jaggery is allowed here';
  assert.equal(save.disabled, false);
  save.click();
  await new Promise((res) => setTimeout(res, 20));
  const keys = Object.keys(chrome.store);
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^fb:[0-9a-f-]{36}$/);
  const rec = chrome.store[keys[0]];
  assert.deepEqual([rec.schema, rec.asin, rec.claim, rec.tier, rec.reason, rec.note], [2, 'B0SYNTH001', 'no-added-sugar', 'mismatch', 'ingredient-not-covered', 'jaggery is allowed here']);
  assert.equal(rec.pageUrl, 'https://www.amazon.in/dp/B0SYNTH001');
  assert.ok(rec.terms.includes('Jaggery'));
  assert.ok(r.shadow.textContent.includes('Saved on this device.'));
});
test('Wrong flag? shows an error and keeps the form when storage fails', async () => {
  const r = runContent(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'), { chrome: makeChrome({ failSet: true }) });
  const warn = console.warn; console.warn = () => {};
  try {
    [...r.shadow.querySelectorAll('button')].find((b) => b.textContent === 'Wrong flag?').click();
    const radio = r.shadow.querySelector('input[type=radio][value="other"]');
    radio.dispatchEvent(new r.window.Event('change', { bubbles: true }));
    [...r.shadow.querySelectorAll('button')].find((b) => b.textContent === 'Save').click();
    await new Promise((res) => setTimeout(res, 20));
  } finally { console.warn = warn; }
  assert.ok(r.shadow.textContent.includes('Could not save. Nothing was stored.'));
  assert.ok(r.shadow.querySelector('textarea'), 'form stays so the user can retry');
});
test('XSS fixture: page text is rendered as text, no img/script/svg in the panel, nothing runs', () => {
  const r = runContent(syntheticHtml('xss'), pageUrl());
  assert.ok(r.host);
  assert.equal(r.shadow.querySelectorAll('img, script, svg, iframe, a, object, embed').length, 0);
  const text = r.shadow.textContent;
  assert.ok(text.includes('<img src=x onerror=alert(1)>'), 'literal characters present as text');
  assert.ok(text.includes('<svg onload=window.__pwned=1> Foods'));
  assert.equal(r.window.__pwned, undefined);
  // the real <img onerror> element belongs to the page, not to the panel; the panel never copies it
  for (const e of r.shadow.querySelectorAll('*')) for (const a of e.attributes) assert.ok(!/^on/i.test(a.name), 'no handler attribute: ' + a.name);
  assert.match(r.shadow.querySelector('p.msg').textContent, /ingredients list '(?:honey|jaggery)', '(?:honey|jaggery)'/i);
});
test('the page DOM outside the host is not modified', () => {
  const d = dom(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  const before = d.window.document.body.innerHTML;
  d.window.chrome = makeChrome();
  d.window.eval(CONTENT_JS());
  d.window.document.querySelector('[data-claimcheck="host"]').remove();
  assert.equal(d.window.document.body.innerHTML, before);
});
test('running the script twice keeps a single host', () => {
  const d = dom(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  d.window.chrome = makeChrome();
  d.window.eval(CONTENT_JS()); d.window.eval(CONTENT_JS());
  assert.equal(d.window.document.querySelectorAll('[data-claimcheck="host"]').length, 1);
});
test('wording: no deny-listed words in any fixed UI text (no brand adjectives, scores or rankings)', () => {
  const deny = /\b(best|worst|scam|fake|liar|misleading|fraud|cheat|score|rank|ranking)\b/i;
  const r = runContent(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  // only fixed UI strings: remove the page-derived text (ingredients paragraph, manufacturer line)
  const ingredientsPara = [...r.shadow.querySelectorAll('details:not(.rule) p')].map((p) => p.textContent);
  let fixed = r.shadow.textContent;
  for (const t of ingredientsPara) fixed = fixed.replace(t, '');
  assert.ok(!deny.test(fixed), fixed.match(deny)?.[0]);
  const b = runContent(syntheticHtml('no-ingredients'), pageUrl());
  assert.ok(!deny.test(b.shadow.textContent));
});
test('no network calls: the built script never touches fetch/XHR/beacon at run time', () => {
  const d = dom(withClaim('B0SYNTH001', 'No Added Sugar'), pageUrl('B0SYNTH001'));
  const calls = [];
  d.window.fetch = (...a) => { calls.push('fetch'); };
  d.window.XMLHttpRequest = function () { calls.push('xhr'); };
  d.window.navigator.sendBeacon = () => { calls.push('beacon'); };
  d.window.chrome = makeChrome();
  d.window.eval(CONTENT_JS());
  assert.deepEqual(calls, []);
});