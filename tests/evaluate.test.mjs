import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readPage } from '../src/parser.mjs';
import { evaluate } from '../src/evaluate.mjs';
import { dom, amazonHtml, syntheticHtml, injectClaim, injectNutrition, ROOT } from './helpers.mjs';

const manifest = JSON.parse(readFileSync(join(ROOT, 'tests/fixtures/amazon/fixtures.manifest.json'), 'utf8')).fixtures;
const norm = (r) => ({ claim: r.claim, tier: r.tier, ...(r.reason ? { reason: r.reason } : {}), terms: r.terms.map((t) => t.text.toLowerCase()).sort() });
const normExpect = (r) => ({ claim: r.claim, tier: r.tier, ...(r.reason ? { reason: r.reason } : {}), terms: [...r.terms].sort() });
const key = (r) => r.claim + '|' + r.tier;

function run(html, path, { claims = [], nutrition } = {}) {
  const d = dom(html).window.document;
  for (const c of claims) injectClaim(d, c);
  if (nutrition) injectNutrition(d, nutrition);
  return evaluate(readPage(d, path));
}

for (const [asin, fx] of Object.entries(manifest)) {
  for (const c of fx.cases) {
    test(`${asin} (${fx.mode}): ${c.name}`, () => {
      const got = run(amazonHtml(asin), '/dp/' + asin, { claims: c.injectClaims, nutrition: c.injectNutrition })
        .filter((r) => !(c.ignoreClaims || []).includes(r.claim));
      assert.deepEqual(got.map(norm).sort((a, b) => key(a).localeCompare(key(b))), c.expect.map(normExpect).sort((a, b) => key(a).localeCompare(key(b))));
      for (const e of c.expect) if (e.detail) assert.deepEqual(got.find((r) => r.claim === e.claim).detail, e.detail);
    });
  }
}

const S = (name, opts) => run(syntheticHtml(name), '/dp/B000000000', opts);

