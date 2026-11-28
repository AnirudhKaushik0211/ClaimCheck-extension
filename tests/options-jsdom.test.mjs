import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { ROOT, OPTIONS_JS, makeChrome } from './helpers.mjs';
import { makeRecord } from '../src/feedback-schema.mjs';

const html = readFileSync(join(ROOT, 'extension/options.html'), 'utf8').replace(/<script[^>]*><\/script>/, '');
const rec = (n, ts) => ({
  ...makeRecord({ asin: 'B0SYNTH001', pageUrl: 'https://www.amazon.in/dp/B0SYNTH001', result: { claim: 'no-added-sugar', claimPhrase: 'No Added Sugar', tier: 'mismatch', terms: [{ text: 'jaggery' }] }, facts: { ingredients: { source: 'important-information', text: 'Oats, jaggery' } } },
    { reason: 'other', note: n }, { version: '0.1.0', rulesCommit: 'b'.repeat(40) }), ts
});

function open(chrome, extra = {}) {
  const d = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://abc/options.html' });
  const w = d.window;
  w.chrome = chrome;
  const blobs = [];
  w.URL.createObjectURL = (b) => { blobs.push(b); return 'blob:x'; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = function () { blobs.downloadName = this.download; };
  Object.assign(w, extra);
  w.eval(OPTIONS_JS());
  return { w, blobs };
}
const tick = () => new Promise((r) => setTimeout(r, 20));
const blobText = async (b) => b.text();

test('Auto-read pack images: on by default, stored under settings when changed', async () => {
  const chrome = makeChrome();
  const { w } = open(chrome);
  await tick();
  const box = w.document.getElementById('autoRead');
  assert.equal(box.checked, true);
  box.checked = false;
  box.dispatchEvent(new w.Event('change'));
  await tick();
  assert.deepEqual(chrome.store.settings, { autoRead: false });
  const cmp = w.document.getElementById('autoCompare');
  assert.equal(cmp.checked, true, 'Auto-compare is on by default');
  cmp.checked = false;
  cmp.dispatchEvent(new w.Event('change'));
  await tick();
  assert.deepEqual(chrome.store.settings, { autoRead: false, autoCompare: false }, 'each box keeps the other key');
  const again = open(chrome).w;
  await tick();
  assert.equal(again.document.getElementById('autoRead').checked, false);
});
test('empty store: message shown, export disabled', async () => {
  const { w } = open(makeChrome());
  await tick();
  assert.equal(w.document.getElementById('empty').hidden, false);
  assert.equal(w.document.getElementById('export').disabled, true);
});
test('lists records newest first using text only, and exports the documented JSON', async () => {
  const chrome = makeChrome();
  const a = rec('older <img src=x onerror=alert(1)>', '2026-01-01T00:00:00.000Z');
  const b = rec('newer', '2026-02-01T00:00:00.000Z');
  chrome.store['fb:' + a.id] = a; chrome.store['fb:' + b.id] = b;
  chrome.store['fb:bad'] = { schema: 1, junk: true };
  chrome.store['other'] = 'ignored';
  const { w, blobs } = open(chrome);
  await tick();
  const rows = [...w.document.querySelectorAll('#rows tr')];
  assert.equal(rows.length, 2);
  assert.match(rows[0].textContent, /2026-02-01/);
  assert.equal(w.document.querySelectorAll('#rows img').length, 0);
  assert.ok(rows[1].textContent.includes('<img src=x onerror=alert(1)>'));
  assert.match(w.document.getElementById('skipped').textContent, /1 unreadable records were skipped/);
  w.document.getElementById('export').click();
  assert.equal(blobs.length, 1);
  const data = JSON.parse(await blobText(blobs[0]));
  assert.equal(data.schema, 'claimcheck-feedback/2');
  assert.equal(data.extensionVersion, '0.3.2');
  assert.deepEqual(Object.keys(data.records[0]).filter((k) => k === 'claimSources' || k === 'viaOcr'), ['claimSources', 'viaOcr']);
  assert.deepEqual(data.rulesSource, { source: 'off-claims', commit: data.rulesSource.commit });
  assert.match(data.rulesSource.commit, /^[0-9a-f]{40}$/);
  assert.ok(!Number.isNaN(Date.parse(data.exportedAt)));
  assert.deepEqual(data.records.map((r) => r.note), ['newer', 'older <img src=x onerror=alert(1)>']);
  assert.deepEqual(data.unreadable, [{ schema: 1, junk: true }]);
  assert.match(blobs.downloadName, /^claimcheck-feedback-\d{4}-\d{2}-\d{2}\.json$/);
});
test('Delete removes one record; Clear all asks for confirmation', async () => {
  const chrome = makeChrome();
  const a = rec('a', '2026-01-01T00:00:00.000Z'); const b = rec('b', '2026-02-01T00:00:00.000Z');
  chrome.store['fb:' + a.id] = a; chrome.store['fb:' + b.id] = b;
  let asked = 0, answer = false;
  const { w } = open(chrome, { confirm: () => { asked++; return answer; } });
  await tick();
  w.document.querySelector('#rows tr button').click();
  await tick();
  assert.deepEqual(Object.keys(chrome.store), ['fb:' + a.id]);
  w.document.getElementById('clear').click(); await tick();
  assert.equal(asked, 1); assert.equal(Object.keys(chrome.store).length, 1);
  answer = true;
  w.document.getElementById('clear').click(); await tick();
  assert.equal(Object.keys(chrome.store).length, 0);
});
test('read failure: message, Retry shown, export disabled', async () => {
  const chrome = makeChrome();
  chrome.storage.local.get = async () => { throw new Error('nope'); };
  const warn = console.warn; console.warn = () => {};
  try {
    const { w } = open(chrome);
    await tick();
    assert.equal(w.document.getElementById('message').textContent, 'Could not read stored feedback');
    assert.equal(w.document.getElementById('retry').hidden, false);
    assert.equal(w.document.getElementById('export').disabled, true);
  } finally { console.warn = warn; }
});