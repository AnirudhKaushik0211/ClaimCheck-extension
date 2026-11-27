// Parity tests: the assertions of off-claims/tests/rules.test.mjs, run against the vendored copy (the evalcore tests are not ported because evalcore.mjs is not copied).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  cleanIngredients, parseInsNumbers, checkNoAddedSugar, checkNoPreservatives, checkHighProtein,
  proteinThresholdPer100, proteinNeeded, checkProduct, isFlag, sweetenerInfoNotes, nutritionBases, physicalState, PRESERVATIVE_INS, safeOffUrl, offProductUrl, photoLinks, brandName
} from '../src/vendor/rules.mjs';

const known = JSON.parse(readFileSync(new URL('./fixtures/off-claims/known-products.json', import.meta.url), 'utf8')).products;
const byCode = (c) => known.find((p) => p.code === c);
const flags = (code) => checkProduct(byCode(code));
const terms = (code) => flags(code).map((f) => f.term);
const tiersOf = (code) => flags(code).map((f) => f.tier);

test('cleaning strips claim text, prices, addresses and cuts at manufacturer text', () => {
  assert.equal(cleanIngredients('Water, Salt. CONTAINS NO ADDED SUGAR, NO ARTIFICIAL COLOUR'), 'water, salt.');
  assert.ok(!cleanIngredients('Oats, Raisins. MRP Rs. 120.00 Manufactured by Foo Pvt Ltd, 560011').includes('120'));
  assert.equal(cleanIngredients('Oats, Raisins. Manufactured by Foo, sugar lane'), 'oats, raisins');
  assert.equal(cleanIngredients(null), '');
});

test('"sugar" inside claim text is not a hit (word boundaries)', () => {
  assert.deepEqual(checkNoAddedSugar('Date paste, nuts. No added sugar. Sugar free').filter(isFlag).map((f) => f.term), ['date paste']);
  assert.equal(checkNoAddedSugar('Oats, water, no added sugar, without added sugar').filter((f) => f.tier !== 'debatable').length, 0);
  assert.equal(checkNoAddedSugar('Sugarcane fibre, guar gum').length, 0);
});

test('alias matching by tier', () => {
  const t = (s) => checkNoAddedSugar(s).map((f) => f.tier + ':' + f.term);
  assert.deepEqual(t('Oats, gur'), ['added-sugar:gur']);
  assert.ok(t('Oats, brown rice syrup').includes('added-sugar:brown rice syrup'));
  assert.ok(t('Oats, liquid glucose').includes('added-sugar:liquid glucose'));
  assert.ok(t('Oats, maltodextrin').includes('sugar-like:maltodextrin'));
  assert.ok(!t('Oats, whole dates').some((x) => x.includes('dates')), 'whole dried fruit is not a flag');
  assert.ok(t('Honey').filter((x) => !x.startsWith('info:') && !x.startsWith('note:')).every((x) => x.startsWith('debatable:')));
  assert.ok(t('Oats, honey').includes('added-sugar:honey'));
  assert.ok(t('Water, lemon juice concentrate').every((x) => x.startsWith('debatable:')));
});

test('INS parsing: prefixes, lists and bare numbers inside preservative brackets', () => {
  const nums = (s) => parseInsNumbers(cleanIngredients(s)).map((x) => x.base).sort();
  assert.deepEqual(nums('Preservative (INS 202)'), [202]);
  assert.deepEqual(nums('Preservatives (202, 281)'), [202, 281]);
  assert.deepEqual(nums('Preservative(s) (211)'), [211]);
  assert.deepEqual(nums('Flavour enhancer (E 627, 631)'), [627, 631]);
  assert.deepEqual(nums('preservative E202'), [202]);
  assert.deepEqual(nums('Modified starch (INS 1422)'), [1422]);
  assert.deepEqual(nums('Humectants (420, 422)'), []);
});

