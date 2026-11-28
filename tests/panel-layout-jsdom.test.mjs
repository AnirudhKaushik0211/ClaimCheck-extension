// Panel layout (0.3.1): one headline per claim, ordered sections, collapsed groups, badge by strongest tier.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { summarizeClaims, badgeSummary, unverifiedLine } from '../src/ui.mjs';
import { amazonHtml, syntheticHtml, injectClaim, dom, runContent, makeChrome, pageUrl } from './helpers.mjs';

const tick = () => new Promise((r) => setTimeout(r, 20));
const rule = { id: 'R-X', title: 'X rule', text: 'Rule body text.', citation: 'Reg 1' };
const res = (claim, tier, extra = {}) => ({ claim, claimPhrase: claim, tier, terms: [], rule, check: 'text', ...extra });
const withClaims = (asin, ...phrases) => {
  const d = dom(amazonHtml(asin), pageUrl(asin));
  for (const p of phrases) injectClaim(d.window.document, p);
  return d.window.document.documentElement.outerHTML;
};
const pill = (shadow) => shadow.querySelector('button.pill');

test('headline: a passed claim with a never-checkable requirement is Consistent, with a secondary line', () => {
  const [card] = summarizeClaims([res('vegan', 'cannot-check', { reason: 'rule-note', detail: { text: 'the vegan logo' } }), res('vegan', 'none')]);
  assert.equal(card.head.tier, 'none');
  assert.equal(card.bucket, 'pass');
  assert.equal(card.unverified.length, 1);
  assert.equal(unverifiedLine(card.unverified), 'Not checkable from text: vegan logo, animal testing');
});
test('headline order: mismatch, then note, then consistent, then cannot check; info never outranks consistent', () => {
  const tiers = (list) => summarizeClaims(list.map((t) => res('c', t)))[0].head.tier;
  assert.equal(tiers(['cannot-check', 'none', 'note', 'mismatch']), 'mismatch');
  assert.equal(tiers(['cannot-check', 'none', 'note']), 'note');
  assert.equal(tiers(['cannot-check', 'info', 'none']), 'none');
  assert.equal(tiers(['cannot-check']), 'cannot-check');
  assert.equal(summarizeClaims([res('c', 'cannot-check')])[0].bucket, 'nothing');
});
test('badge summary by the strongest tier; never "cannot check" while a claim has a real result', () => {
  const b = (...pairs) => badgeSummary(summarizeClaims(pairs.map(([c, t, e]) => res(c, t, e))));
  assert.equal(b(['a', 'mismatch']), '1 possible mismatch');
  assert.equal(b(['a', 'mismatch'], ['b', 'mismatch'], ['c', 'note'], ['d', 'none']), '2 possible mismatches');
  assert.equal(b(['a', 'note'], ['b', 'note'], ['c', 'none'], ['d', 'cannot-check']), '2 notes');
  assert.equal(b(['a', 'note']), '1 note');
  assert.equal(b(['a', 'none'], ['b', 'none'], ['c', 'none'], ['d', 'cannot-check']), '\u2713 3 checks passed');
  assert.equal(b(['a', 'none']), '\u2713 1 check passed');
  assert.equal(b(['a', 'cannot-check'], ['b', 'cannot-check']), 'Nothing checkable');
  assert.equal(b(['a', 'none', { fromPack: {} }]), '\u2713 1 check passed (pack read by OCR)');
  const all = ['mismatch', 'note', 'none'].flatMap((t) => [b(['a', t], ['z', 'cannot-check'])]);
  for (const s of all) assert.ok(!/cannot/i.test(s), s);
});
test('a natural component qualifier is a minor note, not a note', () => {
  const minor = res('natural', 'note', { detail: { text: '"natural antioxidants" describes one ingredient of this composite food; the food itself is not called natural' } });
  assert.equal(summarizeClaims([minor])[0].bucket, 'minor');
  assert.equal(badgeSummary(summarizeClaims([minor])), '1 minor note');
  assert.equal(summarizeClaims([res('natural', 'note', { detail: { text: 'something else' } })])[0].bucket, 'note');
});

