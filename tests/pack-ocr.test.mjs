// Pack images, 0.2.1: nutrition tables read by OCR, the Reg 6(1)(b) statement, image URL variants, retry choice, panel wording.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePackNutrition, isNutritionTable } from '../src/pack-nutrition.mjs';
import { findDisclaimer, editDistance, isNutritionHit } from '../src/ocr-hits.mjs';
import { largestImageUrl } from '../src/image-allow.mjs';
import { needsRetry, retryOptions, hitsIn } from '../src/offscreen.mjs';
import { layoutOf } from '../src/ocr-engine.mjs';
import { resultSentence, resultMessage, STRINGS, footerText, packNutritionRows, valuesDiffer } from '../src/ui.mjs';
import { OCR_CONFIG } from '../src/ocr-config.mjs';
import { pageWording } from '../src/evaluate.mjs';

// Synthetic text in the layout of a bottle back label (typical values table, per 100 g and per serve / % RDA columns).
const OIL_TABLE = [
  'Nutritional Information (Typical values)',
  'Serve size: 2 tsp (approx. 9.1 g/10 ml)',
  'Servings per pack: 100 Per 100 g Per serve % RDA',
  'Energy 900 kcal 4.5',
  'Protein 0 g -',
  'Carbohydrate 0 g -',
  'Total Sugars 0 g -',
  'Added Sugars 0 g 0',
  'Total Fat 100 g 14.9',
  'Saturated Fat 12.1 g 5.5',
  'Monounsaturated Fatty Acids (MUFA) 26.9 g -',
  'Polyunsaturated Fatty Acids (PUFA) 60.7 g -',
  'Omega-3 Fatty Acids 0.16 g -',
  'Omega-6 Fatty Acids 60.5 g -',
  'Trans fat 0 g 0',
  'Sodium 0.5 mg 0',
  'Cholesterol 0 mg 0',
  'Vitamin E 59.9 mg 55.9',
  'Vitamin K 10.2 mcg 1.8'
].join('\n');
const byKey = (t) => Object.fromEntries(t.rows.map((r) => [r.key, r]));
test('nutrition table: the oil-style table gives every Schedule I row from the per 100 g column; % RDA is ignored', () => {
  const t = parsePackNutrition(OIL_TABLE);
  assert.equal(t.heading, true);
  assert.equal(t.basis, 'per 100 g');
  const k = byKey(t);
  assert.deepEqual(Object.keys(k).sort(), ['added-sugars', 'carbohydrates', 'cholesterol', 'energy-kcal', 'fat', 'proteins', 'saturated-fat', 'sodium', 'sugars', 'trans-fat']);
  assert.deepEqual(k['energy-kcal'].per100, { value: 900, unit: 'kcal' });
  assert.deepEqual(k['trans-fat'].rule, { key: 'trans-fat', value: 0 });
  assert.deepEqual(k.cholesterol.rule, { key: 'cholesterol', value: 0 });
  assert.deepEqual(k['saturated-fat'].per100, { value: 12.1, unit: 'g' });
  assert.deepEqual(k.fat.per100, { value: 100, unit: 'g' });
  assert.deepEqual(k.sodium.per100, { value: 0.5, unit: 'mg' });
  assert.equal(k.sodium.rule.value, 0.0005, 'sodium in grams for the rules');
  for (const r of t.rows) assert.equal(r.perServe, undefined, 'a bare number in the per-serve / % RDA column is a % RDA, never a per-serve value');
  assert.equal(k['trans-fat'].text, 'Trans fat 0 g 0');
  assert.ok(isNutritionTable(OIL_TABLE));
});
test('nutrition table: per-serve column kept only with a unit, and column order follows the header', () => {
  const t = parsePackNutrition('Nutrition Facts\nNutrient Per 100 g Per serving (30 g)\nProtein 12 g 3.6 g\nTotal Fat 20.5 g 6.2 g\nSodium 450 mg 135 mg');
  const k = byKey(t);
  assert.deepEqual([k.proteins.per100, k.proteins.perServe], [{ value: 12, unit: 'g' }, { value: 3.6, unit: 'g' }]);
  assert.deepEqual(k.sodium.rule, { key: 'sodium', value: 0.45 });
  const swapped = byKey(parsePackNutrition('Nutrition Information\nPer serving (30 g) Per 100 g\nProtein 3.6 g 12 g\nTotal Fat 6.2 g 20.5 g'));
  assert.deepEqual([swapped.proteins.per100.value, swapped.proteins.perServe.value], [12, 3.6]);
  assert.deepEqual(swapped.fat.per100, { value: 20.5, unit: 'g' });
});
test('nutrition table: units g, mg, mcg/ug, kcal and kJ; decimals with a comma; Nil and 0', () => {
  const k = byKey(parsePackNutrition('Nutritional Information\nPer 100 ml\nEnergy (kcal) 45\nCholesterol 0.002 g\nTrans fat Nil\nSaturated Fat 0,8 g\nTotal Sugars 4.7 g\nSodium 12 mg\nDietary Fibre 0 g'));
  assert.deepEqual(k['energy-kcal'].per100, { value: 45, unit: 'kcal' });
  assert.deepEqual(k.cholesterol.rule, { key: 'cholesterol', value: 2 }, 'cholesterol in mg for the rules');
  assert.deepEqual(k['trans-fat'].rule, { key: 'trans-fat', value: 0 });
  assert.equal(k['saturated-fat'].per100.value, 0.8);
  assert.equal(k.fiber.rule.value, 0);
  assert.equal(parsePackNutrition('Nutrition Information\nPer 100 ml\nSugars 4 g').basis, 'per 100 ml');
  const kj = byKey(parsePackNutrition('Nutrition Information\nPer 100 g\nEnergy 1650 kJ'));
  assert.deepEqual(kj['energy-kj'].rule, { key: 'energy-kj', value: 1650 });
  const mcg = byKey(parsePackNutrition('Nutrition Information\nPer 100 g\nSodium 900 \u00b5g'));
  assert.ok(Math.abs(mcg.sodium.rule.value - 0.0009) < 1e-12);
});
test('nutrition table: conservative - unclear lines, missing units, implausible values, conflicting repeats and other columns are left out', () => {
  const lines = [
    { t: 'Nutritional Information', c: 90 }, { t: 'Per 100 g Per serve', c: 88 },
    { t: 'Trans fat 0 g 0', c: 55 }, // below the confidence floor
    { t: 'Protein 12', c: 92 }, // non-zero value with no unit
    { t: 'Total Fat 130 g', c: 90 }, // more than 100 g per 100 g
    { t: 'Energy 2500 kcal', c: 90 }, // more than 900 kcal per 100 g
    { t: 'Sodium 120 mg', c: 90 }, { t: 'Sodium 210 mg', c: 90 }, // the same row twice with different values
    { t: 'Total Sugars 8 g', c: 90 }, { t: 'Added Sugars 9 g', c: 90 }, // a part larger than its whole
    { t: 'Carbohydrate 60 g', c: 90 }
  ];
  const k = byKey(parsePackNutrition(lines));
  assert.deepEqual(Object.keys(k).sort(), ['carbohydrates', 'sugars']);
  assert.equal(parsePackNutrition('Nutrition Information\nTrans fat 0 g'), null, 'no per 100 column header: nothing is read');
  assert.equal(parsePackNutrition(''), null);
  assert.equal(isNutritionHit([{ t: 'Per 100 g', c: 90 }, { t: 'Trans fat 0 g', c: 90 }]), false, 'one row and no heading is not enough');
});
test('nutrition table: interleaved columns (label text on the right of the table) do not change the rows', () => {
  const t = parsePackNutrition([
    'Nutritional Information (Typical values) Ingredients: Cold Pressed Example Oil',
    'Per 100 g Per serve % RDA Store in a dry place away from direct heat and light.',
    'Energy 900 kcal 4.5 Mkt by: Example Foods Ltd, 1 Example Road,',
    'Trans fat 0 g 0 Customer care: 1800 000 0000',
    'MUFA 26.9 g - EMAIL: care@example.com Cholesterol 0 mg 0'
  ].join('\n'));
  const k = byKey(t);
  assert.deepEqual(k['energy-kcal'].per100, { value: 900, unit: 'kcal' });
  assert.deepEqual(k['trans-fat'].per100, { value: 0, unit: 'g' });
  assert.deepEqual(k.cholesterol.per100, { value: 0, unit: 'mg' });
});
test('Reg 6(1)(b) statement on pack images: fuzzy match for OCR errors, at most 2 per word', () => {
  for (const s of ['CONTAINS NATURALLY OCCURRING SUGARS', 'contains naturally occurring sugar', 'Contalns naturaly occuring sugars', 'naturallv occurrinq suqars', 'Note: Naturally Occurring Sugars.']) assert.equal(findDisclaimer(s), true, s);
  for (const s of ['contains natural sugars', 'naturally sweet', 'no added sugar', '']) assert.equal(findDisclaimer(s), false, s);
  assert.equal(editDistance('lngadkents', 'ingredients'), 4);
  assert.equal(editDistance('ingadkents', 'ingredients'), 3);
});
test('image URLs are rewritten to the largest useful variant', () => {
  const I = 'https://m.media-amazon.com/images/I/';
  assert.equal(largestImageUrl(I + 'AAA1._SL1000_.jpg'), I + 'AAA1._SL1500_.jpg');
  assert.equal(largestImageUrl(I + 'AAA1._SX679_.jpg'), I + 'AAA1._SL1500_.jpg');
  assert.equal(largestImageUrl(I + 'AAA1._AC_SY300_SX300_.jpg'), I + 'AAA1._SL1500_.jpg');
  assert.equal(largestImageUrl(I + 'AAA1._SS40_.png'), I + 'AAA1._SL1500_.png');
  assert.equal(largestImageUrl(I + 'AAA1._SL1500_.jpg'), I + 'AAA1._SL1500_.jpg');
  assert.equal(largestImageUrl(I + 'AAA1._AC_SL1500_.jpg'), I + 'AAA1._AC_SL1500_.jpg');
  assert.equal(largestImageUrl(I + 'AAA1.jpg'), I + 'AAA1.jpg');
});
test('retry: small or unclear text is read once more, cropped to the main text block and enlarged 2x to 3x', () => {
  assert.equal(needsRetry({ wordHeight: 9, confidence: 80 }), true);
  assert.equal(needsRetry({ wordHeight: 30, confidence: 40 }), true);
  assert.equal(needsRetry({ wordHeight: 30, confidence: 80 }), false);
  assert.equal(needsRetry({ confidence: 80 }), false);
  const o = retryOptions({ wordHeight: 7, box: { x: 370, y: 360, w: 260, h: 500 } });
  assert.equal(o.scale, 3);
  assert.deepEqual(o.crop, { x: 358, y: 348, w: 284, h: 524 });
  assert.equal(o.maxLongSidePx, OCR_CONFIG.retry.maxLongSidePx);
  assert.equal(retryOptions({ wordHeight: 13 }).scale, 2.1538461538461537);
  assert.equal(retryOptions({ wordHeight: 0 }).crop, undefined);
  assert.deepEqual(hitsIn({ text: 'Ingredients: Example Oil', lines: OIL_TABLE.split('\n').map((t) => ({ t, c: 90 })) }), { ingredients: true, nutrition: true, disclaimer: false });
});
test('layout: lines with confidence, median word height and the largest block, mapped back to source pixels', () => {
  const word = (h, c = 90) => ({ bbox: { x0: 0, y0: 0, x1: 10, y1: h }, confidence: c });
  const data = { blocks: [
    { bbox: { x0: 0, y0: 0, x1: 40, y1: 20 }, paragraphs: [{ lines: [{ text: 'small ', confidence: 80.4, words: [word(20)] }] }] },
    { bbox: { x0: 100, y0: 200, x1: 700, y1: 1200 }, paragraphs: [{ lines: [{ text: 'Trans fat 0 g\n', confidence: 91.6, words: [word(24), word(24), word(30)] }] }] }
  ] };
  const l = layoutOf(data, { scale: 2, ox: 10, oy: 20 });
  assert.deepEqual(l.lines, [{ t: 'small', c: 80 }, { t: 'Trans fat 0 g', c: 92 }]);
  assert.equal(l.wordHeight, 12);
  assert.deepEqual(l.box, { x: 60, y: 120, w: 300, h: 500 });
});
const base = { claimPhrase: 'Trans Fat Free', claimSources: ['Product details: Specialty'], terms: [] };
test('wording: pack-read results, cholesterol, the Reg 6(1)(b) variants and the footer', () => {
  assert.deepEqual(resultSentence({ ...base, tier: 'none', check: 'nutrition', fromPack: { imageIndex: 2, rows: [] }, viaOcr: true, detail: { text: 'trans fat 0 g per 100 g' } }),
    ["\u2713 Label says 'Trans Fat Free' (Product details: Specialty) \u2014 pack image shows trans fat 0 g per 100 g, which meets the limit."]);
  assert.deepEqual(resultSentence({ ...base, tier: 'mismatch', check: 'nutrition', fromPack: { imageIndex: 2, rows: [] }, viaOcr: true, detail: { text: 'trans fat 1.5 g per 100 g or 100 ml (needs less than 1 g)' } }),
    ["Label says 'Trans Fat Free' (Product details: Specialty) \u2014 but the pack image shows trans fat 1.5 g per 100 g or 100 ml (needs less than 1 g)."]);
  assert.deepEqual(resultSentence({ ...base, claimPhrase: 'Cholesterol Free', tier: 'cannot-check', reason: 'needs-declared-value' }),
    ["Can't check 'Cholesterol Free' from page text \u2014 no declared cholesterol value on this page (needs at most 5 mg per 100 g for \"free\", 20 mg for \"low\")."]);
  const note = (kind) => resultSentence({ ...base, claimPhrase: 'No Added Sugar', tier: 'note', detail: { text: 'x', kind } })[0];
  assert.equal(note('disclaimer-pack'), "Note: label says 'No Added Sugar' (Product details: Specialty) \u2014 the pack image shows 'Contains naturally occurring sugars' (read by OCR).");
  assert.equal(STRINGS.disclaimerPack, "The pack image shows 'Contains naturally occurring sugars' (read by OCR).");
  assert.match(resultMessage({ ...base, claimPhrase: 'No Added Sugar', tier: 'note', detail: { text: 'x', kind: 'disclaimer-none' } }).why, /OCR may miss small text\./);
  assert.match(note('disclaimer-none'), /was not found on the page or the pack images read\./);
  assert.equal(footerText({ rulesSha256: '2c4057825219c3d623c461e8371b15069eea1b1866471dbc73ae2b61c974a929', rulesCommit: 'ebe7fba' }), 'Text only. Not legal advice. Rules: ClaimCheck rules 2c40578.');
  for (const s of Object.values(STRINGS)) assert.ok(!/\bOFF\b|Open Food Facts|off-claims/.test(s), s);
  assert.equal(pageWording('Cannot check: no energy value on OFF for the "not more than 10% of energy" condition'), 'Cannot check: no energy value on this page for the "not more than 10% of energy" condition');
  assert.equal(pageWording('Label disclaimer "contains naturally occurring sugars" not found in OFF text (may be on pack)'), 'Label disclaimer "contains naturally occurring sugars" not found in the page text (may be on pack)');
});
test('pack nutrition table rows: pack per 100, per serve, page value and "differs" above a small tolerance', () => {
  const pack = { imageIndex: 2, basis: 'per 100 g', rows: parsePackNutrition('Nutrition Facts\nPer 100 g Per serving\nTotal Fat 20 g 6 g\nSodium 450 mg 135 mg\nTrans fat 0 g\nProtein 12 g').rows };
  const rows = packNutritionRows(pack, ['Nutrition per 100 g: Total Fat 20.4 g, Sodium 600 mg, Protein 12 g']);
  const r = Object.fromEntries(rows.map((x) => [x.key, x]));
  assert.deepEqual(r.fat, { key: 'fat', name: 'Total fat', pack: '20 g', serve: '6 g', page: '20.4 g', differs: false });
  assert.deepEqual(r.sodium, { key: 'sodium', name: 'Sodium', pack: '450 mg', serve: '135 mg', page: '600 mg', differs: true });
  assert.deepEqual(r['trans-fat'], { key: 'trans-fat', name: 'Trans fat', pack: '0 g', serve: '', page: '', differs: false });
  assert.equal(r.proteins.differs, false);
  assert.equal(valuesDiffer('energy-kcal', 900, 897), false);
  assert.equal(valuesDiffer('cholesterol', 0, 3), true);
  assert.deepEqual(packNutritionRows(null, []), []);
});
