// 0.3.3 message snapshots: every family and tier reads "Label says X (source) — but Y.", then the rule, then the action.
import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/evaluate.mjs';
import { resultMessage } from '../src/ui.mjs';

const flat = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.mark)).join('');
const facts = (title, ing, { nutrition = [], bullets = [], ingSource = 'important-information', claimSources } = {}) => ({
  asin: 'B0SNAP', titleText: title, bulletTexts: bullets, ingredients: { text: ing, source: ingSource }, nutritionTexts: nutrition, meta: { netQuantity: '200 Grams' },
  brand: '', ...(claimSources ? { claimSources } : {})
});
const msgs = (f) => evaluate(f).map((r) => ({ r, m: resultMessage(r) }));
const head = (x) => flat(x.m.head);
const one = (f, tier) => { const x = msgs(f).find((y) => y.r.tier === tier); assert.ok(x, `no ${tier} result`); return x; };
const GENERIC = /may have an explanation|vegan or natural version|different variant or a/;

test('natural, composite food: the owner example', () => {
  const x = one(facts('Hillside Natural Muesli 500g', 'Oats, wheat flakes, raisins, almonds, honey'), 'mismatch');
  assert.match(head(x), /^Label says 'Natural Muesli' \(Title\) \u2014 but this is a composite food with 5 ingredients\.$/);
  assert.equal(x.m.tag, 'Apparent inconsistency');
  assert.equal(x.m.why, "FSSAI allows 'natural' only for a single food with nothing added; a mixed food may say 'made from natural ingredients' only if every ingredient qualifies (Schedule V, item 1).");
  assert.equal(x.m.action, 'Check the pack photo.');
});
test('no added sugar: added sugar mismatch', () => {
  const x = one(facts('Oat Bites No Added Sugar', 'Oats, jaggery'), 'mismatch');
  assert.equal(head(x), "Label says 'No Added Sugar' (Title) \u2014 but ingredients list 'jaggery'.");
  assert.match(x.m.why, /^FSSAI allows 'no added sugar' only if no sugars/);
  assert.equal(x.m.tag, 'Possible mismatch');
});
test('no added sugar: sugar-like note, sweetener info, disclaimer note, consistent', () => {
  assert.match(head(one(facts('No Added Sugar', 'Oats, maltodextrin'), 'note')), /^Note: label says 'No Added Sugar' \(Title\) \u2014 ingredients also list 'maltodextrin' \(sugar-like\)\.$/);
  const info = one(facts('No Added Sugar', 'Oats, sucralose'), 'info');
  assert.equal(head(info), "Info: label says 'No Added Sugar' (Title) \u2014 ingredients contain 'sucralose' (a sweetener, not a sugar).");
  const disc = one(facts('No Added Sugar', 'Oats, whole dates'), 'note');
  assert.equal(head(disc), "Note: label says 'No Added Sugar' (Title) \u2014 the page text doesn't show 'Contains naturally occurring sugars'.");
  assert.match(disc.m.why, /Reg 6\(1\)\(b\)\). It may be on the pack\.$/);
  assert.equal(head(one(facts('No Added Sugar', 'Oats, water'), 'none')), "\u2713 Label says 'No Added Sugar' (Title) \u2014 no conflict found in the ingredients on this page.");
});
test('preservatives and added salt', () => {
  const p = one(facts('No Preservatives', 'Water, sodium benzoate'), 'mismatch');
  assert.match(head(p), /^Label says 'No Preservatives' \(Title\) \u2014 but ingredients list 'sodium benzoate'\.$/);
  assert.match(p.m.why, /Reg 6\(3\)/);
  const s = one(facts('No Added Salt', 'Oats, salt'), 'mismatch');
  assert.match(head(s), /^Label says 'No Added Salt' \(Title\) \u2014 but ingredients list 'salt'\.$/);
  assert.match(s.m.why, /Reg 6\(2\)/);
});
test('nutrient thresholds: mismatch, consistent, cannot check', () => {
  const lf = one(facts('Low Fat', 'Oats', { nutrition: ['Fat 30 g per 100 g'] }), 'mismatch');
  assert.match(head(lf), /^Label says 'Low Fat' \(Title\) \u2014 but fat is 30 g per 100 g \(needs at most 3 g\)\.$/);
  assert.match(lf.m.why, /^A "low fat" claim needs not more than 3 g fat per 100 g.*\(Schedule I item 2\)\.$/);
  const hp = one(facts('High Protein', 'Oats', { nutrition: ['Protein 6.2 g per 100 g'] }), 'mismatch');
  assert.match(head(hp), /^Label says 'High Protein' \(Title\) \u2014 but protein is 6\.2 g per 100 g \(needs /);
  assert.match(hp.m.why, /Schedule I item 11/);
  assert.match(head(one(facts('Low Fat', 'Oats', { nutrition: ['Fat 2 g per 100 g'] }), 'none')), /^\u2713 Label says 'Low Fat' \(Title\) \u2014 no conflict found in the nutrition on this page\.$/);
  const cc = one(facts('Low Fat', 'Oats'), 'cannot-check');
  assert.equal(head(cc), "Can't check 'Low Fat' from page text \u2014 no nutrition values on this page.");
});
test('sweetener info next to a sugar claim; no ingredients; lab claims', () => {
  assert.equal(head(one(facts('Gluten Free', 'Oats'), 'cannot-check')), "Can't check 'Gluten Free' from page text \u2014 gluten must not exceed 20 mg/kg, a lab test.");
  assert.equal(head(one(facts('No Added Sugar', ''), 'cannot-check')), "Can't check 'No Added Sugar' from page text \u2014 no ingredients text on this page (the label may be in images).");
});
test('vegan: animal ingredients, consistent, cross-contact advisory note', () => {
  const x = one(facts('Oat Bar', 'Oats, ghee, honey', { claimSources: [{ label: 'Product details: Diet type', kind: 'details', text: 'Vegan' }] }), 'mismatch');
  assert.match(head(x), /^Label says 'Vegan' \(Product details: Diet type\) \u2014 but ingredients list 'ghee', 'honey'\.$/);
  assert.equal(x.m.tag, 'Apparent inconsistency');
  assert.match(x.m.why, /^A vegan food has nothing of animal origin/);
  assert.match(head(one(facts('Vegan Bar', 'Oats, rice'), 'none')), /^\u2713 Label says 'Vegan' \(Title\) \u2014 no conflict found in the ingredients on this page\.$/);
  const adv = one(facts('Vegan Bar', 'Oats, rice. May contain milk'), 'note');
  assert.match(head(adv), /^Note: label says 'Vegan' \(Title\) \u2014 ingredients carry the advisory "may contain milk"\.$/);
});
test('pure, fresh and provenance wording', () => {
  const pure = one(facts('Pure Spread', 'Peanuts, salt, sugar, palm oil'), 'mismatch');
  assert.match(head(pure), /^Label says 'Pure.*' \(Title\) \u2014 but this is a compound food with 4 ingredients\.$/);
  assert.match(pure.m.why, /Schedule V, item 3/);
  const fresh = msgs(facts('Fresh Dip', 'Water, vinegar, preservative (INS 211), salt')).find((x) => x.r.tier === 'note');
  if (fresh) { assert.match(head(fresh), /^Note: label says 'Fresh.*' \(Title\) \u2014 the ingredient list suggests some processing\.$/); assert.match(fresh.m.why, /Schedule V, item 2/); }
  assert.match(head(one(facts('Traditional Recipe', 'Oats'), 'cannot-check')), /^Can't check 'Traditional.*' from page text \u2014 /);
});
test('organic is cannot check', () => {
  assert.match(head(one(facts('Certified Organic Jaggery', 'Jaggery'), 'cannot-check')), /^Can't check 'Certified Organic' from page text \u2014 organic status rests on certification/);
});
test('caveats: description-only and OCR add one line; no generic caveat anywhere', () => {
  const d = one({ ...facts('Oat Bites', 'Oats, jaggery'), claimSources: [{ label: 'Description', kind: 'description', text: 'No Added Sugar' }] }, 'mismatch');
  assert.equal(d.m.action, 'Check the pack photo. This claim appears only in the description, which sometimes covers other variants.');
  const o = one(facts('No Added Sugar', 'Oats, jaggery', { ingSource: 'ocr' }), 'mismatch');
  assert.equal(o.m.tag, 'Possible mismatch (from image)');
  assert.equal(o.m.action, 'Check the pack photo. Read from the pack image by OCR; it may contain errors.');
  assert.equal(one(facts('No Added Sugar', 'Oats, jaggery'), 'mismatch').m.action, 'Check the pack photo.');
  const all = [facts('Natural Muesli', 'Oats, wheat, raisins'), facts('Vegan Bar', 'Oats, whey'), facts('Pure Spread', 'Peanuts, salt, sugar'), facts('No Added Sugar', 'Oats, jaggery')]
    .flatMap((f) => msgs(f));
  for (const x of all) assert.doesNotMatch(JSON.stringify(x.m), GENERIC);
  for (const x of all.filter((y) => y.r.tier === 'mismatch')) assert.match(head(x), /^Label says '.+' .*\u2014 but /);
});
test('headlines stay short for common cases', () => {
  for (const f of [facts('Natural Muesli', 'Oats, wheat, raisins'), facts('No Added Sugar', 'Oats, jaggery'), facts('Vegan', 'Oats, whey')]) {
    for (const x of msgs(f)) assert.ok(head(x).length <= 120, head(x));
  }
});