test('preservative check by functional class (Reg 6(3)), not by INS range', () => {
  assert.equal(checkNoPreservatives('Water, sodium benzoate').length, 1);
  assert.equal(checkNoPreservatives('Acidity regulator (INS 330)').length, 0);
  assert.equal(checkNoPreservatives('Water, vinegar').length, 0);
  assert.ok(checkNoPreservatives('Preservative (INS 211)').every((f) => f.tier === 'preservative' && f.clause === 'Reg 6(3)'));
});
// ---- Reg 6(1): no added sugar ----
const sugar = (s) => checkNoAddedSugar(s);
const sugarFlags = (s) => sugar(s).filter(isFlag);
test('Reg 6(1)(a)(i): sugars of any type added are flagged with the sub-clause', () => {
  for (const ing of ['sugar', 'sucrose', 'glucose', 'dextrose', 'liquid glucose', 'fructose', 'invert sugar', 'honey', 'molasses', 'jaggery', 'gur', 'khandsari', 'mishri', 'corn syrup', 'rice syrup', 'maple syrup', 'agave syrup', 'date syrup', 'golden syrup', 'malt extract', 'maltose syrup', 'lactose']) {
    const f = sugarFlags(`Oats, ${ing}`);
    assert.ok(f.some((x) => x.tier === 'added-sugar' && x.clause === 'Reg 6(1)(a)(i)'), ing);
  }
});
test('Reg 6(1)(a)(ii): ingredients that contain sugars are flagged', () => {
  for (const ing of ['jam', 'jelly', 'sweetened chocolate', 'compound chocolate', 'sweetened cranberries', 'candied papaya', 'sweetened condensed milk']) {
    assert.ok(sugarFlags(`Oats, ${ing}`).some((x) => x.clause === 'Reg 6(1)(a)(ii)'), ing);
  }
});
test('Reg 6(1)(a)(iii): sugar substitutes are flagged, reconstituted juice is not', () => {
  assert.ok(sugarFlags('Oats, apple juice concentrate').some((x) => x.clause === 'Reg 6(1)(a)(iii)'));
  assert.ok(sugarFlags('Oats, date paste').some((x) => x.clause === 'Reg 6(1)(a)(iii)'));
  assert.ok(sugarFlags('Oats, date powder').some((x) => x.clause === 'Reg 6(1)(a)(iii)'));
  assert.equal(sugarFlags('Water, apple juice from concentrate').length, 0);
  const whole = sugarFlags('Oats, whole dates');
  assert.deepEqual(whole, [], 'whole fruit is not a listed substitute (Reg 6(1)(b), naturally present)');
});
test('Reg 6(1)(a)(iv): maltodextrin and hydrolysed starch are a possible concern, not definite', () => {
  assert.equal(sugarFlags('Oats, maltodextrin')[0].tier, 'sugar-like');
  assert.equal(sugarFlags('Oats, maltodextrin')[0].clause, 'Reg 6(1)(a)(iv)');
  assert.ok(sugarFlags('Oats, hydrolysed starch').some((x) => x.tier === 'sugar-like'));
});
test('Reg 2(1)(o) and 6(1): sweeteners and polyols are never flagged, only an Info note names them', () => {
  const r = sugar('Oats, sucralose, maltitol syrup, sorbitol, sweetener (INS 950)');
  assert.deepEqual(r.filter(isFlag), []);
  const infos = r.filter((f) => f.tier === 'info').map((f) => f.term);
  assert.ok(infos.includes('Contains sucralose (a sweetener, not a sugar; compliant)'));
  assert.ok(infos.some((x) => /maltitol/.test(x)) && infos.some((x) => /sorbitol/.test(x)) && infos.some((x) => /acesulfame/.test(x)));
  assert.equal(sweetenerInfoNotes('Stevia (INS 960), erythritol')[0].tier, 'info');
  assert.equal(sweetenerInfoNotes('Sweetener (INS 960)').length, 1);
});
test('info notes are not flags: every finding for a sweetener product is a non-flag', () => {
  const fs = checkProduct({ code: '1', claims: ['no-added-sugar'], ingredients_text: 'Oats, sucralose' });
  assert.ok(fs.length > 0 && fs.every((f) => !isFlag(f)));
});
test('bug: fructo-oligosaccharide (fibre) is not fructose; Reg 2(1)(o)', () => {
  for (const s of ['Milk, Fructose Oligo Saccharide (FOS)', 'Oats, fructo-oligosaccharide', 'Oats, fructooligosaccharides', 'Oats, oligofructose']) assert.deepEqual(sugarFlags(s), [], s);
  assert.ok(sugarFlags('Oats, fructose').some((f) => f.term === 'fructose'), 'real fructose still flagged');
});
test('bug: "naturally occurring sugars" text is a disclaimer, not an ingredient; Reg 6(1)(b)', () => {
  assert.deepEqual(sugarFlags('Oats, natural sweetener [Stevia (INS 960)] Contains Naturally Occurring Sugars'), []);
  assert.ok(!cleanIngredients('Dates. CONTAINS NATURALLY OCCURRING SUGARS').includes('sugar'));
});
test('Reg 6(1)(b): note when natural sugar sources and no disclaimer text; never a mismatch', () => {
  const none = sugar('Water, apple pulp, milk solids');
  assert.deepEqual(none.filter(isFlag), []);
  assert.ok(none.some((f) => f.tier === 'note' && f.clause === 'Reg 6(1)(b)' && /may be on pack/.test(f.term)));
  assert.ok(!sugar('Water, apple pulp. Contains naturally occurring sugars').some((f) => f.tier === 'note'));
  assert.ok(!sugar('Oats, rice flour').some((f) => f.tier === 'note'), 'no natural sugar source, no note');
  assert.ok(!sugar('Milk, sugar').some((f) => f.tier === 'note'), 'added sugar present: the note does not apply');
});
test('bug: "may contain" advisory does not truncate real ingredients; only the advisory is stripped', () => {
  assert.ok(cleanIngredients('Oats, may contain traces of nuts, honey').includes('honey'));
  assert.ok(sugarFlags('Oats (may contain almond), honey').some((f) => f.term === 'honey'));
  assert.ok(cleanIngredients('Rajma, salt. May Contains Almond, Cashew Nut, Sesame Seed & Sulphite.').indexOf('sulphite') < 0);
  assert.equal(checkNoPreservatives('Rajma, salt. May Contains Almond, Sesame Seed & Sulphite.').length, 0, 'advisory sulphite is not an ingredient');
  assert.ok(cleanIngredients('Allergen information: contains milk, soy. Sugar').includes('sugar'));
  assert.equal(cleanIngredients('Oats. Manufactured by Foo, sugar lane'), 'oats', 'manufacturer text is still cut');
});

