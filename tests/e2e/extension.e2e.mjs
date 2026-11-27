// Layer 3: real browser test. Pages are served from local fixtures through context.route, so there is no
// traffic to the real Amazon. Run with: npm run test:e2e
import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
let loadedAny = 0;
const failures = [];

for (const channel of CHANNELS) {
  describe(`real browser: ${channel}`, () => {
    let b, pages = {}, requests = [];
    before(async () => {
      try { b = await launchWithExtension(channel); } catch (e) { failures.push(e.message); return; }
      loadedAny++;
      console.log(`[e2e] ${channel} ${b.version}: extension loaded by ${b.method}, id ${b.id}`);
      b.ctx.on('request', (r) => requests.push(r.url()));
      // catch-all first (lowest priority): any other http(s) host is aborted and recorded
      await b.ctx.route(/^https?:\/\/(?!www\.amazon\.in\/)/, (r) => { requests.push('BLOCKED ' + r.request().url()); r.abort(); });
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
        '/s': withClaim(amazon('B0SYNTH001'), 'No Added Sugar')
      };
      await b.ctx.route(/^https:\/\/www\.amazon\.in\//, (r) => {
        const u = new URL(r.request().url());
        const body = pages[u.pathname];
        if (body) r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body });
        else r.fulfill({ status: 404, contentType: 'text/plain', body: 'not a fixture' });
      });
    });
    after(async () => { if (b) await b.close(); });

    const open = async (path) => {
      const page = await b.ctx.newPage();
      await page.goto('https://www.amazon.in' + path);
      await page.waitForTimeout(600);
      return page;
    };
    const skipIfNotLoaded = (t) => { if (!b) { t.skip('extension not loaded in ' + channel); return true; } return false; };

    test('B0SYNTH001 (claim injected): pill, panel and mismatch sentence', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const page = await open('/dp/B0SYNTH001');
      const pill = page.locator('button.pill');
      assert.equal(await pill.innerText(), 'ClaimCheck: possible mismatch (1)');
      await pill.click();
      const msg = await page.locator('p.msg').first().innerText();
      assert.match(msg, /^Possible mismatch: label says 'No Added Sugar', ingredients list '.*Date Syrup.*', '.*Jaggery.*'/);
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
      assert.equal(await p1.locator('button.pill').innerText(), 'ClaimCheck: cannot check');
      assert.equal(await p1.locator('.block.mismatch').count(), 0);
      await p1.locator('button.pill').click();
      assert.deepEqual(await p1.locator('p.msg').allInnerTexts(), ['Cannot check from label text: lactose must not exceed 0.1 per cent., a lab test.']);
      const p2 = await open('/dp/B0SYNTH003');
      assert.match(await p2.locator('p.msg').first().innerText(), /label says 'No Added Sugar', ingredients list 'Honey'/);
      const p3 = await open('/dp/B0SYNTH004');
      assert.equal(await p3.locator('button.pill').innerText(), 'ClaimCheck: note (1)');
      const p4 = await open('/dp/B0SYNTH005');
      assert.equal(await p4.locator('button.pill').innerText(), 'ClaimCheck: note (1)');
      // owner decision: a sweetener is an Info note naming it, never a mismatch
      const p5 = await open('/dp/SWEET00000');
      assert.equal(await p5.locator('button.pill').innerText(), 'ClaimCheck: info (1)');
      await p5.locator('button.pill').click();
      assert.match(await p5.locator('.block.info p.msg').innerText(), /Contains sucralose \(a sweetener, not a sugar; compliant\)\. Contains maltitol \(a sweetener, not a sugar; compliant\)/);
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
    test('cart, sign-in and search pages show nothing', async (t) => {
      if (skipIfNotLoaded(t)) return;
      for (const p of ['/gp/cart/view.html', '/ap/signin', '/s']) {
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
      assert.equal(data.schema, 'claimcheck-feedback/1');
      assert.equal(data.extensionVersion, '0.1.0');
      assert.equal(data.rulesSource.source, 'off-claims');
      assert.match(data.rulesSource.commit, /^[0-9a-f]{40}$/);
      assert.equal(data.records.length, 1);
      const r = data.records[0];
      assert.deepEqual([r.schema, r.asin, r.claim, r.tier, r.reason, r.note], [1, 'B0SYNTH001', 'no-added-sugar', 'mismatch', 'ingredient-not-covered', 'e2e note']);
      assert.equal(r.pageUrl, 'https://www.amazon.in/dp/B0SYNTH001');
      // the toolbar popup page loads and states the data notice
      const pop = await b.ctx.newPage();
      await pop.goto(`chrome-extension://${b.id}/popup.html`);
      assert.match(await pop.innerText('body'), /Nothing leaves your browser/);
      await pop.close(); await opt.close();
    });
    test('network: only www.amazon.in (served from fixtures) and chrome-extension:// pages; nothing blocked', async (t) => {
      if (skipIfNotLoaded(t)) return;
      const external = requests.filter((u) => !/^(https:\/\/www\.amazon\.in\/|chrome-extension:\/\/|data:|about:|blob:)/.test(u));
      assert.deepEqual(external, [], 'requests to other hosts: ' + external.join(', '));
      assert.ok(requests.some((u) => u.startsWith('https://www.amazon.in/')));
    });
  });
}

test('the extension loaded in at least one real browser', () => {
  assert.ok(loadedAny > 0, 'extension could not be loaded in Edge or Chrome: ' + failures.join(' || '));
});