test('vegan pass page: Consistent headline first, secondary line, logo text only inside the disclosure', () => {
  const r = runContent(syntheticHtml('vegan-pass'), pageUrl('B0SYNTH053'));
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: \u2713 1 check passed');
  assert.equal(pill(r.shadow).getAttribute('data-cc-top'), 'pass');
  assert.match(r.shadow.querySelector('p.msg').textContent, /^\u2713 Label says '100% Vegan'/);
  assert.equal(r.shadow.querySelector('p.unverified').textContent, 'Not checkable from text: vegan logo, animal testing');
  const disclosure = r.shadow.querySelector('details.rule');
  assert.equal(disclosure.querySelector('summary').textContent, 'Why / rule used');
  assert.ok(!disclosure.open, 'collapsed by default');
  assert.match(disclosure.textContent, /Rule used: Vegan/);
  assert.match(disclosure.textContent, /Reg 4\(2\)/);
  const visible = [...r.shadow.querySelectorAll('p')].filter((p) => !p.closest('details'));
  assert.ok(!visible.some((p) => /Reg 4\(2\)|animal-testing rule/.test(p.textContent)), 'rule and citation text are not inline');
});
test('panel order: mismatch, note, consistent, then the collapsed "Not checkable from page text (N)"', () => {
  const r = runContent(withClaims('B0SYNTH001', 'No Added Sugar', 'Vegan', 'Organic', 'Gluten Free'), pageUrl('B0SYNTH001'));
  const buckets = [...r.shadow.querySelectorAll('.group')].map((g) => g.getAttribute('data-cc-bucket'));
  const rank = (b) => ['mismatch', 'note', 'pass', 'minor', 'nothing'].indexOf(b);
  assert.deepEqual(buckets, [...buckets].sort((a, b) => rank(a) - rank(b)));
  assert.equal(buckets[0], 'mismatch');
  assert.ok(buckets.includes('pass'));
  const section = r.shadow.querySelector('details.notcheck');
  assert.match(section.querySelector('summary').textContent, /^Not checkable from page text \(\d+\)$/);
  assert.ok(!section.open);
  const heads = [...section.querySelectorAll('.claimhead')].map((h) => h.textContent);
  assert.ok(heads.includes("Claim: 'Organic'") && heads.some((h) => /gluten free/i.test(h)), heads.join(' | '));
  assert.equal(section.querySelector('summary').textContent, `Not checkable from page text (${heads.length})`);
  assert.ok(section.compareDocumentPosition(r.shadow.querySelector('.group[data-cc-bucket="pass"]')) & 2, 'section comes after the consistent claims');
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: 1 possible mismatch');
});
test('an organic-only page says Nothing checkable and keeps the claim in the expandable section', () => {
  const r = runContent(syntheticHtml('organic-jaggery'), pageUrl('B0SYNTH052'));
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: Nothing checkable');
  assert.equal(pill(r.shadow).getAttribute('data-cc-top'), 'nothing');
  const section = r.shadow.querySelector('details.notcheck');
  assert.match(section.querySelector('summary').textContent, /\(1\)$/);
  assert.match(section.querySelector('p.msg').textContent, /^Can't check 'Certified Organic' from page text \u2014 organic status rests on certification/);
});
test('minor notes are grouped and collapsed, and do not count as notes in the badge', () => {
  const r = runContent(syntheticHtml('natural-antioxidants'), pageUrl('B0SYNTH054'));
  const minor = r.shadow.querySelector('details.minor');
  assert.match(minor.querySelector('summary').textContent, /^Minor notes \(1\)$/);
  assert.ok(!minor.open);
  assert.match(minor.textContent, /natural antioxidants/);
  assert.equal(pill(r.shadow).textContent, 'ClaimCheck: 1 minor note');
});
test('the Not checkable section remembers its open state in chrome.storage.local', async () => {
  const chrome = makeChrome();
  const r = runContent(syntheticHtml('organic-jaggery'), pageUrl('B0SYNTH052'), { chrome });
  const section = r.shadow.querySelector('details.notcheck');
  section.open = true;
  section.dispatchEvent(new r.window.Event('toggle'));
  await tick();
  assert.deepEqual(chrome.store.uiState, { notCheckableOpen: true });
  // a fresh page load with the stored state opens the section
  const again = runContent(syntheticHtml('organic-jaggery'), pageUrl('B0SYNTH052'), { chrome });
  await tick();
  assert.ok(again.shadow.querySelector('details.notcheck').open);
  const sec2 = again.shadow.querySelector('details.notcheck');
  sec2.open = false;
  sec2.dispatchEvent(new again.window.Event('toggle'));
  await tick();
  assert.deepEqual(chrome.store.uiState, { notCheckableOpen: false });
});
test('the panel is built with createElement and textContent only', () => {
  const src = readFileSync(new URL('../src/ui.mjs', import.meta.url), 'utf8');
  assert.ok(!/innerHTML|outerHTML|insertAdjacent|document\.write/.test(src));
  const built = readFileSync(new URL('../extension/content.js', import.meta.url), 'utf8');
  assert.ok(!/innerHTML|outerHTML|insertAdjacent/.test(built));
});