// ---- Reg 6(3): no preservatives ----
test('Reg 6(3): functional-class preservatives are flagged', () => {
  for (const n of [200, 202, 211, 220, 223, 234, 235, 249, 250, 280, 282]) {
    assert.ok(PRESERVATIVE_INS.has(n));
    assert.ok(checkNoPreservatives(`Water, INS ${n}`).some((f) => f.tier === 'preservative'), 'INS ' + n);
  }
  assert.ok(checkNoPreservatives('Water, Potassium Sorbate, Nisin').length === 2);
});
test('Reg 6(3): acidity regulators and antioxidants are not preservatives (INS 296 malic acid)', () => {
  for (const s of ['Acidity regulator (INS 296)', 'Acidity regulator (INS 270)', 'Acidity regulator (INS 260)', 'Antioxidant (INS 300)', 'Acidity regulator (INS 330)', 'Malic acid, lactic acid, acetic acid, ascorbic acid, citric acid']) {
    assert.deepEqual(checkNoPreservatives(s), [], s);
  }
});
test('Reg 6(3): an additive the label itself lists under Preservative is flagged', () => {
  assert.ok(checkNoPreservatives('Water, Preservative (INS 296)').some((f) => f.term === 'INS 296'));
  assert.ok(checkNoPreservatives('Water, Class II Preservative (330)').some((f) => f.term === 'INS 330'));
  assert.ok(checkNoPreservatives('Water, Preservative (Citric Acid)').some((f) => f.term === 'citric acid'));
});

