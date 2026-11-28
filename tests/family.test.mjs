// Claim families (0.3.0): vegan, natural / pure / fresh, provenance words, organic. Detection, evaluation, brand, wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPageClaims, detectClaimsFromSources } from '../src/claims.mjs';
import { evaluate } from '../src/evaluate.mjs';
import { readPage, readBrand } from '../src/parser.mjs';
import { resultSentence, resultMessage } from '../src/ui.mjs';
import { isFlag } from '../src/vendor/rules.mjs';
import { dom } from './helpers.mjs';

const ids = (title, bullets = []) => detectPageClaims(title, bullets).map((c) => c.claim);
const facts = (o = {}) => ({
  asin: 'B0SYNTHFAM', titleText: '', bulletTexts: [], ingredients: { text: '', source: null }, nutritionTexts: [], meta: {}, brand: '', ...o
});
const ev = (title, ingredients, extra = {}) => evaluate(facts({ titleText: title, ingredients: { text: ingredients, source: 'important-information' }, ...extra }));
const by = (rs, claim) => rs.filter((r) => r.claim === claim);
const flat = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.mark)).join('');

// ---------- detection ----------
test('vegan, natural, pure, fresh, provenance and organic phrases are detected', () => {
  assert.deepEqual(ids('Palm Sugar 100% Vegan'), ['vegan']);
  assert.deepEqual(ids('Plant-based snack'), ['vegan']);
  assert.deepEqual(ids('Made from natural ingredients'), ['natural']);
  assert.deepEqual(ids('Pure Cow Ghee'), ['pure']);
  assert.deepEqual(ids('Fresh and tasty'), ['fresh']);
  assert.deepEqual(ids('Traditional recipe'), ['provenance-words']);
  assert.deepEqual(ids('Certified Organic Jaggery'), ['organic']);
  assert.deepEqual(ids('Jaivik Bharat'), ['organic']);
  assert.deepEqual(ids("Nature's Way vitamins"), ['natural']);
});
test('negations and look-alikes are ignored', () => {
  for (const t of ['This is not vegan', 'Non-vegan', 'non vegan', 'Vegetarian', 'Pure veg snack', 'Non-organic', 'not organic', 'Inorganic salts', 'plant-based protein',
    'Unlike vegan products, ours', 'Is it vegan?', 'Vegan Society approved']) {
    assert.deepEqual(ids(t), [], t);
  }
  assert.deepEqual(ids('Un-natural'), []);
});
test('a plain vegan claim wins over plant-based found in an earlier source', () => {
  const r = detectClaimsFromSources([{ label: 'Title', kind: 'title', text: 'Plant-based snack' }, { label: 'Product details: Diet type', kind: 'details', text: 'Vegan' }]);
  assert.equal(r[0].phrase, 'Vegan');
  assert.deepEqual(r[0].sources, ['Title', 'Product details: Diet type']);
});
test('each claim records its source label', () => {
  const r = detectClaimsFromSources([{ label: 'Product details: Specialty', kind: 'details', text: 'Certified Organic' }, { label: 'Description', kind: 'description', text: 'A pure joy.' }]);
  assert.deepEqual(r.map((x) => [x.claim, x.sources[0], x.confidence]), [['pure', 'Description', 'stated-in-description'], ['organic', 'Product details: Specialty', 'stated-on-page']]);
});
// ---------- vegan ----------
test('vegan with whey: apparent inconsistency listing whey', () => {
  const [r] = by(ev('Vegan protein bar', 'Oats, whey protein, sugar'), 'vegan').filter((x) => x.tier === 'mismatch');
  assert.equal(r.wording, 'apparent');
  assert.deepEqual(r.terms.map((t) => t.text), ['whey']);
  assert.match(flat(resultSentence(r)), /^Label says 'Vegan'.* \u2014 but ingredients list 'whey'\./);
  assert.equal(resultMessage(r).tag, 'Apparent inconsistency');
  assert.match(resultMessage(r).why, /nothing of animal origin/);
  assert.doesNotMatch(JSON.stringify(resultMessage(r)), /may have an explanation|vegan or natural version/);
});
test('vegan with INS 471 is a note; with "may contain milk" is a note; both keep the logo line', () => {
  const a = by(ev('Vegan biscuit', 'Wheat flour, emulsifier (INS 471), salt'), 'vegan');
  assert.deepEqual(a.map((r) => r.tier).sort(), ['cannot-check', 'note']);
  assert.match(a.find((r) => r.tier === 'note').detail.text, /could be animal-derived; check with the brand/);
  const b = by(ev('Vegan biscuit', 'Wheat flour, salt. May contain traces of milk'), 'vegan');
  assert.equal(b.find((r) => r.tier === 'note').detail.text.includes('Reg 3(4)'), true);
  assert.ok(!b.some((r) => r.tier === 'mismatch'));
  assert.match(b.find((r) => r.tier === 'cannot-check').detail.text, /vegan logo/);
});
test('vegan, plant-based phrase: never more than a note', () => {
  const rs = by(ev('Plant-based nuggets', 'Soya, whey'), 'vegan');
  assert.ok(!rs.some((r) => r.tier === 'mismatch'));
  assert.ok(rs.some((r) => r.tier === 'note' && /plant-based/.test(r.detail.text)));
});
test('vegan single plant ingredient: no conflict plus the logo line', () => {
  const rs = by(ev('Palm Sugar Vegan', 'Palm Sugar'), 'vegan');
  assert.deepEqual(rs.map((r) => r.tier).sort(), ['cannot-check', 'none']);
  assert.match(flat(resultSentence(rs.find((r) => r.tier === 'none'))), /^\u2713 Label says 'Vegan'.* \u2014 no conflict found in the ingredients on this page\.$/);
});
test('vegan with no ingredients text: cannot check, plus the logo line', () => {
  const rs = by(ev('Vegan snack', ''), 'vegan');
  assert.deepEqual(rs.map((r) => r.reason).sort(), ['no-ingredients', 'rule-note']);
});
// ---------- natural, pure, fresh ----------
test('natural muesli (composite) is an apparent inconsistency; palm sugar called natural sweetener is not', () => {
  const m = by(ev('Natural muesli', 'Oats, raisins, almonds, honey'), 'natural');
  assert.deepEqual(m.map((r) => r.tier), ['mismatch']);
  assert.match(flat(resultSentence(m[0])), /^Label says 'Natural muesli'.* \u2014 but this is a composite food with 4 ingredients\.$/);
  assert.match(resultMessage(m[0]).why, /single food with nothing added.*Schedule V, item 1/);
  const s = by(ev('Palm Sugar Natural Sweetener', 'Palm Sugar'), 'natural');
  assert.deepEqual(s.map((r) => r.tier), ['none']);
});
test('"made from natural ingredients" with a nature identical flavour is flagged', () => {
  const rs = by(ev('Cake made from natural ingredients', 'Flour, sugar, nature identical flavour (vanilla)'), 'natural');
  assert.equal(rs[0].tier, 'mismatch');
  assert.match(rs[0].terms[0].text, /nature identical flavour/);
});
test('barred phrase on a single-ingredient food is flagged; "naturally low in fat" is not a natural claim', () => {
  assert.equal(by(ev('Natural goodness in every bite', 'Oats'), 'natural')[0].tier, 'mismatch');
  assert.deepEqual(by(ev('Naturally low in fat', 'Oats, wheat'), 'natural'), []);
});
test('brand-name use is a note: the word occurs only in the brand', () => {
  const rs = by(ev('Natural Foods Co Muesli 500g', 'Oats, raisins, almonds', { brand: 'Natural Foods Co' }), 'natural');
  assert.deepEqual(rs.map((r) => r.tier), ['note']);
  assert.match(rs[0].detail.text, /Brand-name use: a front-of-pack disclaimer is required/);
  // with the word also used outside the brand, the claim is judged normally
  const rs2 = by(ev('Natural Foods Co Natural Muesli 500g', 'Oats, raisins, almonds', { brand: 'Natural Foods Co' }), 'natural');
  assert.equal(rs2[0].tier, 'mismatch');
});
test('pure: compound food is flagged, a pure ingredient inside a title is a note, fresh is at most a note', () => {
  assert.equal(by(ev('Pure Ghee Cookies', 'Flour, ghee, sugar'), 'pure')[0].tier, 'mismatch');
  assert.equal(by(ev('Date Bites made with Dates, Honey and Pure Ghee', 'Dates, honey, ghee'), 'pure')[0].tier, 'note');
  const f = by(ev('Fresh mango pulp', 'Mango pulp, sugar, acidity regulator'), 'fresh');
  assert.deepEqual(f.map((r) => r.tier), ['note']);
});
test('traditional, original, authentic are cannot-check', () => {
  const rs = by(ev('Original Traditional recipe', 'Flour, sugar'), 'provenance-words');
  assert.deepEqual(rs.map((r) => r.tier), ['cannot-check']);
  assert.match(rs[0].detail.text, /Cannot check from page text/);
});
// ---------- organic ----------
test('organic is always cannot-check, with or without ingredients or an OCR mark, and never a mismatch', () => {
  for (const ing of ['', 'Palm sugar', 'Sugar, whey, preservative (INS 211)']) {
    const rs = by(ev('Certified Organic Palm Sugar', ing), 'organic');
    assert.deepEqual(rs.map((r) => r.tier), ['cannot-check'], ing);
    assert.ok(!isFlag(rs[0]) && rs[0].tier !== 'mismatch');
    assert.match(rs[0].detail.text, /NPOP or PGS-India/);
  }
});
test('organic OCR mark: panel says what the pack image shows and that the logo is not verified', () => {
  const rs = by(evaluate(facts({
    titleText: 'Organic Jaggery', ingredients: { text: 'Jaggery', source: 'important-information' },
    claimSources: [{ label: 'Title', kind: 'title', text: 'Organic Jaggery' }, { label: 'Pack image (OCR)', kind: 'ocr', text: 'JAIVIK BHARAT FSSAI' }]
  })), 'organic');
  assert.equal(rs[0].tier, 'cannot-check');
  assert.equal(rs[0].detail.mark.toLowerCase(), 'jaivik bharat');
});
// ---------- tiers and wording ----------
test('every family flag tier maps to mismatch, never note (pin)', () => {
  const cases = [
    ['vegan', 'Vegan', 'Rice, whey', 'mismatch'], ['natural', 'Natural', 'Oats, wheat', 'mismatch'], ['natural', 'Natural goodness', 'Oats', 'mismatch'],
    ['pure', 'Pure', 'Oats, wheat', 'mismatch'], ['natural', 'Made from natural ingredients', 'Oats, synthetic flavour', 'mismatch']
  ];
  for (const [claim, title, ing, tier] of cases) assert.equal(by(ev(title, ing), claim)[0].tier, tier, title);
});
test('panel sentences for the families never accuse', () => {
  const rs = [...ev('Vegan Natural Pure bar', 'Whey, honey, oats'), ...ev('Original Organic', 'Oats')];
  for (const r of rs) {
    const s = (r.tier === 'cannot-check' || r.tier === 'note') && r.detail ? r.detail.text : flat(resultSentence(r)) + JSON.stringify(resultMessage(r));
    assert.doesNotMatch(s, /\b(?:false|lying|lie|fraud|misleading|deceptive|illegal)\b/i, s);
  }
});
// ---------- parser: brand ----------
test('brand is read from the details row, then the byline; missing gives an empty string', () => {
  const page = (inner) => dom(`<html><body><span id="productTitle">T</span>${inner}</body></html>`).window.document;
  assert.equal(readPage(page('<a id="bylineInfo">Visit the Sunrise Foods Store</a>'), '/dp/B0SYNTHFAM').brand, 'Sunrise Foods');
  assert.equal(readPage(page('<a id="bylineInfo">Brand: Sunrise Foods</a>'), '/dp/B0SYNTHFAM').brand, 'Sunrise Foods');
  assert.equal(readPage(page(''), '/dp/B0SYNTHFAM').brand, '');
  assert.equal(readBrand(page('<a id="bylineInfo">Visit the Byline Store</a>'), [{ label: 'Brand', value: 'Row Brand' }]), 'Row Brand');
});
