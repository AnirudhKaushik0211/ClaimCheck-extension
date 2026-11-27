import test from 'node:test';
import assert from 'node:assert/strict';
import { detectPageClaims } from '../src/claims.mjs';
import { RULES } from '../src/vendor/rules.mjs';
const ids = (title, bullets = []) => detectPageClaims(title, bullets).map((c) => c.claim);
test('no added sugar variants', () => {
  for (const t of ['No Added Sugar', '0% Added Sugar', '0% sugar', 'zero added sugar', 'No sugar added', 'Zero sugar added', 'without added sugar', 'NIL ADDED SUGARS']) {
    assert.deepEqual(ids(t), ['no-added-sugar'], t);
  }
});
test('no preservatives variants, including "no artificial preservatives"', () => {
  for (const t of ['No Preservatives', 'no artificial preservatives', 'no added preservatives', 'Preservative free', 'free from preservatives', '0% preservatives', 'without preservative']) {
    assert.deepEqual(ids(t), ['no-preservatives'], t);
  }
});
test('high protein, with the Schedule II synonym "rich"', () => {
  for (const t of ['High Protein Bar', 'high-protein oats', 'high in protein', 'Rich in Protein', 'protein rich', 'Protein-rich muesli']) {
    assert.deepEqual(ids(t), ['high-protein'], t);
  }
});
test('"no refined sugar" is its own claim and never triggers no-added-sugar or sugar-free', () => {
  assert.deepEqual(ids('Dry Fruit Bites No Refined Sugar'), ['no-refined-sugar']);
  assert.deepEqual(ids('refined sugar free'), ['no-refined-sugar']);
  assert.deepEqual(ids('free from refined sugar'), ['no-refined-sugar']);
});
// One test per new claim: every phrase is a detection, with Schedule II synonyms (free = zero/no/without/negligible, low = little/few/lite/light, high = rich, source = provides/contains).
const NEW = {
  'low-energy': ['Low Calorie', 'low energy', 'low in calories', 'Lite calories', 'few calories', 'low-calorie snack'],
  'energy-free': ['Zero Calories', 'calorie free', 'no calories', 'without calories', 'energy free'],
  'low-fat': ['Low Fat Milk', 'low-fat', 'low in fat', 'little fat', 'light fat'],
  'fat-free': ['Fat Free', 'fat-free', 'zero fat', 'no fat', 'without fat', 'free from fat'],
  'low-saturated-fat': ['Low Saturated Fat', 'low sat fat', 'low in saturated fats'],
  'saturated-fat-free': ['Saturated Fat Free', 'zero saturated fat', 'no saturated fat'],
  'trans-fat-free': ['Trans Fat Free', 'zero trans fat', 'no trans-fat', 'free from trans fats', 'without trans fat'],
  'low-sugar': ['Low Sugar', 'low in sugar', 'low-sugar', 'little sugar', 'low sugars'],
  'sugar-free': ['Sugar Free', 'sugar-free', 'zero sugar', 'no sugar', 'without sugar', 'free from sugar', 'sugars free'],
  'low-sodium': ['Low Sodium', 'low salt', 'low in sodium', 'low-sodium salt'],
  'very-low-sodium': ['Very Low Sodium', 'very low in sodium', 'very low salt'],
  'sodium-free': ['Sodium Free', 'salt free', 'zero sodium', 'no sodium', 'without salt'],
  'protein-source': ['Source of Protein', 'good source of protein', 'provides protein', 'excellent source of protein'],
  'fibre-source': ['Source of Fibre', 'source of dietary fiber', 'good source of fibre', 'provides fibre'],
  'high-fibre': ['High Fibre', 'high in fiber', 'rich in dietary fibre', 'fibre rich', 'high-fiber'],
  'no-added-salt': ['No Added Salt', 'no salt added', 'without added salt', 'zero added salt', 'no added sodium', 'non-addition of salt'],
  'gluten-free': ['Gluten Free', 'gluten-free', 'free from gluten', 'no gluten', 'zero gluten'],
  'lactose-free': ['Lactose Free', 'lactose-free milk', 'no lactose', 'without lactose'],
  probiotic: ['Probiotic Curd', 'with probiotics'],
  'low-gi': ['Low GI', 'low glycemic index', 'low glycaemic', 'low-GI rice'],
  'omega-3': ['Omega 3', 'omega-3 rich', 'Omega3'],
  dha: ['DHA', 'with DHA', 'docosahexaenoic acid'],
  cholesterol: ['Cholesterol Free', 'zero cholesterol', 'no cholesterol', 'low cholesterol', 'low in cholesterol']
};
for (const [claim, phrases] of Object.entries(NEW)) {
  test(`detects ${claim}`, () => {
    assert.ok(RULES[claim], `${claim} has a shared rule`);
    for (const p of phrases) assert.ok(ids(p).includes(claim), `${p} -> ${ids(p).join(',') || 'nothing'}`);
    // detected from a bullet too, with the original case kept in the phrase
    const r = detectPageClaims('Plain title', ['x', phrases[0]]).find((c) => c.claim === claim);
    assert.ok(r && r.source === 'bullet 2' && phrases[0].toLowerCase().includes(r.phrase.toLowerCase()), phrases[0]);
  });
}
test('new claims do not trigger each other by accident', () => {
  assert.deepEqual(ids('Saturated Fat Free'), ['saturated-fat-free']);
  assert.deepEqual(ids('Trans Fat Free'), ['trans-fat-free']);
  assert.deepEqual(ids('Low Saturated Fat'), ['low-saturated-fat']);
  assert.deepEqual(ids('Very Low Sodium'), ['very-low-sodium']);
  assert.deepEqual(ids('No Added Salt'), ['no-added-salt']);
  assert.deepEqual(ids('No Added Sugar'), ['no-added-sugar']);
  assert.deepEqual(ids('Unsaturated fat free'), []);
  assert.deepEqual(ids('Sugar free, gluten free'), ['sugar-free', 'gluten-free']);
});
test('negatives', () => {
  assert.deepEqual(ids('No artificial colours'), []);
  assert.deepEqual(ids('This is not no added sugar'), []);
  assert.deepEqual(ids('added preservatives'), []);
  assert.deepEqual(ids('Crunchy oats with dates and nuts'), []);
  assert.deepEqual(ids('Fatty acids and sugarcane'), []);
  assert.deepEqual(ids('Highly protein enriched'), []);
  assert.deepEqual(ids('No Sugar infused Berries'), [], 'a sugar-infused fruit is not a sugar-free claim');
  assert.deepEqual(ids('No sugar coating'), []);
});
test('title preferred over bullets; one entry per claim; phrase keeps original case', () => {
  const r = detectPageClaims('Muesli No Added Sugar', ['zero added sugar', 'High Protein']);
  assert.deepEqual(r.map((c) => [c.claim, c.phrase, c.source]), [['no-added-sugar', 'No Added Sugar', 'title'], ['high-protein', 'High Protein', 'bullet 2']]);
});
test('non-string inputs do not throw', () => {
  assert.deepEqual(detectPageClaims(undefined, [null, 5]), []);
});
test('a 600-character bullet of repeated near-matches is scanned in under 200 ms', () => {
  const t0 = performance.now();
  detectPageClaims('x', ['low '.repeat(150), 'sugar '.repeat(100), 'no no no '.repeat(70)]);
  assert.ok(performance.now() - t0 < 200);
});