// ---- Schedule I item 11: high protein ----
test('Schedule I item 11: thresholds at RDA 46 g and 54 g on each basis', () => {
  assert.equal(proteinThresholdPer100('40 g').grams, 9.2);
  assert.equal(proteinThresholdPer100('200ml').grams, 4.6);
  assert.equal(proteinNeeded('per100g'), 9.2);
  assert.equal(proteinNeeded('per100ml'), 4.6);
  assert.equal(proteinNeeded('per100kcal'), 4.6);
  assert.equal(proteinNeeded('perServing'), 9.2);
  assert.ok(Math.abs(proteinNeeded('per100g', 54) - 10.8) < 1e-9);
});
test('Schedule I item 11: Possible mismatch only below 9.2 g/100 g when no other basis passes (46 g RDA)', () => {
  const below = checkHighProtein({ proteins_100g: 9.1 }, '40 g');
  assert.equal(below.length, 1);
  assert.equal(below[0].tier, 'below-threshold');
  assert.equal(checkHighProtein({ proteins_100g: 9.2 }, '40 g').filter(isFlag).length, 0);
});
test('Schedule I item 11: Borderline note between 9.2 and 10.8 g/100 g, not a flag', () => {
  const b = checkHighProtein({ proteins_100g: 10 }, '40 g');
  assert.equal(b.length, 1);
  assert.equal(b[0].tier, 'note');
  assert.match(b[0].term, /^Borderline/);
  assert.ok(!isFlag(b[0]));
});
test('Schedule I item 11: clear pass above 54 g reference gives no finding', () => {
  assert.deepEqual(checkHighProtein({ proteins_100g: 11 }, '40 g'), []);
  assert.deepEqual(checkHighProtein({ proteins_100g: 25 }, '40 g'), []);
});
test('Schedule I item 11: liquids use 10% per 100 ml (4.6 g)', () => {
  assert.equal(checkHighProtein({ proteins_100g: 4.5 }, '200 ml')[0].tier, 'below-threshold');
  assert.equal(checkHighProtein({ proteins_100g: 4.6 }, '1 l').filter(isFlag).length, 0);
});
test('Schedule I item 11: any computable basis passing makes the claim compliant (OR)', () => {
  // 8 g/100 g fails per 100 g (9.2) but 400 kcal... per 100 kcal = 8 / 100 * 100 = 8 g >= 4.6 passes
  assert.equal(checkHighProtein({ proteins_100g: 8, 'energy-kcal_100g': 100 }, '40 g').filter(isFlag).length, 0);
  // per serving: 8 g/100 g and a 150 g serving = 12 g >= 9.2
  assert.equal(checkHighProtein({ proteins_100g: 8, 'energy-kcal_100g': 400 }, '40 g', { serving_quantity: 150 }).filter(isFlag).length, 0);
  // all bases fail
  assert.equal(checkHighProtein({ proteins_100g: 8, 'energy-kcal_100g': 400 }, '40 g', { serving_quantity: 30 })[0].tier, 'below-threshold');
  assert.deepEqual(nutritionBases({ nutriments: { proteins_100g: 8, 'energy-kcal_100g': 400, proteins_serving: 3 }, quantity: '40 g' }, 'proteins').map((b) => b.basis), ['per100g', 'per100kcal', 'perServing']);
});
test('Schedule I item 11: solid or liquid unknown tries both and fails only if both fail', () => {
  assert.equal(physicalState('', ['en:beverages']), 'liquid');
  assert.equal(physicalState('1 kg'), 'solid');
  assert.equal(physicalState('pack'), 'unknown');
  assert.equal(checkHighProtein({ proteins_100g: 5 }, 'pack').filter(isFlag).length, 0, 'passes as a liquid (4.6)');
  assert.equal(checkHighProtein({ proteins_100g: 4 }, 'pack')[0].tier, 'below-threshold');
});
test('Schedule I item 11: no protein value is "Cannot check: no nutrition data", never a mismatch', () => {
  for (const n of [{}, undefined, null, { proteins_100g: null }]) {
    const r = checkHighProtein(n, '40 g');
    assert.equal(r.length, 1);
    assert.equal(r[0].tier, 'cannot-check');
    assert.equal(r[0].term, 'Cannot check: no nutrition data');
    assert.ok(!isFlag(r[0]));
  }
});
test('known true positives are flagged', () => {
  assert.ok(terms('8900000000011').includes('raw jaggery') || terms('8900000000011').includes('jaggery'));
  const coffeeCake = terms('8900000000022');
  assert.ok(coffeeCake.some((x) => /rice syrup/.test(x)), 'rice syrup');
  assert.ok(coffeeCake.includes('jaggery'));
  assert.ok(coffeeCake.some((x) => /corn syrup/.test(x)));
  assert.ok(terms('8900000000033').includes('honey'));
  assert.ok(terms('8900000000044').some((x) => /apple juice concentrate/.test(x)));
  assert.ok(terms('8900000000055').some((x) => /date powder/.test(x)));
  const pie = flags('8900000000066');
  assert.ok(pie.some((f) => f.claim === 'no-preservatives' && /202/.test(f.term) && f.tier === 'preservative'));
  assert.ok(pie.some((f) => /281/.test(f.term)));
  assert.equal(flags('8900000000077')[0].tier, 'below-threshold');
});