test('tier mapping rows (rule tier -> user tier)', () => {
  const sugar = (ing) => evaluate({ asin: 'X', titleText: 'No Added Sugar', bulletTexts: [], ingredients: { text: ing, source: 'important-information' }, nutritionTexts: [], meta: {} });
  assert.equal(sugar('Oats, jaggery')[0].tier, 'mismatch');           // added-sugar
  const mal = sugar('Oats, maltodextrin');                              // sugar-like
  assert.deepEqual([mal[0].tier, mal[0].terms[0].kind], ['note', 'sugar-like']);
  const sw = sugar('Oats, sucralose');                                  // sweetener: Info, never a mismatch
  assert.deepEqual([sw[0].tier, sw[0].terms[0].kind], ['info', 'sweetener']);
  assert.equal(sw[0].terms[0].text, 'Contains sucralose (a sweetener, not a sugar; compliant)');
  const deb = sugar('Oats, lemon juice concentrate');                   // debatable
  assert.deepEqual([deb[0].tier, deb[0].terms[0].kind], ['note', 'debatable']);
  const whole = sugar('Oats, whole dates');                             // whole dried fruit: only the Reg 6(1)(b) disclaimer note
  assert.deepEqual([whole[0].tier, whole[0].terms.length, whole[0].detail.kind], ['note', 0, 'disclaimer']);
  const both = sugar('Oats, jaggery, lemon juice concentrate');         // one claim, two results
  assert.deepEqual(both.map((r) => r.tier), ['mismatch', 'note']);
  assert.deepEqual(sugar('Oats, water').map((r) => r.tier), ['none']);
});
test('preservatives (Reg 6(3), by functional class): INS 202 and bare numbers in brackets are mismatches; acidity regulators are not unless the label lists them as a preservative', () => {
  const r = S('preservative');
  const m = r.find((x) => x.tier === 'mismatch');
  assert.equal(m.claim, 'no-preservatives');
  assert.deepEqual(m.terms.map((t) => t.text.toLowerCase()).sort(), ['281', 'ins 202']);
  const pres = (ing) => evaluate({ asin: 'X', titleText: 'No Preservatives', bulletTexts: [], ingredients: { text: ing, source: 'important-information' }, nutritionTexts: [], meta: {} });
  const a = pres('Water, Acidity regulator (INS 296)');
  assert.deepEqual(a.map((x) => x.tier), ['none'], 'INS 296 is an acidity regulator, not a preservative');
  assert.deepEqual(pres('Water, Preservative (INS 296)').map((x) => [x.tier, x.terms.map((t) => t.text)]), [['mismatch', ['INS 296']]]);
  assert.equal(pres('Water, sodium benzoate')[0].tier, 'mismatch');
});
const page = (title, { ing = 'Oats', nutrition = [], qty = '200 Grams', bullets = [] } = {}) => ({
  asin: 'X', titleText: title, bulletTexts: bullets, ingredients: { text: ing, source: 'important-information' }, nutritionTexts: nutrition, meta: qty ? { netQuantity: qty } : {}
});
const one = (facts) => { const r = evaluate(facts); assert.equal(r.length, 1, JSON.stringify(r.map((x) => [x.claim, x.tier]))); return r[0]; };
test('cannot-check reasons', () => {
  assert.deepEqual(S('no-ingredients').map((r) => [r.claim, r.tier, r.reason]), [['no-added-sugar', 'cannot-check', 'no-ingredients']]);
  assert.deepEqual(S('no-nutrition').map((r) => [r.tier, r.reason]), [['cannot-check', 'no-nutrition']]);
  assert.deepEqual(S('per-serving').map((r) => [r.tier, r.reason]), [['cannot-check', 'nutrition-basis-unclear']]);
});
// ---- Schedule I item 11: protein on any basis, RDA 46 g for mismatch, Borderline band up to 54 g ----
const hp = (text, qty = '200 Grams', title = 'High Protein') => one(page(title, { nutrition: [text], qty }));
test('protein basis: per 100 g needs 9.2 g (RDA 46 g); 9.1 g is a possible mismatch and shows every basis tried', () => {
  assert.equal(hp('Protein 9.2 g per 100 g').tier, 'note', '9.2 g passes at 46 g but is under 10.8 g: Borderline');
  const m = hp('Protein 9.1 g per 100 g');
  assert.equal(m.tier, 'mismatch');
  assert.equal(m.detail.text, 'protein 9.1 g per 100 g (needs 9.2 g), RDA 46 g');
});
test('protein Borderline band: passes at 46 g, fails at 54 g (9.2 to under 10.8 g per 100 g), shown as a Note with both numbers', () => {
  const b = hp('Protein 10 g per 100 g');
  assert.equal(b.tier, 'note');
  assert.match(b.detail.text, /^Borderline: protein 10 g per 100 g passes at RDA 46 g \(adult woman\) but would fail at 54 g \(adult man, needs 10.8 g\)$/);
  assert.equal(hp('Protein 10.8 g per 100 g').tier, 'none');
  assert.equal(hp('Protein 25 g per 100 g').tier, 'none');
});
test('protein basis: any one basis passing makes the claim compliant (per 100 kcal)', () => {
  // 8 g per 100 g fails the per 100 g basis (9.2 g) but is 8 g per 100 kcal on a 100 kcal food: needs only 4.6 g
  assert.equal(hp('Per 100 g: Energy 100 kcal, Protein 8 g').tier, 'none');
  // with 400 kcal per 100 g the per 100 kcal basis is 2 g, so every basis fails
  const m = hp('Per 100 g: Energy 400 kcal, Protein 8 g');
  assert.equal(m.tier, 'mismatch');
  assert.match(m.detail.text, /^protein 8 g per 100 g \(needs 9.2 g\); 2 g per 100 kcal \(needs 4.6 g\), RDA 46 g$/);
});
test('protein basis: liquids use 4.6 g per 100 ml; unknown pack quantity tries both and flags only if both fail', () => {
  assert.equal(hp('Protein 4.5 g per 100 ml', '500 Millilitres').tier, 'mismatch');
  assert.equal(hp('Protein 5 g per 100 ml', '500 Millilitres').tier, 'note', '5 g is Borderline: passes at 4.6, fails at 5.4');
  assert.equal(hp('Protein 5.4 g per 100 ml', '500 Millilitres').tier, 'none');
  assert.equal(hp('Protein 6 g per 100 g', null).tier, 'none', 'no quantity: the liquid basis passes (needs 4.6 g, 5.4 g at 54 g)');
  assert.equal(hp('Protein 4 g per 100 g', null).tier, 'mismatch', 'fails as a solid (9.2) and as a liquid (4.6)');
});
test('protein source: 10% of RDA per 100 g (4.6 g), Borderline up to 5.4 g, same any-basis logic', () => {
  const src = (text) => hp(text, '200 Grams', 'Source of Protein');
  assert.equal(src('Protein 4.5 g per 100 g').tier, 'mismatch');
  assert.equal(src('Protein 4.6 g per 100 g').tier, 'note');
  assert.equal(src('Protein 5.4 g per 100 g').tier, 'none');
});
test('protein: a value with no clear basis, or only per serving, stays Cannot check', () => {
  assert.equal(hp('Protein 11.6 G').reason, 'nutrition-basis-unclear');
  assert.equal(hp('Protein 6.0 g per serving of 40 g').reason, 'nutrition-basis-unclear');
  assert.equal(hp('rich in protein and fibre').reason, 'no-nutrition');
});
// ---- other nutrient claims: values only when parseable on the page, otherwise Cannot check ----
const nut = (title, text, qty = '200 Grams') => one(page(title, { nutrition: [text], qty }));
test('nutrient claims: limits are inclusive for "not more than" and "at least"; 1 over (or under) is a possible mismatch', () => {
  const rows = [
    ['Low Fat', 'Fat 3 g per 100 g', 'none'], ['Low Fat', 'Total Fat 3.1 g per 100 g', 'mismatch'],
    ['Fat Free', 'Fat 0.5 g per 100 g', 'none'], ['Fat Free', 'Fat 0.6 g per 100 g', 'mismatch'],
    ['Saturated Fat Free', 'Saturated Fat 0.1 g per 100 g', 'none'], ['Saturated Fat Free', 'Saturated Fat 0.2 g per 100 g', 'mismatch'],
    ['Trans Fat Free', 'Trans Fat 0.1 g per 100 g', 'none'], ['Trans Fat Free', 'Trans Fat 0.2 g per 100 g', 'mismatch'],
    ['Sugar Free', 'Sugars 0.5 g per 100 g', 'none'], ['Sugar Free', 'Total Sugars 0.6 g per 100 g', 'mismatch'],
    ['Low Sugar', 'Sugars 5 g per 100 g', 'none'], ['Low Sugar', 'Sugars 5.1 g per 100 g', 'mismatch'],
    ['Low Sodium', 'Sodium 120 mg per 100 g', 'none'], ['Low Sodium', 'Sodium 130 mg per 100 g', 'mismatch'],
    ['Very Low Sodium', 'Sodium 0.04 g per 100 g', 'none'], ['Very Low Sodium', 'Sodium 0.05 g per 100 g', 'mismatch'],
    ['Sodium Free', 'Sodium 5 mg per 100 g', 'none'], ['Sodium Free', 'Sodium 6 mg per 100 g', 'mismatch'],
    ['Low Calorie', 'Energy 40 kcal per 100 g', 'none'], ['Low Calorie', 'Energy 41 kcal per 100 g', 'mismatch'],
    ['Source of Fibre', 'Dietary Fibre 3 g per 100 g', 'none'], ['Source of Fibre', 'Dietary Fibre 2.9 g per 100 g', 'mismatch'],
    ['High Fibre', 'Fibre 6 g per 100 g', 'none'], ['High Fibre', 'Fibre 5.9 g per 100 g', 'mismatch']
  ];
  for (const [title, text, tier] of rows) assert.equal(nut(title, text).tier, tier, `${title} / ${text}`);
});
test('nutrient claims: liquids use per 100 ml limits', () => {
  assert.equal(nut('Low Fat', 'Fat 1.5 g per 100 ml', '500 Millilitres').tier, 'none');
  assert.equal(nut('Low Fat', 'Fat 1.6 g per 100 ml', '500 Millilitres').tier, 'mismatch');
  assert.equal(nut('Energy Free', 'Energy 4 kcal per 100 ml', '330 Millilitres').tier, 'none');
  assert.equal(nut('Zero Calories', 'Energy 5 kcal per 100 ml', '330 Millilitres').tier, 'mismatch');
});
test('nutrient claims: energy free on a solid has no limit in the regulation, so Cannot check with the rule text', () => {
  const r = nut('Zero Calories', 'Energy 3 kcal per 100 g', '200 Grams');
  assert.deepEqual([r.tier, r.reason], ['cannot-check', 'rule-note']);
  assert.match(r.detail.text, /liquids only/);
});
test('nutrient claims: kJ-only energy is converted at 4.2 and says so; salt gives sodium as salt / 2.5', () => {
  const e = nut('Low Calorie', 'Energy 1000 kJ per 100 g');
  assert.equal(e.tier, 'mismatch');
  assert.match(e.detail.text, /kcal from kJ \/ 4\.2/);
  const s = nut('Low Sodium', 'Salt 0.5 g per 100 g');
  assert.equal(s.tier, 'mismatch');
  assert.match(s.detail.text, /sodium from salt \/ 2\.5/);
  assert.equal(nut('Low Sodium', 'Salt 0.25 g per 100 g').tier, 'none');
});
test('nutrient claims: low saturated fat also needs at most 10% of energy; no energy value is Cannot check', () => {
  assert.equal(nut('Low Saturated Fat', 'Saturated Fat 1.5 g per 100 g, Energy 400 kcal').tier, 'none');
  assert.equal(nut('Low Saturated Fat', 'Saturated Fat 1.5 g per 100 g, Energy 100 kcal').tier, 'mismatch');
  const c = nut('Low Saturated Fat', 'Saturated Fat 1 g per 100 g');
  assert.deepEqual([c.tier, c.reason], ['cannot-check', 'rule-note']);
});
test('nutrient claims: a nutrient row is not read from a different row (saturated, trans, added sugars)', () => {
  assert.equal(nut('Fat Free', 'Saturated Fat 4 g per 100 g').reason, 'no-nutrition');
  assert.equal(nut('Saturated Fat Free', 'Fat 4 g per 100 g').reason, 'no-nutrition');
  assert.equal(nut('Sugar Free', 'Added Sugars 0 g per 100 g').reason, 'no-nutrition');
  assert.equal(nut('Trans Fat Free', 'Fat 4 g per 100 g').reason, 'no-nutrition');
});
test('nutrient claims: no value, or no basis, is Cannot check and never a mismatch', () => {
  for (const title of ['Low Fat', 'Sugar Free', 'Low Sodium', 'High Fibre', 'Source of Protein', 'Low Calorie']) {
    const none = one(page(title, { nutrition: [] }));
    assert.deepEqual([none.tier, none.reason], ['cannot-check', 'no-nutrition'], title);
  }
  assert.equal(nut('Low Fat', 'Fat 2 g').reason, 'nutrition-basis-unclear');
  assert.equal(nut('Low Fat', 'Fat 2 g per serving').reason, 'nutrition-basis-unclear');
  assert.equal(nut('Low Fat', 'Fat < 0.5 g per 100 g').reason, 'no-nutrition', 'a "less than" value is not parsed');
});
// ---- owner decision: sweeteners and polyols give an Info note naming the sweetener, never a mismatch ----
test('sweeteners: "sugar free" with sucralose and maltitol gives Info notes naming each, plus the normal sugar check', () => {
  const r = evaluate(page('Sugar Free Chocolate', { ing: 'Cocoa, maltitol, sucralose', nutrition: ['Sugars 0.1 g per 100 g'] }));
  assert.deepEqual(r.map((x) => x.tier), ['info', 'none']);
  assert.deepEqual(r[0].terms.map((t) => t.text).sort(), ['Contains maltitol (a sweetener, not a sugar; compliant)', 'Contains sucralose (a sweetener, not a sugar; compliant)']);
  assert.ok(r[0].terms.every((t) => t.kind === 'sweetener'));
});
test('sweeteners: never a mismatch for sugar free, low sugar or no added sugar, whatever the sweetener', () => {
  for (const ing of ['Oats, aspartame', 'Oats, acesulfame K', 'Oats, stevia', 'Oats, sweetener (INS 960)', 'Oats, erythritol', 'Oats, sorbitol', 'Oats, INS 955', 'Oats, polyols']) {
    for (const title of ['Sugar Free', 'Low Sugar', 'No Added Sugar']) {
      const r = evaluate(page(title, { ing, nutrition: ['Sugars 1 g per 100 g'] }));
      const info = r.filter((x) => x.tier === 'info');
      assert.equal(info.length, 1, `${title} / ${ing}`);
      assert.ok(!r.some((x) => x.tier === 'mismatch' && x.check === 'ingredients'), `${title} / ${ing}`);
      assert.ok(info[0].terms.every((t) => /^Contains .+ \(a sweetener, not a sugar; compliant\)$/.test(t.text)));
    }
  }
});
test('sweeteners: with no sugar value on the page the sweetener Info still shows next to Cannot check', () => {
  const r = evaluate(page('Sugar Free', { ing: 'Oats, sucralose', nutrition: [] }));
  assert.deepEqual(r.map((x) => [x.tier, x.reason || '']), [['info', ''], ['cannot-check', 'no-nutrition']]);
});
test('sweeteners: a real sugar value over the limit is still a mismatch, and the sweetener stays an Info', () => {
  const r = evaluate(page('Low Sugar', { ing: 'Oats, aspartame', nutrition: ['Sugars 8 g per 100 g'] }));
  assert.deepEqual(r.map((x) => x.tier), ['mismatch', 'info']);
});
test('sweeteners: the sweetener name is highlighted in the ingredients text', () => {
  const r = evaluate(page('No Added Sugar', { ing: 'Oats, Sucralose', nutrition: [] }));
  assert.equal(r[0].terms[0].mark, 'Sucralose');
});
// ---- no added salt (Reg 6(2)) and claims that need a lab ----
test('no added salt: added salt, salty ingredients and salt substitutes are mismatches; plain ingredients are not', () => {
  const salt = (ing) => evaluate(page('No Added Salt', { ing }));
  assert.deepEqual(salt('Oats, iodised salt').map((r) => [r.tier, r.terms.map((t) => t.text.toLowerCase())]), [['mismatch', ['iodised salt']]]);
  assert.equal(salt('Oats, soya sauce')[0].tier, 'mismatch');
  assert.equal(salt('Oats, seaweed')[0].tier, 'mismatch');
  assert.equal(salt('Oats, water')[0].tier, 'none');
  assert.deepEqual(evaluate(page('No Added Salt', { ing: '' })).map((r) => [r.tier, r.reason]), [['cannot-check', 'no-ingredients']]);
});
test('claims that need a lab are always Cannot check, never a mismatch', () => {
  for (const [title, claim] of [['Gluten Free', 'gluten-free'], ['Lactose Free', 'lactose-free'], ['With Probiotics', 'probiotic'], ['Low GI', 'low-gi'], ['Omega 3', 'omega-3'], ['With DHA', 'dha']]) {
    const r = one(page(title, { ing: 'Oats, wheat gluten, lactose, honey', nutrition: ['Fat 0 g per 100 g'] }));
    assert.deepEqual([r.claim, r.tier, r.reason], [claim, 'cannot-check', 'needs-lab']);
    assert.match(r.detail.text, /^Cannot check from label text: /);
  }
});
test('cholesterol: no declared value is Cannot check (needs a declared value); a declared page value is compared with the limit', () => {
  const none = one(page('Cholesterol Free', { ing: 'Oats', nutrition: ['Fat 0 g per 100 g'] }));
  assert.deepEqual([none.claim, none.tier, none.reason, none.check], ['cholesterol', 'cannot-check', 'needs-declared-value', 'nutrition']);
  assert.ok(!/OFF/.test(none.rule.text), 'rule text names no other data source');
  assert.equal(one(page('Cholesterol Free', { ing: 'Oats', nutrition: ['Nutrition per 100 g: Cholesterol 0 mg'] })).tier, 'none');
  const over = one(page('Cholesterol Free', { ing: 'Oats', nutrition: ['Nutrition per 100 g: Cholesterol 12 mg'] }));
  assert.equal(over.tier, 'mismatch');
  assert.match(over.detail.text, /cholesterol 12 mg .*needs at most 5 mg/);
  assert.equal(one(page('Low Cholesterol', { ing: 'Oats', nutrition: ['Nutrition per 100 g: Cholesterol 12 mg'] })).tier, 'none', 'low: 20 mg per 100 g');
});
const packOf = (rows, imageIndex = 2) => ({ imageIndex, basis: 'per 100 g', rows });
const prow = (key, name, value, unit, ruleValue = value, text = `${name} ${value} ${unit}`) => ({ key, name, per100: { value, unit }, rule: { key, value: ruleValue }, text, conf: 90 });
test('pack nutrition: a nutrient claim that is Cannot check on the page uses the pack-image rows, marked as read from the pack', () => {
  const facts = (pack) => { const d = dom(`<html><body><span id="productTitle">Example Cold Pressed Sunflower Oil</span><table id="productDetails_techSpec_section_1"><tr><th>Specialty</th><td>Trans Fat Free, Cholesterol Free</td></tr></table></body></html>`).window.document; const f = readPage(d, '/dp/B0SYNTH050'); f.packNutrition = pack; return f; };
  const before = evaluate(facts(null));
  assert.deepEqual(before.map((r) => [r.claim, r.tier, r.reason]), [['trans-fat-free', 'cannot-check', 'no-nutrition'], ['cholesterol', 'cannot-check', 'needs-declared-value']]);
  const after = evaluate(facts(packOf([prow('trans-fat', 'Trans fat', 0, 'g'), prow('cholesterol', 'Cholesterol', 0, 'mg')])));
  assert.deepEqual(after.map((r) => [r.claim, r.tier, Boolean(r.fromPack), r.viaOcr]), [['trans-fat-free', 'none', true, true], ['cholesterol', 'none', true, true]]);
  assert.equal(after[0].detail.text, 'trans fat 0 g per 100 g');
  assert.equal(after[0].fromPack.imageIndex, 2);
  assert.equal(after[0].fromPack.rows[0].text, 'Trans fat 0 g');
  // edible oil: trans fat limit is 1 g per 100 g (inclusive), so 1 g passes and 1.5 g is a possible mismatch
  assert.equal(evaluate(facts(packOf([prow('trans-fat', 'Trans fat', 1, 'g')]))).find((r) => r.claim === 'trans-fat-free').tier, 'none');
  const bad = evaluate(facts(packOf([prow('trans-fat', 'Trans fat', 1.5, 'g')]))).find((r) => r.claim === 'trans-fat-free');
  assert.deepEqual([bad.tier, bad.viaOcr, Boolean(bad.fromPack)], ['mismatch', true, true]);
  const chol = evaluate(facts(packOf([prow('cholesterol', 'Cholesterol', 9, 'mg')]))).find((r) => r.claim === 'cholesterol');
  assert.equal(chol.tier, 'mismatch');
});
test('pack nutrition is not used when the page itself has a per-100 value', () => {
  const r = one(page('Trans Fat Free', { ing: 'Oats', nutrition: ['Nutrition per 100 g: Trans fat 0.1 g'] }));
  assert.equal(r.tier, 'none');
  assert.equal(r.fromPack, undefined);
});
test('Reg 6(1)(b) on pack images: found on a pack image, or looked for on every image and not found (still a Note)', () => {
  const base = () => { const d = dom(`<html><body><span id="productTitle">No Added Sugar Juice</span><div id="important-information"><h4>Ingredients:</h4><p>Water, apple pulp, milk solids</p></div></body></html>`).window.document; return readPage(d, '/dp/B0SYNTH051'); };
  const f1 = base(); f1.packDisclaimer = { found: true, imageIndex: 3 };
  const [n1] = evaluate(f1);
  assert.deepEqual([n1.tier, n1.detail.kind, n1.detail.imageIndex], ['note', 'disclaimer-pack', 3]);
  const f2 = base(); f2.packDisclaimer = { found: false };
  const [n2] = evaluate(f2);
  assert.deepEqual([n2.tier, n2.detail.kind], ['note', 'disclaimer-none']);
  assert.ok(!/OFF/.test(n2.detail.text));
});
test('Reg 6(1)(b): naturally sugary ingredients without the disclaimer give a Note, with it nothing', () => {
  const none = evaluate(page('No Added Sugar', { ing: 'Water, apple pulp, milk solids' }));
  assert.deepEqual(none.map((r) => [r.tier, r.terms.length, r.detail && r.detail.kind]), [['note', 0, 'disclaimer']]);
  assert.deepEqual(evaluate(page('No Added Sugar', { ing: 'Water, apple pulp. Contains naturally occurring sugars' })).map((r) => r.tier), ['none']);
});
test('claims found in a bullet are evaluated like title claims', () => {
  const r = evaluate(page('Muesli', { bullets: ['Fat free'], nutrition: ['Fat 2 g per 100 g'] }));
  assert.deepEqual([r[0].claim, r[0].claimSources, r[0].tier], ['fat-free', ['Bullets'], 'mismatch']);
});
test('"no refined sugar" alone yields nothing', () => {
  const r = evaluate({ asin: 'X', titleText: 'Bites No Refined Sugar', bulletTexts: ['no refined sugar'], ingredients: { text: 'Date paste, jaggery', source: 'important-information' }, nutritionTexts: [], meta: {} });
  assert.deepEqual(r, []);
});
test('results are sorted mismatch, note, cannot-check, none', () => {
  const r = evaluate({ asin: 'X', titleText: 'No Added Sugar, No Preservatives, High Protein', bulletTexts: [], ingredients: { text: 'Oats, jaggery, lemon juice concentrate', source: 'important-information' }, nutritionTexts: [], meta: {} });
  assert.deepEqual(r.map((x) => x.tier), ['mismatch', 'note', 'cannot-check', 'none']);
});
test('every result carries the exact rule citation (Version IV, 14.12.2022) and no rule is marked unverified', () => {
  const r = S('xss');
  for (const x of r) {
    assert.match(x.rule.citation, /FSS \(Advertising and Claims\) Regulations, 2018, compendium Version IV \(14\.12\.2022\), Reg 6\(1\)\(a\)\(i\)-\(iv\) and 6\(1\)\(b\)/);
    assert.equal(x.rule.verified, true);
  }
  const hp2 = hp('Protein 9.1 g per 100 g');
  assert.match(hp2.rule.citation, /Schedule I item 11 \(Protein\)/);
  assert.match(hp2.rule.citation, /Version IV \(14\.12\.2022\)/);
  assert.match(nut('Low Fat', 'Fat 4 g per 100 g').rule.citation, /Schedule I item 2 \(fat\)/);
  assert.match(one(page('Gluten Free')).rule.citation, /Schedule I item 19/);
});
test('adversarial 4,000-character ingredient string evaluates in under 500 ms', () => {
  const text = ('syrup syrup no added no added sugar sugar ' + 'a-'.repeat(20)).repeat(25).slice(0, 4000);
  const t0 = performance.now();
  evaluate({ asin: 'X', titleText: 'No Added Sugar No Preservatives', bulletTexts: [], ingredients: { text, source: 'important-information' }, nutritionTexts: [], meta: {} });
  assert.ok(performance.now() - t0 < 500);
});