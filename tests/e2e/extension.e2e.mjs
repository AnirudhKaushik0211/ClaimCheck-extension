// Layer 3: real browser test. Pages are served from local fixtures through context.route, so there is no
// traffic to the real Amazon. Run with: npm run test:e2e
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchWithExtension } from './launch.mjs';
import { ROOT } from '../helpers.mjs';

const amazon = (a) => readFileSync(join(ROOT, 'tests/fixtures/amazon', a + '.html'), 'utf8');
const synthetic = (n) => readFileSync(join(ROOT, 'tests/fixtures/synthetic', n + '.html'), 'utf8');
const withClaim = (html, phrase) => html.replace(/<ul[^>]*>/, (m) => m + `<li>${phrase}</li>`);
// The real <img onerror> and <script> elements of the XSS fixture are page markup and would run by themselves
// in a real browser. For this layer only the escaped-text payloads are kept, so anything that runs came from the extension.
const stripPageMarkup = (html) => html.replace(/<img\b[^>]*>/g, '').replace(/<script\b[\s\S]*?<\/script>/g, '');

const CHANNELS = ['msedge', 'chrome'];
const CLAIM_PAGE = withClaim(amazon('B0SYNTH001'), 'No Added Sugar');
const FORMAT_PATHS = ['/Some-Slug/dp/B0SYNTH010/ref=sr_1_1?th=1&psc=1', '/gp/product/B0SYNTH011', '/gp/aw/d/B0SYNTH012', '/gp/aw/dp/B0SYNTH013', '/exec/obidos/ASIN/B0SYNTH014', '/o/B0SYNTH015', '/product/B0SYNTH016', '/some-slug/product/B0SYNTH017', '/dp/B0SYNTH018#reviews', '/gp/product?asin=B0SYNTH019'];
const urlFormatPages = () => Object.fromEntries(FORMAT_PATHS.map((p) => [p.includes('?asin') ? '/gp/product?asin' : p.split(/[?#]/)[0], CLAIM_PAGE]));
const gallery = (img) => `<div id="imgTagWrapperId"><img id="landingImage" data-a-dynamic-image='{"https://m.media-amazon.com/images/I/${img}._SX679_.jpg":[679,679]}'></div>`;
const imagePage = (asin, img) => `<!doctype html><html><body><span id="productTitle">Image Muesli No Added Sugar ${asin}</span>${gallery(img)}<div id="feature-bullets"><ul><li>Crunchy</li></ul></div></body></html>`;
const comparePage = (asin, img) => `<!doctype html><html><body><span id="productTitle">Compare Muesli No Added Sugar ${asin}</span>${gallery(img)}<div id="important-information"><h4>Ingredients:</h4><p>Oats, Almonds, Walnuts, Cashews, Salt.</p><h4>Legal Disclaimer:</h4><p>x</p></div></body></html>`;
const navPage = (title) => `<!doctype html><html><body><span id="productTitle">${title}</span><div id="important-information"><h4>Ingredients:</h4><p>Oats, honey.</p></div></body></html>`;
/** Draws dark-on-light text in a page of the test browser and returns it as PNG bytes. */
async function makePackPng(ctx, lines = ['INGREDIENTS: Oats, Jaggery, Palm Oil,', 'Salt, Cocoa, Almonds.']) {
  const page = await ctx.newPage();
  try {
    await page.goto('https://www.amazon.in/e2e-blank');
    const dataUrl = await page.evaluate((ls) => {
      const c = document.createElement('canvas'); c.width = 1400; c.height = 120 + ls.length * 80;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#000'; g.font = 'bold 44px Arial';
      ls.forEach((l, i) => g.fillText(l, 40, 110 + i * 80));
      return c.toDataURL('image/png');
    }, lines);
    return Buffer.from(dataUrl.split(',')[1], 'base64');
  } finally { await page.close(); }
}
/** A bottle photo: a 1000 x 1000 image with a dark yellow bottle and a narrow white back label in the centre, small text on it. */
async function makeBottlePng(ctx, lines, { font = 'bold 17px Arial', lineH = 26 } = {}) {
  const page = await ctx.newPage();
  try {
    await page.goto('https://www.amazon.in/e2e-blank');
    const dataUrl = await page.evaluate(({ ls, font, lineH }) => {
      const c = document.createElement('canvas'); c.width = 1000; c.height = 1000;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1000, 1000);
      g.fillStyle = '#d9a400'; g.fillRect(330, 120, 340, 840); g.fillStyle = '#1f5f2a'; g.fillRect(440, 40, 120, 90);
      const top = 300; const h = 60 + ls.length * lineH;
      g.fillStyle = '#fff'; g.fillRect(350, top, 300, h);
      g.fillStyle = '#000'; g.font = font;
      ls.forEach((l, i) => g.fillText(l, 362, top + 36 + i * lineH));
      return c.toDataURL('image/png');
    }, { ls: lines, font, lineH });
    return Buffer.from(dataUrl.split(',')[1], 'base64');
  } finally { await page.close(); }
}
const BOTTLE_LINES = ['Ingredients: Cold Pressed Example Oil', 'Store in a dry place.', 'Nutritional Information', 'Per 100 g', 'Energy 900 kcal', 'Total Fat 100 g', 'Saturated Fat 12.1 g', 'Trans fat 0 g', 'Cholesterol 0 mg', 'Sodium 0.5 mg'];
const oilPage = (asin, img) => `<!doctype html><html><body><span id="productTitle">Example Cold Pressed Sunflower Oil 1 L ${asin}</span>${gallery(img)}<table id="productDetails_techSpec_section_1"><tr><th>Specialty</th><td>Trans Fat Free, Cholesterol Free</td></tr></table><div id="important-information"><h4>Ingredients:</h4><p>Cold Pressed Example Oil</p><h4>Legal Disclaimer:</h4><p>x</p></div></body></html>`;
const juicePage = (asin, img) => `<!doctype html><html><body><span id="productTitle">Example Juice No Added Sugar ${asin}</span>${gallery(img)}<div id="important-information"><h4>Ingredients:</h4><p>Water, apple pulp, milk solids.</p><h4>Legal Disclaimer:</h4><p>x</p></div></body></html>`;
const NESTED_LIST = 'Whole Grains (34%) (Rolled Oats, Ragi Flakes, Jowar Flakes, Quinoa Flakes, Brown Rice Flakes}; Protein Blend (25%) {Texturized Soy Protein, Soy Protein Isolate}; Dry Fruits, Nuts & Seeds (22%) {Black Raisin, Cranberry, Almonds, Flax Seeds, Pumpkin Seeds}.';
const nestedPage = (asin, img) => `<!doctype html><html><body><span id="productTitle">Nested Muesli 25g High Protein ${asin}</span>${gallery(img)}<div id="important-information"><h4>Ingredients:</h4><p>${NESTED_LIST}</p><h4>Legal Disclaimer:</h4><p>x</p></div></body></html>`;
const aplusPage = (asin) => `<!doctype html><html><body><span id="productTitle">Aplus Muesli 25g High Protein ${asin}</span><div id="feature-bullets"><ul><li>Crunchy</li></ul></div><div id="aplus"><div class="aplus-v2"><h3>Nutritional Information</h3><table><tr><th>Nutrient</th><th>Per 100 g</th></tr><tr><td>Energy</td><td>380 kcal</td></tr><tr><td>Protein</td><td>25 g</td></tr></table></div></div></body></html>`;
// The Not checkable section remembers its state, so tests open it only when it is closed.
const expandNotCheckable = async (page) => { const d = page.locator('details.notcheck'); if (!(await d.evaluate((e) => e.open))) await d.locator(':scope > summary').click(); };
const shadowText = (page) => page.locator('[data-claimcheck="host"]').evaluate((h) => h.shadowRoot.textContent);
const waitShadow = (page, re) => page.waitForFunction((src) => { const h = document.querySelector('[data-claimcheck="host"]'); return h && new RegExp(src).test(h.shadowRoot.textContent); }, re.source, { timeout: 30000 });
let loadedAny = 0;
const failures = [];

for (const channel of CHANNELS) {
  describe(`real browser: ${channel}`, () => {
    let b, pages = {}, requests = [], cdp, png;
    const imageRequests = [];
    const imageBodies = {};
    before(async () => {
      try { b = await launchWithExtension(channel); } catch (e) { failures.push(e.message); return; }
      loadedAny++;
      console.log(`[e2e] ${channel} ${b.version}: extension loaded by ${b.method}, id ${b.id}`);
      b.ctx.on('request', (r) => requests.push(r.url()));
      // catch-all first (lowest priority): any other http(s) host is aborted and recorded
      await b.ctx.route(/^https?:\/\/(?!www\.amazon\.in\/)/, (r) => { requests.push('BLOCKED ' + r.request().url()); r.abort(); });
      // The offscreen page's image downloads are not seen by context.route, so they are answered through the browser's CDP Fetch domain.
      cdp = await b.ctx.browser().newBrowserCDPSession();
      await cdp.send('Fetch.enable', { patterns: [{ urlPattern: 'https://m.media-amazon.com/images/I/*' }] });
      cdp.on('Fetch.requestPaused', async (e) => {
        const u = e.request.url;
        try {
          if (/^https:\/\/m\.media-amazon\.com\/images\/I\//.test(u)) {
            imageRequests.push(u);
            const body = imageBodies[u.split('/').pop().split('.')[0]] || png;
            await cdp.send('Fetch.fulfillRequest', { requestId: e.requestId, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: 'image/png' }], body: body.toString('base64') });
          } else if (/^(https:\/\/www\.amazon\.in\/|chrome-extension:|data:|blob:)/.test(u)) {
            await cdp.send('Fetch.continueRequest', { requestId: e.requestId });
          } else {
            requests.push('BLOCKED ' + u);
            await cdp.send('Fetch.failRequest', { requestId: e.requestId, errorReason: 'BlockedByClient' });
          }
        } catch { /* target closed */ }
      });
      pages = {
        '/dp/B0SYNTH001': withClaim(amazon('B0SYNTH001'), 'No Added Sugar'),
        '/dp/B0SYNTH002': amazon('B0SYNTH002'),
        '/dp/B0SYNTH003': amazon('B0SYNTH003'),
        '/dp/B0SYNTH004': amazon('B0SYNTH004'),
        '/dp/B0SYNTH005': amazon('B0SYNTH005'),
        '/dp/XSS0000000': stripPageMarkup(synthetic('xss')),
        '/dp/SWEET00000': synthetic('sweetener'),
        '/gp/cart/view.html': withClaim(amazon('B0SYNTH001'), 'No Added Sugar'),
        '/ap/signin': withClaim(amazon('B0SYNTH001'), 'No Added Sugar'),
        '/s': withClaim(amazon('B0SYNTH001'), 'No Added Sugar'),
        ...urlFormatPages(),
        '/dp/B0SYNTH020': synthetic('details-specialty'),
        '/dp/B0SYNTH021': synthetic('description-only-claim'),
        '/dp/B0SYNTH030': imagePage('B0SYNTH030', 'B0SYNTHimg1'),
        '/dp/B0SYNTH031': imagePage('B0SYNTH031', 'B0SYNTHimg2'),
        '/dp/B0SYNTH032': imagePage('B0SYNTH032', 'B0SYNTHimg3'),
        '/dp/B0SYNTH033': comparePage('B0SYNTH033', 'B0SYNTHimg4'),
        '/dp/B0SYNTH034': oilPage('B0SYNTH034', 'B0SYNTHimg5'),
        '/dp/B0SYNTH035': juicePage('B0SYNTH035', 'B0SYNTHimg6'),
        '/dp/B0SYNTH036': nestedPage('B0SYNTH036', 'B0SYNTHimg7'),
        '/dp/B0SYNTH037': aplusPage('B0SYNTH037'),
        '/dp/B0SYNTH050': synthetic('vegan-whey'),
        '/dp/B0SYNTH051': synthetic('natural-muesli'),
        '/dp/B0SYNTH052': synthetic('organic-jaggery'),
        '/dp/B0SYNTH053': synthetic('vegan-pass'),
        '/dp/B0SYNTH040': navPage('Nav Muesli No Added Sugar'),
        '/dp/B0SYNTH041': navPage('Nav Muesli No Added Sugar'),
        '/gp/buy/spc/handlers/display.html': withClaim(amazon('B0SYNTH001'), 'No Added Sugar'),
        '/hz/wishlist/ls': withClaim(amazon('B0SYNTH001'), 'No Added Sugar')
      };
      await b.ctx.route(/^https:\/\/www\.amazon\.in\//, (r) => {
        const u = new URL(r.request().url());
        const body = pages[u.pathname] || (u.pathname === '/gp/product' && u.searchParams.get('asin') === 'B0SYNTH019' ? pages['/gp/product?asin'] : null);
        if (body) r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
        else r.fulfill({ status: 404, contentType: 'text/plain', body: 'not a fixture' });
      });
      // Pack images are drawn in a fixture page, so only after the www.amazon.in route is in place (no real traffic).
      png = await makePackPng(b.ctx);
      imageBodies.B0SYNTHimg3 = await makePackPng(b.ctx, ['Nothing to read here']);
      imageBodies.B0SYNTHimg4 = await makePackPng(b.ctx, ['INGREDIENTS: Oats, Almonds, Walnuts,', 'Cashews, Honey, Salt.']);
      imageBodies.B0SYNTHimg7 = await makePackPng(b.ctx, ['INGREDIENTS: Whole Grains (Rolled Oats,', 'Ragi Flakes, Jowar Flakes,']);
      imageBodies.B0SYNTHimg5 = await makeBottlePng(b.ctx, BOTTLE_LINES);
      imageBodies.B0SYNTHimg6 = await makeBottlePng(b.ctx, ['Ingredients: Water, Apple Pulp,', 'Milk Solids.', 'Contains naturally occurring sugars.', 'Store in a cool place.'], { font: '15px Arial', lineH: 22 });
    });
    after(async () => { if (b) { writeFileSync(join(ROOT, '.tmp', `e2e-requests-${channel}.txt`), requests.join('\n')); await b.close(); } });

    const open = async (path) => {
      const page = await b.ctx.newPage();
      await page.goto('https://www.amazon.in' + path);
      await page.waitForTimeout(600);
      return page;
    };
    const resetUiState = async () => { const o = await b.ctx.newPage(); await o.goto(`chrome-extension://${b.id}/options.html`); await o.evaluate(() => new Promise((r) => chrome.storage.local.remove('uiState', r))); await o.close(); };
    const skipIfNotLoaded = (t) => { if (!b) { t.skip('extension not loaded in ' + channel); return true; } return false; };

    test('B0SYNTH001 (claim injected): pill, panel and mismatch sentence', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH001');
      const pill = page.locator('button.pill');
      assert.equal(await pill.innerText(), 'ClaimCheck: 1 possible mismatch');
      await pill.click();
      const msg = await page.locator('p.msg').first().innerText();
      assert.match(msg, /^Label says 'No Added Sugar'.* \u2014 but ingredients list '.*Date Syrup.*', '.*Jaggery.*'/);
      assert.deepEqual((await page.locator('p.msg').first().locator('mark').allInnerTexts()).slice(0, 2).sort(), ['Date Syrup', 'Jaggery']);
      const rule = await page.locator('details.rule').first().evaluate((e) => e.textContent);
      assert.match(rule, /Reg 6\(1\)\(a\)\(i\)-\(iv\) and 6\(1\)\(b\)/);
      assert.match(rule, /Version IV \(14\.12\.2022\)/);
      assert.ok(!/unverified/i.test(rule));
      await page.close();
    });
    test('claims on the other fixtures', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const p1 = await open('/dp/B0SYNTH002');
      // 'No Refined Sugar' shows nothing and is never a mismatch; only the 'Lactose Free' title claim shows, as Cannot check
      assert.equal(await p1.locator('button.pill').innerText(), 'ClaimCheck: Nothing checkable');
      assert.equal(await p1.locator('.block.mismatch').count(), 0);
      await p1.locator('button.pill').click();
      await expandNotCheckable(p1);
      const lm = await p1.locator('p.msg').allInnerTexts();
      assert.equal(lm.length, 2);
      assert.match(lm[0], /^Can't check '.*' from page text \u2014 no nutrition values on this page\.$/);
      assert.match(lm[1], /^Can't check 'Lactose Free' from page text \u2014 lactose must not exceed 0\.1 per cent\., a lab test\.$/);
      const p2 = await open('/dp/B0SYNTH003');
      assert.match(await p2.locator('p.msg').first().innerText(), /Label says 'No Added Sugar'.* \u2014 but ingredients list 'Honey'/);
      const p3 = await open('/dp/B0SYNTH004');
      assert.equal(await p3.locator('button.pill').innerText(), 'ClaimCheck: 1 note');
      const p4 = await open('/dp/B0SYNTH005');
      assert.equal(await p4.locator('button.pill').innerText(), 'ClaimCheck: 1 note');
      // owner decision: a sweetener is an Info note naming it, never a mismatch
      const p5 = await open('/dp/SWEET00000');
      assert.equal(await p5.locator('button.pill').innerText(), 'ClaimCheck: \u2713 1 check passed');
      await p5.locator('button.pill').click();
      assert.match(await p5.locator('.block.info p.msg').innerText(), /ingredients contain 'sucralose', 'maltitol' \(a sweetener, not a sugar\)\./);
      assert.equal(await p5.locator('.block.mismatch').count(), 0);
      for (const p of [p1, p2, p3, p4, p5]) await p.close();
    });
    test('XSS fixture: payload shown as text, nothing runs in the page', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/XSS0000000');
      await page.locator('button.pill').click();
      assert.equal(await page.evaluate(() => window.__pwned), undefined);
      assert.equal(await page.evaluate(() => document.querySelectorAll('img, svg').length), 0);
      assert.ok((await page.locator('[data-claimcheck="host"]').evaluate((h) => h.shadowRoot.textContent)).includes('<img src=x onerror=alert(1)>'));
      assert.equal(await page.locator('[data-claimcheck="host"]').evaluate((h) => h.shadowRoot.querySelectorAll('img, svg, script').length), 0);
      await page.close();
    });
    test('every supported product URL format shows the pill', async (t) => {
      if (skipIfNotLoaded(t)) return;
      for (const path of FORMAT_PATHS) {
        const page = await open(path);
        assert.match(await page.locator('button.pill').innerText(), /^ClaimCheck: 1 possible mismatch/, path);
        await page.close();
      }
    });
    test('a Specialty row claim shows its source chip; a description-only claim shows the caution', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const p1 = await open('/dp/B0SYNTH020');
      await p1.locator('button.pill').click();
      assert.ok((await p1.locator('.chip').allInnerTexts()).includes('Product details: Specialty'));
      const p2 = await open('/dp/B0SYNTH021');
      await p2.locator('button.pill').click();
      assert.ok((await p2.locator('.chip').allInnerTexts()).includes('Description'));
      assert.match(await p2.locator('.panel').innerText(), /This claim appears only in the description, which sometimes covers other variants\./);
      await p1.close(); await p2.close();
    });
    test('in-page navigation to another ASIN replaces the badge once', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH040');
      const before = await page.locator('[data-claimcheck="host"]').count();
      assert.equal(before, 1);
      await page.evaluate(() => { document.querySelector('[data-claimcheck="host"]').setAttribute('data-e2e-old', '1'); document.querySelector('#productTitle').textContent = 'Other Bites Zero Sugar'; history.pushState({}, '', '/dp/B0SYNTH041'); });
      await page.waitForFunction(() => document.querySelector('[data-claimcheck="host"]') && !document.querySelector('[data-e2e-old]'), null, { timeout: 5000 });
      assert.equal(await page.locator('[data-claimcheck="host"]').count(), 1);
      assert.match(await page.locator('[data-claimcheck="host"]').evaluate((h) => h.shadowRoot.textContent), /Zero Sugar/);
      await page.close();
    });
    test('OCR: with auto-read on, a claim and no ingredients text reads the pack image by itself', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const n0 = imageRequests.length;
      const page = await open('/dp/B0SYNTH030');
      await page.locator('button.pill').click();
      await waitShadow(page, /Read from pack image \(OCR\) \u2014 may contain errors/);
      const text = await shadowText(page);
      assert.match(text, /Possible mismatch \(from image\)[\s\S]*Label says 'No Added Sugar'.* \u2014 but ingredients list '.*Jaggery/i);
      assert.match(await page.locator('pre.snip').first().innerText(), /Jaggery/i);
      assert.match(text, /Quick read|Refined read/);
      assert.equal(imageRequests.length - n0, 1);
      // a second visit uses the cache: no image request
      const again = await open('/dp/B0SYNTH030');
      await again.locator('button.pill').click();
      await waitShadow(again, /Read from pack image/);
      assert.equal(imageRequests.length - n0, 1);
      await page.close(); await again.close();
    });
    test('OCR: Cancel stops the job, and Auto-read off means no image request until Read pack images is clicked', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const opt = await b.ctx.newPage();
      await opt.goto(`chrome-extension://${b.id}/options.html`);
      await opt.locator('#autoRead').uncheck();
      await opt.waitForTimeout(200);
      const n0 = imageRequests.length;
      const page = await open('/dp/B0SYNTH031');
      await page.waitForTimeout(800);
      assert.equal(imageRequests.length, n0, 'no image request while auto-read is off');
      await page.locator('button.pill').click();
      await waitShadow(page, /Auto-read pack images is off in options/);
      await page.getByRole('button', { name: 'Read pack images' }).click();
      await waitShadow(page, /Read from pack image \(OCR\)/);
      assert.equal(imageRequests.length, n0 + 1);
      await opt.locator('#autoRead').check();
      await opt.waitForTimeout(200);
      const p3 = await open('/dp/B0SYNTH032');
      await p3.locator('button.pill').click();
      const cancel = p3.getByRole('button', { name: 'Cancel' });
      if (await cancel.count()) {
        await cancel.click();
        await waitShadow(p3, /Reading pack images was cancelled|could not verify/);
      }
      await page.close(); await p3.close(); await opt.close();
    });
    test('Auto-read off, Auto-compare on: the pack is still read for the ingredients comparison, wanting ingredients only', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const opt = await b.ctx.newPage();
      await opt.goto(`chrome-extension://${b.id}/options.html`);
      await opt.locator('#autoRead').uncheck();
      await opt.waitForTimeout(200);
      const n0 = imageRequests.length;
      const page = await open('/dp/B0SYNTH033');
      await page.locator('button.pill').click();
      await waitShadow(page, /Ingredients match pack|Page ingredients vs pack image/);
      assert.equal(imageRequests.length - n0, 1, 'one image read for the comparison');
      await opt.locator('#autoRead').check();
      await opt.waitForTimeout(200);
      await page.close(); await opt.close();
    });
    test('Auto-compare (on by default): honey only on the pack shows the neutral Page and pack differ alert without a click', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH033');
      await page.locator('button.pill').click();
      await waitShadow(page, /Page ingredients vs pack image/);
      const text = await shadowText(page);
      assert.match(text, /Page ingredients vs pack image: they differ \(read by OCR; check the photo\)\./);
      assert.match(text, /On the pack image, not in the page text: Honey/i);
      assert.ok(!/inaccurate/i.test(text));
      assert.equal(await page.locator('.block.mismatch').count(), 0, 'not a rules finding');
      await page.close();
    });
    test('nested-bracket page list and a pack image showing only half of it: no differ alert, a neutral info line', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH036');
      await page.locator('button.pill').click();
      await waitShadow(page, /Pack ingredients read only in part; not compared/);
      const text = await shadowText(page);
      assert.ok(!/Page ingredients vs pack image/.test(text));
      assert.ok(!/In the page text, not on the pack image/.test(text));
      assert.equal(await page.locator('button.pill[data-cc-differ]').count(), 0);
      await page.close();
    });
    test('A+ nutrition table (Protein 25 g per 100 g): High Protein is consistent and the title 25g is not used', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH037');
      assert.equal(await page.locator('button.pill').innerText(), 'ClaimCheck: \u2713 1 check passed');
      await page.locator('button.pill').click();
      const text = await shadowText(page);
      assert.match(text, /no conflict found in the nutrition on this page/);
      assert.ok(!/Title mentions/.test(text));
      await page.close();
    });
    test('nutrition from a bottle-style pack image: Trans Fat Free and Cholesterol Free read from pack, table shown, compare without a click', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const n0 = imageRequests.length;
      const page = await open('/dp/B0SYNTH034');
      await page.locator('button.pill').click();
      await waitShadow(page, /which meets the limit[\s\S]*which meets the limit/);
      await waitShadow(page, /Ingredients match pack|Page ingredients vs pack image/);
      const text = await shadowText(page);
      assert.match(text, /\u2713 Label says 'Trans Fat Free'.* \u2014 pack image shows trans fat 0 g per 100 g, which meets the limit\./);
      assert.match(text, /\u2713 Label says 'Cholesterol Free'.* \u2014 pack image shows cholesterol 0 mg per 100 g, which meets the limit\./);
      assert.match(text, /Read on the pack: "Trans fat 0 ?g/);
      const rows = await page.locator('details.packnut tr').allInnerTexts();
      const norm = rows.map((r) => r.replace(/\s+/g, ' ').trim());
      for (const want of ['Energy 900 kcal', 'Total fat 100 g', 'Trans fat 0 g', 'Cholesterol 0 mg']) assert.ok(norm.includes(want), `${want} in ${JSON.stringify(norm)}`);
      assert.match(text, /Ingredients match pack \(read by OCR \u2014 check the photo\)/, 'the same OCR read compares page and pack ingredients, with no click');
      assert.equal(imageRequests.length - n0, 1, 'one image, one download');
      assert.ok(!/off-claims|lab value|\bOFF\b/.test(text));
      assert.match(text, /Rules: ClaimCheck rules [0-9a-f]{7}\./);
      await page.close();
    });
    test('Reg 6(1)(b): "Contains naturally occurring sugars" in small text on the pack replaces the page-text note', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH035');
      await page.locator('button.pill').click();
      await waitShadow(page, /the pack image shows 'Contains naturally occurring sugars'|was not found on the page or the pack images read/);
      const text = await shadowText(page);
      assert.match(text, /the pack image shows 'Contains naturally occurring sugars' \(read by OCR\)\./);
      assert.equal(await page.locator('.block.mismatch').count(), 0);
      await page.close();
    });
    test('cart, sign-in, search, buy and wishlist pages show nothing', async (t) => {
      if (skipIfNotLoaded(t)) return;
      for (const p of ['/gp/cart/view.html', '/ap/signin', '/s', '/gp/buy/spc/handlers/display.html', '/hz/wishlist/ls']) {
        const page = await open(p);
        assert.equal(await page.locator('[data-claimcheck="host"]').count(), 0, p);
        await page.close();
      }
    });
    test('Wrong flag? saves locally; options page lists it; Export JSON matches the schema', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH001');
      await page.locator('button.pill').click();
      await page.getByRole('button', { name: 'Wrong flag?' }).first().click();
      await page.locator('input[type=radio][value="ingredient-not-covered"]').check();
      await page.locator('textarea').fill('e2e note');
      await page.getByRole('button', { name: 'Save' }).click();
      await page.waitForFunction(() => document.querySelector('[data-claimcheck="host"]').shadowRoot.textContent.includes('Saved on this device.'));
      await page.close();

      const opt = await b.ctx.newPage();
      await opt.goto(`chrome-extension://${b.id}/options.html`);
      await opt.waitForSelector('#rows tr');
      assert.equal(await opt.locator('#rows tr').count(), 1);
      assert.match(await opt.locator('#rows tr').first().innerText(), /B0SYNTH001[\s\S]*no-added-sugar[\s\S]*e2e note/);
      const [download] = await Promise.all([opt.waitForEvent('download'), opt.click('#export')]);
      assert.match(download.suggestedFilename(), /^claimcheck-feedback-\d{4}-\d{2}-\d{2}\.json$/);
      const data = JSON.parse(readFileSync(await download.path(), 'utf8'));
      assert.equal(data.schema, 'claimcheck-feedback/2');
      assert.equal(data.extensionVersion, '0.3.5');
      assert.equal(data.rulesSource.source, 'off-claims');
      assert.match(data.rulesSource.commit, /^[0-9a-f]{40}$/);
      assert.equal(data.records.length, 1);
      const r = data.records[0];
      assert.deepEqual([r.schema, r.asin, r.claim, r.tier, r.reason, r.note], [2, 'B0SYNTH001', 'no-added-sugar', 'mismatch', 'ingredient-not-covered', 'e2e note']);
      assert.equal(r.pageUrl, 'https://www.amazon.in/dp/B0SYNTH001');
      // the toolbar popup page loads and states the data notice
      const pop = await b.ctx.newPage();
      await pop.goto(`chrome-extension://${b.id}/popup.html`);
      assert.match(await pop.innerText('body'), /Nothing is sent anywhere\. .*downloads the product's own pack images/);
      const hrefs = await pop.locator('#links a').evaluateAll((as) => as.map((a) => [a.textContent, a.href, a.target, a.rel]));
      assert.deepEqual(hrefs, [['Project website', 'https://anirudhkaushik0211.github.io/ClaimCheck-audit/', '_blank', 'noopener noreferrer'], ['Source on GitHub', 'https://github.com/AnirudhKaushik0211/ClaimCheck-extension', '_blank', 'noopener noreferrer']]);
      await pop.close(); await opt.close();
    });
    test('claim families: vegan with whey and natural composite are an apparent inconsistency; organic is cannot check', async (t) => {
      if (skipIfNotLoaded(t)) return;
      for (const path of ['/dp/B0SYNTH050', '/dp/B0SYNTH051']) {
        const page = await open(path);
        assert.match(await page.locator('button.pill').innerText(), /^ClaimCheck: 1 possible mismatch$/, path);
        await page.locator('button.pill').click();
        const msg = await page.locator('.block.mismatch p.msg').first().innerText();
        assert.match(msg, /^Label says '.*' .*\u2014 but /, path);
        assert.doesNotMatch(await shadowText(page), /This may have an explanation|vegan or natural version/);
        assert.doesNotMatch(await shadowText(page), /\b(?:false|lying|fraud|misleading|illegal)\b/i);
        await page.close();
      }
      const vegan = await open('/dp/B0SYNTH050');
      await vegan.locator('button.pill').click();
      assert.match(await vegan.locator('.block.mismatch p.msg').first().innerText(), /ingredients list 'whey protein concentrate'|ingredients list 'whey'/);
      await vegan.close();
      const org = await open('/dp/B0SYNTH052');
      assert.equal(await org.locator('button.pill').innerText(), 'ClaimCheck: Nothing checkable');
      assert.equal(await org.locator('.block.mismatch').count(), 0);
      await org.locator('button.pill').click();
      await expandNotCheckable(org);
      assert.match(await org.locator('p.msg').first().innerText(), /^Can't check '.*Organic' from page text \u2014 organic status rests on certification under NPOP or PGS-India/i);
      await org.close();
    });
    test('panel layout: vegan pass shows a consistent headline and a passed badge; organic-only says Nothing checkable; mismatch says possible mismatch', async (t) => {
      if (skipIfNotLoaded(t)) return;
      await resetUiState();
      const ok = await open('/dp/B0SYNTH053');
      assert.equal(await ok.locator('button.pill').innerText(), 'ClaimCheck: \u2713 1 check passed');
      await ok.locator('button.pill').click();
      assert.match(await ok.locator('.group p.msg').first().innerText(), /^\u2713 Label says '100% Vegan'/);
      assert.equal(await ok.locator('p.unverified').innerText(), 'Not checkable from text: vegan logo, animal testing');
      assert.equal(await ok.locator('details.rule').first().evaluate((d) => d.open), false);
      assert.equal(await ok.locator('p.msg', { hasText: 'Cannot check' }).count(), 0, 'no Cannot check headline for a passed claim');
      await ok.close();
      const org = await open('/dp/B0SYNTH052');
      await org.locator('button.pill').click();
      const section = org.locator('details.notcheck');
      assert.match(await section.locator(':scope > summary').innerText(), /^Not checkable from page text \(1\)$/);
      assert.equal(await section.evaluate((d) => d.open), false);
      assert.equal(await section.locator('p.msg').first().isVisible(), false);
      await section.locator(':scope > summary').click();
      assert.equal(await section.locator('p.msg').first().isVisible(), true);
      await org.waitForTimeout(300);
      await org.close();
      await resetUiState();
      const mm = await open('/dp/B0SYNTH050');
      assert.match(await mm.locator('button.pill').innerText(), /possible mismatch/);
      await mm.close();
    });
    test('the open state of the Not checkable section is kept in chrome.storage.local', async (t) => {
      if (skipIfNotLoaded(t)) return;
      await resetUiState();
      const org = await open('/dp/B0SYNTH052');
      await org.locator('button.pill').click();
      await org.locator('details.notcheck > summary').click();
      await org.waitForTimeout(300);
      const sw = await b.ctx.newPage();
      await sw.goto(`chrome-extension://${b.id}/options.html`);
      assert.deepEqual(await sw.evaluate(() => new Promise((r) => chrome.storage.local.get('uiState', r))), { uiState: { notCheckableOpen: true } });
      await sw.close();
      await org.close();
      const again = await open('/dp/B0SYNTH052');
      await again.locator('button.pill').click();
      await again.waitForTimeout(300);
      assert.equal(await again.locator('details.notcheck').evaluate((d) => d.open), true);
      await again.close();
      await resetUiState();
    });    test('network: only www.amazon.in (served from fixtures) and chrome-extension:// pages; nothing blocked', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const external = requests.filter((u) => !/^(https:\/\/www\.amazon\.in\/|chrome-extension:\/\/|data:|about:|blob:)/.test(u));
      assert.deepEqual(external, [], 'requests to other hosts: ' + external.join(', '));
      assert.ok(imageRequests.length > 0, 'OCR tests downloaded images');
      for (const u of imageRequests) assert.match(u, /^https:\/\/m\.media-amazon\.com\/images\/I\/B0SYNTHimg\d\._SL1500_\.jpg$/);
      assert.ok(requests.some((u) => u.startsWith('https://www.amazon.in/')));
    });
  });
}

test('the extension loaded in at least one real browser', () => {
  assert.ok(loadedAny > 0, 'extension could not be loaded in Edge or Chrome: ' + failures.join(' || '));
});
