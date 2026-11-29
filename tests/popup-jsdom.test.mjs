import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { ROOT } from './helpers.mjs';
import { POPUP_LINKS, isAllowedLink } from '../src/popup.mjs';
const WEBSITE = 'https://anirudhkaushik0211.github.io/ClaimCheck-audit/';
const GITHUB = 'https://github.com/AnirudhKaushik0211/ClaimCheck-extension';
const html = readFileSync(join(ROOT, 'extension/popup.html'), 'utf8').replace(/<script[^>]*><\/script>/, '');
const popupJs = () => readFileSync(join(ROOT, 'extension/popup.js'), 'utf8');
function open() {
  const d = new JSDOM(html, { runScripts: 'outside-only', url: 'chrome-extension://abc/popup.html' });
  const calls = [];
  d.window.chrome = { runtime: { openOptionsPage: () => calls.push('options') } };
  d.window.eval(popupJs());
  return { d, doc: d.window.document, calls };
}
test('popup renders both project links with exact URLs, new tab and noopener', () => {
  const { d, doc } = open();
  const links = [...doc.querySelectorAll('#links a')];
  assert.deepEqual(links.map((a) => [a.textContent, a.getAttribute('href'), a.target, a.rel]), [
    ['Project website', WEBSITE, '_blank', 'noopener noreferrer'],
    ['Source on GitHub', GITHUB, '_blank', 'noopener noreferrer']
  ]);
  assert.equal(doc.getElementById('links').textContent, 'Project website \u00b7 Source on GitHub \u00b7 v0.3.5');
  assert.equal(doc.querySelectorAll('script').length, 0);
  d.window.close();
});
test('popup keeps its notice and button, and the button still opens options', () => {
  const { d, doc, calls } = open();
  assert.match(doc.body.textContent, /Nothing is sent anywhere/);
  const btn = doc.getElementById('open');
  assert.equal(btn.textContent, 'Open feedback and export');
  btn.click();
  assert.deepEqual(calls, ['options']);
  d.window.close();
});
test('only the two allowlisted https URLs can be linked', () => {
  assert.deepEqual(POPUP_LINKS.map((l) => l.url), [WEBSITE, GITHUB]);
  assert.ok(POPUP_LINKS.every((l) => l.url.startsWith('https://')));
  for (const bad of ['http://github.com/AnirudhKaushik0211', GITHUB + 'x', 'javascript:alert(1)', 'https://example.com/', '', undefined]) assert.equal(isAllowedLink(bad), false, String(bad));
  assert.equal(isAllowedLink(WEBSITE), true);
  assert.equal(isAllowedLink(GITHUB), true);
});