test('known false positives are not flagged', () => {
  assert.deepEqual(flags('8900000000088'), [], 'sample vinegar: address and claim text only');
  assert.deepEqual(flags('8900000000099'), [], 'bare "sugar" entry');
});

test('every finding carries code, claim, tier, term and a rule citation', () => {
  for (const p of known) for (const f of checkProduct(p)) {
    assert.ok(f.code && f.claim && f.tier && f.term && f.rule.id && f.rule.citation);
  }
});

test('URL safety: only https openfoodfacts.org hosts', () => {
  assert.ok(safeOffUrl('https://images.openfoodfacts.org/images/x.jpg'));
  assert.ok(safeOffUrl('https://world.openfoodfacts.org/product/123'));
  assert.equal(safeOffUrl('http://world.openfoodfacts.org/product/1'), null);
  assert.equal(safeOffUrl('https://openfoodfacts.org.evil.com/x'), null);
  assert.equal(safeOffUrl('https://evilopenfoodfacts.org/x'), null);
  assert.equal(safeOffUrl('javascript:alert(1)'), null);
  assert.equal(safeOffUrl('https://user:pw@openfoodfacts.org/'), null);
  assert.equal(offProductUrl('8900000000077'), 'https://world.openfoodfacts.org/product/8900000000077');
  assert.equal(offProductUrl('1"><script>'), null);
});

test('photo links come from selected images and use the barcode folder layout', () => {
  assert.deepEqual(photoLinks(byCode('8900000000077')), [], 'no photo uploaded for this record');
  const links = photoLinks(byCode('8900000000011'));
  assert.ok(links.length > 0);
  assert.ok(links.every((l) => l.url.startsWith('https://images.openfoodfacts.org/images/products/890/000/000/0011/')));
  assert.deepEqual(photoLinks({ code: '1', images: {} }), []);
  assert.equal(brandName(['xx:Examplebrand']), 'Examplebrand');
});

