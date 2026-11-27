// Rules engine for "label claims vs ingredients". Pure functions only.
// No imports, no I/O, no DOM, no Node APIs: runs unchanged in Node and in a browser.
// All input text is untrusted crowd data. This module never builds HTML.
// Source of the rules: FSS (Advertising and Claims) Regulations, 2018, compendium Version IV (14.12.2022). See docs/RULES.md.
const REG = 'FSS (Advertising and Claims) Regulations, 2018, compendium Version IV (14.12.2022)';
export const RULES = {
  'no-added-sugar': {
    id: 'R-SUGAR',
    title: 'No added sugar',
    text: 'A "no added sugar" claim needs ALL of: (i) no sugars of any type added (sucrose, glucose, honey, molasses, corn syrup and similar); (ii) no ingredient that contains sugars as an ingredient (jam, jelly, sweetened chocolate, sweetened fruit pieces); (iii) no sugar-containing ingredient that substitutes for added sugar (non-reconstituted concentrated fruit juice, dried fruit paste); (iv) sugar content not increased by other means (for example enzymes hydrolysing starch). If sugars are naturally present the claim may still be made, but the label must say "CONTAINS NATURALLY OCCURRING SUGARS".',
    citation: `${REG}, Reg 6(1)(a)(i)-(iv) and 6(1)(b). "Sugars" are all monosaccharides and disaccharides, Reg 2(1)(o); sweeteners, polyols and fibres such as fructo-oligosaccharides are not sugars.`,
    verified: true
  },
  'no-preservatives': {
    id: 'R-PRESERV',
    title: 'No preservatives',
    text: 'A claim of non-addition of an additive (here: preservatives) needs that the additive: (a) was not added or removed at manufacture; (b) is not contained in any ingredient, except where naturally present; (c) is allowed in that product; (d) has not been substituted by another additive giving equivalent characteristics. Only additives declared as, or functioning as, preservatives count. Acidity regulators, antioxidants and other classes do not.',
    citation: `${REG}, Reg 6(3). Functional classes come from the FSS (Food Product Standards and Food Additives) Regulations, 2011; the INS list used is in docs/RULES.md.`,
    verified: true
  },
  'high-protein': {
    id: 'R-PROTEIN',
    title: 'High protein',
    text: 'A "rich in / high in protein" claim needs, on any one basis: 20% of the RDA per 100 g (solids), or 10% of the RDA per 100 ml (liquids), or 10% of the RDA per 100 kcal, or 20% of the RDA per serving. The tool uses an RDA of 46 g/day (ICMR-NIN 2020, adult woman) and flags only when every computable basis fails.',
    citation: `${REG}, Schedule I item 11 (Protein); synonyms in Schedule II ('high' = 'rich'); RDA per Reg 2(1)(n) (ICMR-NIN 2020). The 46 g reference person is an assumption, see docs/RULES.md.`,
    verified: true
  }
};
// Protein RDA in g/day (ICMR-NIN 2020: 0.83 g per kg per day). The regulation names no reference person.
// Default is the more lenient adult woman (55 kg, about 46 g) so flags are conservative; the adult man (65 kg, about 54 g) is used for Borderline notes.
export const PROTEIN_RDA_G = 46;
export const PROTEIN_RDA_STRICT_G = 54;
// Percent of RDA per basis for "high/rich" (Schedule I item 11).
export const HIGH_PROTEIN_PCT = { per100g: 20, per100ml: 10, per100kcal: 10, perServing: 20 };
// Percent of RDA per basis for "source" (Schedule I item 11).
export const SOURCE_PROTEIN_PCT = { per100g: 10, per100ml: 5, per100kcal: 5, perServing: 10 };
const EPS = 1e-9;
export const HIGH_PROTEIN_SOLID_PCT = HIGH_PROTEIN_PCT.per100g;
export const HIGH_PROTEIN_LIQUID_PCT = HIGH_PROTEIN_PCT.per100ml;
// Tiers that count as a possible mismatch (a "flag"), strongest first.
export const TIERS = ['added-sugar', 'sugar-like', 'preservative', 'animal-derived', 'composite-natural', 'synthetic-ingredient', 'barred-phrase', 'compound-pure', 'added-salt', 'salty-ingredient', 'salt-substitute', 'above-threshold', 'below-threshold', 'debatable'];
// Tiers that are information only: never a mismatch, never counted as a flag in the review queue or in precision/recall.
export const NON_FLAG_TIERS = ['info', 'note', 'cannot-check'];
/** True when a finding is a possible mismatch (not an info, note or cannot-check finding). */
export function isFlag(f) { return !!f && !NON_FLAG_TIERS.includes(f.tier); }
// ---------- cleaning ----------
const CLAIM_PHRASES = [
  /\b(?:contains?\s+)?naturally\s+(?:occurring|present)\s+sugars?\b|\bsugars?\s+(?:are\s+)?naturally\s+(?:occurring|present)\b/g, // 6(1)(b) disclaimer, not an ingredient
  /\b(?:contains?\s+)?(?:absolutely\s+|totally\s+)?(?:no|zero|0)\s+(?:added\s+|artificial\s+|added\s+artificial\s+)?(?:sugars?|preservatives?|colou?rs?|flavou?rs?|additives?)(?:\s*(?:,|&|and|or)\s*(?:no\s+)?(?:added\s+|artificial\s+)?(?:sugars?|preservatives?|colou?rs?|flavou?rs?|additives?))*/g,
  /\b(?:without|free\s+from|free\s+of)\s+(?:added\s+|artificial\s+)?(?:sugars?|preservatives?|colou?rs?|additives?)\b/g,
  /\b(?:added\s+)?(?:sugar|preservatives?)[\s-]+free\b/g,
  /\b(?:contains?\s+)?(?:no|zero|0|without)\s+(?:added\s+)?(?:sodium\s+)?salts?(?:\s+added)?\b|\bsalt[\s-]+free\b|\b(?:no|without)\s+added\s+sodium(?:\s+salts?)?\b|\bnon[\s-]*addition\s+of\s+(?:sodium\s+)?salts?\b/g, // Reg 6(2) claim text, not an ingredient
  /\b0\s*%\s*added\s+sugars?\b/g,
  /\bsugar\s*\(?0\s*%?\s*\)?/g,
  /\bno\s+added\s+sugars?\b/g,
  /\b(?:no|without|zero)\s+added\s+(?:sucrose|cane\s+sugar|refined\s+sugar)\b/g
];
// Allergen advisory text ("may contain traces of nuts", "allergen information: contains milk, soy") is removed as a phrase,
// never used as a cut point: real ingredients can follow it.
const ALLERGEN_WORD = String.raw`(?:milk|nuts?|peanuts?|groundnuts?|almonds?|cashews?|pistachios?|hazelnuts?|walnuts?|pecans?|soy(?:a|bean)?s?|wheat|gluten|cereals?|sesame|mustard|celery|eggs?|fish|crustaceans?|shellfish|molluscs?|lupin|sulph?ites?|sulphur\s+dioxide|barley|rye|oats?|seeds?|tree\s+nuts?)`;
const ALLERGEN_ITEM = String.raw`${ALLERGEN_WORD}(?:\s+(?:nuts?|seeds?|products?|flour))*`;
const ALLERGEN_LIST = String.raw`(?:traces?\s+of\s+|small\s+amounts?\s+of\s+)?${ALLERGEN_ITEM}(?:\s*(?:,|&|\band\b|\bor\b|\/)\s*${ALLERGEN_ITEM})*`;
const ALLERGEN_PHRASES = [
  new RegExp(String.raw`\bmay\s+contains?\s*:?\s*${ALLERGEN_LIST}`, 'g'),
  new RegExp(String.raw`\ballergen(?:s|\s+information|\s+advice|\s+caution)?\s*[:\-]?\s*(?:contains?\s*:?\s*)?(?:${ALLERGEN_LIST})?`, 'g'),
  /\bmay\s+contains?\b/g // advisory words with no recognised allergen after them: drop the words only
];
const CUT_MARKERS = /(?:^|[.;:!|]\s*|\s)(?:manufactured|mkufactured|manufacturer|marketed|packed\s+(?:by|in|at)|mfd|mfg|best\s+before|use\s+by|net\s+(?:wt|weight|qty|quantity)|mrp|store\s+in|storage|customer\s+care|fssai|batch\s+no|nutrition(?:al)?\s+(?:information|facts)|typical\s+(?:values|approximate)|\*typical)\b/;
/** Remove junk that is not part of the ingredient list. Returns lower-case text. */
export function cleanIngredients(raw) {
  if (typeof raw !== 'string') return '';
  let t = raw.normalize('NFKC').toLowerCase();
  t = t.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+/g, ' ');
  t = t.replace(/(?:rs\.?|inr|mrp|\u20b9|\*)\s*\d[\d,]*(?:\.\d+)?(?:\s*\/-)?/g, ' ');
  t = t.replace(/\b\d{6}\b/g, ' '); // PIN codes
  t = t.replace(/\b\d{3,5}[\s-]?\d{6,8}\b/g, ' '); // phone numbers
  t = t.replace(/[_|~^]+/g, ' ');
  for (const re of ALLERGEN_PHRASES) t = t.replace(re, ' ');
  for (const re of CLAIM_PHRASES) t = t.replace(re, ' ');
  t = t.replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = CUT_MARKERS.exec(t);
  if (m && m.index >= 0) t = t.slice(0, m.index);
  return t.replace(/\s+/g, ' ').trim();
}
// ---------- matching helpers ----------
/** Match and blank out so later, broader patterns cannot match the same words twice. */
function consume(text, re, onMatch) {
  return text.replace(re, (...args) => {
    const m = args[0];
    onMatch(m, args);
    return ' '.repeat(m.length);
  });
}
// ---------- shared sweetener-info helper (never a mismatch: sweeteners and polyols are not sugars, Reg 2(1)(o)) ----------
// [display name, regex, INS numbers]
const SWEETENERS = [
  ['sucralose', /\bsucralose\b/g, [955]],
  ['aspartame', /\baspartame\b/g, [951]],
  ['acesulfame potassium', /\bacesulfame(?:\s+potassium|\s+k)?\b/g, [950]],
  ['saccharin', /\bsaccharin(?:e)?\b/g, [954]],
  ['cyclamate', /\bcyclamates?\b/g, [952]],
  ['stevia (steviol glycosides)', /\b(?:stevia(?:\s+leaf\s+extract)?|steviol\s+glycosides?|stevioside|rebaudiosides?)\b/g, [960]],
  ['neotame', /\bneotame\b/g, [961]],
  ['advantame', /\badvantame\b/g, [969]],
  ['thaumatin', /\bthaumatin\b/g, [957]],
  ['neohesperidine DC', /\bneohesperidin(?:e)?(?:\s+dc|\s+dihydrochalcone)?\b/g, [959]],
  ['monk fruit extract', /\bmonk\s+fruit(?:\s+extract)?\b|\bluo\s+han\s+guo\b/g, []],
  ['sorbitol', /\bsorbitol(?:\s+syrup)?\b/g, [420]],
  ['mannitol', /\bmannitol\b/g, [421]],
  ['isomalt', /\bisomalt\b/g, [953]],
  ['maltitol', /\bmaltitol(?:\s+syrup)?\b/g, [965]],
  ['lactitol', /\blactitol\b/g, [966]],
  ['xylitol', /\bxylitol\b/g, [967]],
  ['erythritol', /\berythritol\b/g, [968]],
  ['polyols', /\b(?:polyols?|sugar\s+alcohols?)\b/g, []]
];
const SWEETENER_ANY = new RegExp(SWEETENERS.map(([, re]) => re.source).join('|'), 'g');
/** Info notes for sweeteners and polyols named in the (cleaned) ingredient text. Shared by every sugar claim type. */
export function sweetenerInfoNotes(rawIngredients, clean = cleanIngredients(rawIngredients)) {
  const names = [];
  for (const [name, re] of SWEETENERS) { re.lastIndex = 0; if (re.test(clean)) names.push(name); re.lastIndex = 0; }
  for (const n of parseInsNumbers(clean)) {
    if (n.base < 950 || n.base > 968) continue;
    const known = SWEETENERS.find(([, , ins]) => ins.includes(n.base));
    const name = known ? known[0] : 'INS ' + n.number;
    if (!names.includes(name)) names.push(name);
  }
  return names.map((name) => ({
    term: `Contains ${name} (a sweetener, not a sugar; compliant)`, tier: 'info', clause: 'Reg 2(1)(o), 6(1)', excerpt: excerptAround(clean, name.split(' ')[0])
  }));
}
// Added sugars by Reg 6(1)(a) sub-clause: [regex, tier, clause]. Order matters: earlier patterns consume their words first.
const C_I = 'Reg 6(1)(a)(i)', C_II = 'Reg 6(1)(a)(ii)', C_III = 'Reg 6(1)(a)(iii)', C_IV = 'Reg 6(1)(a)(iv)';
const FIBRE_NOT_SUGAR = /\b(?:fructo[\s-]*oligo[\s-]*saccharides?|fructose\s+oligo[\s-]*saccharides?|oligofructose|inulin|fos)\b/g;
const RECONSTITUTED_JUICE = /\b(?:[a-z]+\s+)?juices?\s+from\s+concentrate\b|\breconstituted\s+(?:[a-z]+\s+)?juices?\b/g; // reconstituted: not a substitute under (iii)
const SUGAR_ALIASES = [
  [/\bmilk\s+sugars?\b|\blactose\b(?![\s-]*free)/g, 'added-sugar', C_I],
  [/\b(?:invert|brown|raw|cane|icing|powdered|castor|coconut|palm|beet|date|grape|fruit|liquid|golden|organic|demerara|muscovado)\s+sugars?\b/g, 'added-sugar', C_I],
  [/\bdates?\s+(?:paste|powder|extract|concentrate)\b|\bkhajoor\s+(?:paste|powder)\b|\b(?:figs?|anjeer|raisins?|sultanas?|prunes?|apricots?|cranberr(?:y|ies)|dried\s+(?:fruits?|dates?|figs?|apricots?|cranberr(?:y|ies)|mango))\s+(?:paste|powder|puree|concentrates?)\b|\b(?:fig|raisin|prune|apricot|dried\s+fruit|fruit)\s+(?:paste|puree\s+concentrate)\b/g, 'added-sugar', C_III],
  [/\b(?:[a-z-]+\s+){0,2}syrups?\b|\bdates?\s+syrup\b/g, 'added-sugar', C_I],
  [/\b(?:[a-z-]+\s+)?juices?\s+(?:concentrates?)\b|\b(?:fruit\s+)?juice\s+concentrates?\b|\bconcentrated\s+(?:[a-z]+\s+)?juices?\b/g, 'added-sugar', C_III],
  [/\b(?:jaggery|jaggary|jaggeri|gur|gud|gul|panela|khandsari|khandsari\s+sugar|mishri|misri|molasses|treacle|sharkara|khajoor\s+gur)\b/g, 'added-sugar', C_I],
  [/\bhoney\b/g, 'added-sugar', C_I],
  [/\b(?:liquid\s+glucose|glucose|dextrose|fructose|sucrose|maltose)\b/g, 'added-sugar', C_I],
  [/\bmalt(?:ed)?\s+(?:barley\s+)?extract\b|\bmalt\s+powder\b/g, 'added-sugar', C_I],
  [/\b(?:jams?|jellies|jelly|marmalade|tutti\s*frutti|(?:sweetened\s+)?condensed\s+milk|compound\s+(?:chocolate|coating)|candied\s+[a-z]+)\b|\bsweetened\s+(?!with\b|by\b)[a-z]+(?:\s+(?:milk|pieces|chips|flakes|fruit|fruits))?/g, 'added-sugar', C_II],
  [/\bmaltodextrins?\b|\b(?:hydrolys(?:ed|ate)\s+(?:starch|cereal)|starch\s+hydrolysates?)\b/g, 'sugar-like', C_IV],
  [/\bsugars?\b/g, 'added-sugar', C_I],
  // whole dried fruit pieces are naturally present sugars (Reg 6(1)(b)), not a substitute under 6(1)(a)(iii): consumed, never a flag
  [/\b(?:dates?|dried\s+dates?|raisins?|figs?|anjeer|dried\s+(?:fruit|apricots?|cranberr(?:y|ies)|mango)|apricots?|cranberr(?:y|ies)|sultanas?|prunes?)\b/g, 'natural', 'Reg 6(1)(b)']
];
const NATURAL_SUGAR_SOURCES = /\b(?:milk|whey|curd|dahi|yog(?:h)?urt|lassi|fruits?|dates?|raisins?|figs?|apples?|mango(?:es)?|bananas?|oranges?|grapes?|pineapples?|berr(?:y|ies)|apricots?|prunes?|cranberr(?:y|ies)|sultanas?|anjeer)\b/;
const DISCLAIMER = /contains?\s+naturally\s+occurring\s+sugars?/;
/** Parse INS / E numbers and bare numbers inside "preservative(s) (...)" brackets. `declared` is true when the label lists the number under "Preservative". */
export function parseInsNumbers(clean) {
  const out = [];
  const seen = new Map();
  const add = (num, text, declared) => {
    const n = String(num).toLowerCase();
    if (!seen.has(n)) { const rec = { number: n, base: parseInt(n, 10), text, declared: !!declared }; seen.set(n, rec); out.push(rec); }
    else if (declared) seen.get(n).declared = true;
  };
  const list = String.raw`\d{3,4}[a-z]?(?:\s*\((?:i{1,3}|iv|v)\))?(?!\d)(?:\s*(?:,|&|and|\/|;)\s*(?:ins|e)?\s*-?\s*\d{3,4}[a-z]?(?:\s*\((?:i{1,3}|iv|v)\))?(?!\d))*`;
  const prefixed = new RegExp(String.raw`(?<![a-z0-9])(?:ins|e)\s*(?:no\.?)?\s*[-:(]?\s*(${list})`, 'g');
  for (const m of clean.matchAll(prefixed)) for (const n of m[1].match(/\d{3,4}[a-z]?/g) || []) add(n, m[0].trim(), false);
  const bracket = new RegExp(String.raw`preservatives?\s*(?:\(\s*s\s*\))?\s*(?:\(|:|-)\s*(?:ins|e)?\s*-?\s*(${list})`, 'g');
  for (const m of clean.matchAll(bracket)) for (const n of m[1].match(/\d{3,4}[a-z]?/g) || []) add(n, m[0].trim(), true);
  const bare = /preservatives?\s+(?:ins\s*|e\s*)?(\d{3})(?!\d)/g;
  for (const m of clean.matchAll(bare)) add(m[1], m[0].trim(), true);
  return out;
}
// INS codes whose primary function is preservative (documented in docs/RULES.md). Class membership under the FSS Food Additives
// Regulations, 2011 is the legal basis; this list is the offline approximation. Acidity regulators (260, 270, 296 ...), antioxidants
// (300, 330 ...) and other classes are deliberately absent.
export const PRESERVATIVE_INS = new Set([200, 201, 202, 203, 210, 211, 212, 213, 214, 215, 218, 219, 220, 221, 222, 223, 224, 225, 226, 227, 228, 234, 235, 239, 242, 249, 250, 251, 252, 280, 281, 282, 283]);
const NAMED_PRESERVATIVES = /\b(?:potassium\s+sorbate|sodium\s+sorbate|calcium\s+sorbate|sorbic\s+acid|sodium\s+benzoate|potassium\s+benzoate|calcium\s+benzoate|benzoic\s+acid|(?:sodium|potassium)\s+(?:meta)?bisulph?ite|(?:sodium|potassium)\s+(?:meta)?sulph?ite|sodium\s+metabisulph?ite|potassium\s+metabisulph?ite|sulph?ur\s+dioxide|calcium\s+propionate|sodium\s+propionate|propionic\s+acid|sodium\s+nitrite|potassium\s+nitrite|sodium\s+nitrate|potassium\s+nitrate|natamycin|nisin|sulph?ites?)\b/g;
// ---------- claim checks ----------
/** Sugar findings for a "no added sugar" claim (Reg 6(1)). Returns flags, info notes (sweeteners) and notes (6(1)(b) disclaimer). */
export function checkNoAddedSugar(rawIngredients) {
  const clean = cleanIngredients(rawIngredients);
  const findings = [];
  if (!clean) return findings;
  if (/^(?:sugar|salt)\.?$/.test(clean)) return findings; // single bare word: treated as an unreliable placeholder entry
  const info = sweetenerInfoNotes(rawIngredients, clean);
  let text = ' ' + clean + ' ';
  // sweeteners and polyols are not sugars (Reg 2(1)(o)): report as info and remove so "maltitol syrup" is not read as a syrup
  text = consume(text, SWEETENER_ANY, () => {});
  text = consume(text, /\bins\s*9(?:5\d|6[0-8])\b/g, () => {});
  text = consume(text, FIBRE_NOT_SUGAR, () => {}); // fructo-oligosaccharide is fibre, not fructose
  text = consume(text, RECONSTITUTED_JUICE, () => {});
  for (const [re, tier, clause] of SUGAR_ALIASES) {
    text = consume(text, re, (m, args) => {
      const term = m.trim().replace(/^(?:and|of|with|from|the|a|in)\s+/, '');
      let t = tier;
      if (t === 'natural') return;
      if (/\b(?:lemon|lime)\b/.test(term)) t = 'debatable';
      const idx = args[args.length - 2];
      if (term === 'sugar' || term === 'sugars') {
        const before = text.slice(Math.max(0, idx - 14), idx);
        if (/(?:milk|lactose|natural)\s*$/.test(before)) return;
      }
      findings.push({ term, tier: t, clause, excerpt: excerptAround(clean, term) });
    });
  }
  // a product whose whole ingredient list is honey (or dates) is a debatable case, not added sugar
  const only = clean.replace(/[\s.,;()%\d*-]+/g, ' ').trim();
  if (/^(?:pure |natural |raw |organic )*honey$/.test(only)) {
    for (const f of findings) if (f.tier === 'added-sugar') f.tier = 'debatable';
  }
  const out = dedupe(findings);
  // Reg 6(1)(b): naturally present sugars are allowed if the label says so. Only a note, never a mismatch.
  const definite = out.some((f) => f.tier !== 'debatable');
  const raw = typeof rawIngredients === 'string' ? rawIngredients.normalize('NFKC').toLowerCase() : '';
  if (!definite && NATURAL_SUGAR_SOURCES.test(clean) && !DISCLAIMER.test(raw)) {
    out.push({ term: 'Label disclaimer "contains naturally occurring sugars" not found in OFF text (may be on pack)', tier: 'note', clause: 'Reg 6(1)(b)', excerpt: '' });
  }
  return [...out, ...dedupe(info)];
}
/** Preservative findings for a "no preservatives" claim (Reg 6(3)), by functional class, not by INS range. */
export function checkNoPreservatives(rawIngredients) {
  const clean = cleanIngredients(rawIngredients);
  const findings = [];
  if (!clean) return findings;
  const clause = 'Reg 6(3)';
  for (const n of parseInsNumbers(clean)) {
    if (n.declared || PRESERVATIVE_INS.has(n.base)) {
      findings.push({ term: 'INS ' + n.number, tier: 'preservative', clause, excerpt: excerptAround(clean, n.text) });
    }
  }
  for (const m of clean.matchAll(NAMED_PRESERVATIVES)) {
    findings.push({ term: m[0], tier: 'preservative', clause, excerpt: excerptAround(clean, m[0]) });
  }
  // additives the label itself lists under "Preservative (name, ...)"
  for (const m of clean.matchAll(/\bpreservatives?\s*(?:\(\s*s\s*\))?\s*\(\s*([^()]{1,80}?)\s*\)/g)) {
    for (const part of m[1].split(/\s*(?:,|&|\band\b)\s*/)) {
      if (!part || /^(?:ins|e)?\s*-?\s*\d/.test(part) || /^class\s+i{1,2}\b/.test(part)) continue;
      findings.push({ term: part, tier: 'preservative', clause, excerpt: excerptAround(clean, part) });
    }
  }
  return dedupe(findings);
}
// ---------- shared nutrition-basis helper (per 100 g / per 100 ml / per 100 kcal / per serving) ----------
/** 'liquid', 'solid' or 'unknown', from the quantity unit first, then OFF category tags. */
export function physicalState(quantity, categoryTags) {
  if (typeof quantity === 'string') {
    const q = quantity.toLowerCase();
    if (/\d\s*(?:ml|cl|dl|l|ltr|lit|litre|liter|litres|liters)\b/.test(q)) return 'liquid';
    if (/\d\s*(?:g|gm|gms|gram|grams|kg|oz)\b/.test(q)) return 'solid';
  }
  if (Array.isArray(categoryTags) && categoryTags.some((t) => /beverage|drinks?\b|juices?\b|^en:milks$|lassi|buttermilk|smoothie/.test(String(t)))) return 'liquid';
  return 'unknown';
}
export function isLiquid(quantity) { return physicalState(quantity) === 'liquid'; }
/**
 * Values of one nutrient on every basis that can be computed from the OFF record.
 * product = { nutriments, quantity, categories_tags, serving_quantity }; nutrient is the OFF key stem, e.g. 'proteins'.
 * Returns [{ basis: 'per100g'|'per100ml'|'per100kcal'|'perServing', value }]. Solid/liquid unknown: both per100g and per100ml.
 */
export function nutritionBases(product, nutrient) {
  const n = product && product.nutriments;
  if (!n || typeof n !== 'object') return [];
  const num = (k) => (n[k] == null || n[k] === '' ? NaN : Number(n[k]));
  const v100 = num(`${nutrient}_100g`);
  const out = [];
  if (Number.isFinite(v100)) {
    const state = physicalState(product.quantity, product.categories_tags);
    if (state !== 'liquid') out.push({ basis: 'per100g', value: v100 });
    if (state !== 'solid') out.push({ basis: 'per100ml', value: v100 });
    const kcal = num('energy-kcal_100g');
    if (Number.isFinite(kcal) && kcal > 0) out.push({ basis: 'per100kcal', value: (v100 / kcal) * 100 });
  }
  let serving = num(`${nutrient}_serving`);
  const sq = Number(product.serving_quantity);
  if (!Number.isFinite(serving) && Number.isFinite(v100) && Number.isFinite(sq) && sq > 0) serving = (v100 * sq) / 100;
  if (Number.isFinite(serving)) out.push({ basis: 'perServing', value: serving });
  return out;
}
const BASIS_LABEL = { per100g: 'per 100 g', per100ml: 'per 100 ml', per100kcal: 'per 100 kcal', perServing: 'per serving' };
/** Grams of protein needed on a basis for a high/rich claim at a given RDA. */
export function proteinNeeded(basis, rda = PROTEIN_RDA_G, pct = HIGH_PROTEIN_PCT) { return (rda * pct[basis]) / 100; }
export function proteinThresholdPer100(quantity) {
  const liquid = isLiquid(quantity);
  const pct = liquid ? HIGH_PROTEIN_LIQUID_PCT : HIGH_PROTEIN_SOLID_PCT;
  return { liquid, pct, grams: (PROTEIN_RDA_G * pct) / 100 };
}
/**
 * High-protein check (Schedule I item 11). A claim is compliant if ANY computable basis meets the threshold.
 * Mismatch ('below-threshold') only when every computable basis fails at RDA 46 g. 'note' (Borderline) when it passes at 46 g but
 * would fail every basis at 54 g. 'cannot-check' when there is no protein value.
 * Accepts (nutriments, quantity, extra) where extra may hold serving_quantity and categories_tags.
 */
export function checkHighProtein(nutriments, quantity, extra = {}) { return checkProteinPct(nutriments, quantity, extra, HIGH_PROTEIN_PCT); }
/** Protein "source" check (Schedule I item 11): 10% RDA per 100 g, 5% per 100 ml, 5% per 100 kcal or 10% per serving. Same any-basis and Borderline logic as "high". */
export function checkProteinSource(nutriments, quantity, extra = {}) { return checkProteinPct(nutriments, quantity, extra, SOURCE_PROTEIN_PCT); }
function checkProteinPct(nutriments, quantity, extra, pct) {
  const clause = 'Schedule I item 11';
  const bases = nutritionBases({ ...extra, nutriments, quantity }, 'proteins');
  if (!bases.length) return [{ term: 'Cannot check: no nutrition data', tier: 'cannot-check', clause, excerpt: '' }];
  const desc = (b, rda) => `${round1(b.value)} g ${BASIS_LABEL[b.basis]} (needs ${round1(proteinNeeded(b.basis, rda, pct))} g)`;
  const pass46 = bases.filter((b) => b.value >= proteinNeeded(b.basis, PROTEIN_RDA_G, pct) - EPS);
  if (!pass46.length) {
    return [{ term: `protein ${bases.map((b) => desc(b, PROTEIN_RDA_G)).join('; ')}, RDA ${PROTEIN_RDA_G} g`, tier: 'below-threshold', clause, excerpt: '' }];
  }
  const pass54 = bases.filter((b) => b.value >= proteinNeeded(b.basis, PROTEIN_RDA_STRICT_G, pct) - EPS);
  if (!pass54.length) {
    const b = pass46[0];
    return [{ term: `Borderline: protein ${round1(b.value)} g ${BASIS_LABEL[b.basis]} passes at RDA ${PROTEIN_RDA_G} g (adult woman) but would fail at ${PROTEIN_RDA_STRICT_G} g (adult man, needs ${round1(proteinNeeded(b.basis, PROTEIN_RDA_STRICT_G, pct))} g)`, tier: 'note', clause, excerpt: '' }];
  }
  return [];
}
// ---------- Schedule I nutrient content claims (items 1, 2, 4, 6, 10, 13, 14) ----------
// limits are per basis: per100g = solids, per100ml = liquids, per100kcal. cmp: 'max' = at most, 'min' = at least, 'lt' = strictly less than.
// `limits` may be a function of the product (trans fat: edible oils and fats have their own limit).
const SCHEDULE_I = `${REG}, Schedule I item `;
export const NUTRIENT_CLAIMS = {
  'low-energy': { item: 1, title: 'Low energy (low calorie)', noun: 'energy', unit: 'kcal', nutrient: 'energy-kcal', cmp: 'max', limits: { per100g: 40, per100ml: 20 },
    cond: 'not more than 40 kcal per 100 g (solids) or 20 kcal per 100 ml (liquids)' },
  'energy-free': { item: 1, title: 'Energy free (calorie free)', noun: 'energy', unit: 'kcal', nutrient: 'energy-kcal', cmp: 'max', limits: { per100ml: 4 },
    cond: 'not more than 4 kcal per 100 ml, liquids only (the regulation gives no solid limit)' },
  'low-fat': { item: 2, title: 'Low fat', noun: 'fat', unit: 'g', nutrient: 'fat', cmp: 'max', limits: { per100g: 3, per100ml: 1.5 },
    cond: 'not more than 3 g fat per 100 g (solids) or 1.5 g per 100 ml (liquids)' },
  'fat-free': { item: 2, title: 'Fat free', noun: 'fat', unit: 'g', nutrient: 'fat', cmp: 'max', limits: { per100g: 0.5, per100ml: 0.5 },
    cond: 'not more than 0.5 g fat per 100 g (solids) or 100 ml (liquids)' },
  'low-saturated-fat': { item: 4, title: 'Low saturated fat', noun: 'saturated fat', unit: 'g', nutrient: 'saturated-fat', cmp: 'max', limits: { per100g: 1.5, per100ml: 0.75 }, energyShare: 10,
    cond: 'not more than 1.5 g saturated fat per 100 g (solids) or 0.75 g per 100 ml (liquids), and in either case not more than 10% of energy from saturated fat (9 kcal per g)' },
  'saturated-fat-free': { item: 4, title: 'Saturated fat free', noun: 'saturated fat', unit: 'g', nutrient: 'saturated-fat', cmp: 'max', limits: { per100g: 0.1, per100ml: 0.1 },
    cond: 'not more than 0.1 g saturated fat per 100 g (solids) or 100 ml (liquids)' },
  'trans-fat-free': { item: 6, title: 'Trans fat free', noun: 'trans fat', unit: 'g', nutrient: 'trans-fat', cmp: 'lt',
    limits: (p) => (isEdibleOilOrFat(p) ? { per100g: 1, per100ml: 1, inclusive: true } : { per100g: 0.2, per100ml: 0.2 }),
    cond: 'less than 0.2 g trans fat per 100 g (solids) or 100 ml (liquids); for edible oils and fats the limit is 1 g per 100 g or 100 ml' },
  'low-sugar': { item: 10, title: 'Low sugar(s)', noun: 'sugars', unit: 'g', nutrient: 'sugars', cmp: 'max', limits: { per100g: 5, per100ml: 2.5 }, sweeteners: true,
    cond: 'not more than 5 g sugars per 100 g (solids) or 2.5 g per 100 ml (liquids)' },
  'sugar-free': { item: 10, title: 'Sugar(s) free', noun: 'sugars', unit: 'g', nutrient: 'sugars', cmp: 'max', limits: { per100g: 0.5, per100ml: 0.5 }, sweeteners: true,
    cond: 'not more than 0.5 g sugars per 100 g (solids) or 100 ml (liquids)' },
  'low-sodium': { item: 13, title: 'Low sodium', noun: 'sodium', unit: 'g', nutrient: 'sodium', cmp: 'max', limits: { per100g: 0.12, per100ml: 0.12 },
    cond: 'not more than 0.12 g sodium per 100 g (solids) or 100 ml (liquids)' },
  'very-low-sodium': { item: 13, title: 'Very low sodium', noun: 'sodium', unit: 'g', nutrient: 'sodium', cmp: 'max', limits: { per100g: 0.04, per100ml: 0.04 },
    cond: 'not more than 0.04 g sodium per 100 g (solids) or 100 ml (liquids)' },
  'sodium-free': { item: 13, title: 'Sodium free', noun: 'sodium', unit: 'g', nutrient: 'sodium', cmp: 'max', limits: { per100g: 0.005, per100ml: 0.005 },
    cond: 'not more than 0.005 g sodium per 100 g (solids) or 100 ml (liquids)' },
  'fibre-source': { item: 14, title: 'Source of dietary fibre', noun: 'fibre', unit: 'g', nutrient: 'fiber', cmp: 'min', limits: { per100g: 3, per100ml: 1.5, per100kcal: 1.5 },
    cond: 'at least 3 g fibre per 100 g (solids), or 1.5 g per 100 ml (liquids), or 1.5 g per 100 kcal' },
  'high-fibre': { item: 14, title: 'High / rich in dietary fibre', noun: 'fibre', unit: 'g', nutrient: 'fiber', cmp: 'min', limits: { per100g: 6, per100ml: 3, per100kcal: 3 },
    cond: 'at least 6 g fibre per 100 g (solids), or 3 g per 100 ml (liquids), or 3 g per 100 kcal' }
};
const EDIBLE_OIL = /\b(?:oils?|ghee|vanaspati|margarine|shortening|fats?\s+spread)\b|en:(?:vegetable-fats|vegetable-oils|oils|fats|ghee|margarines|fats-and-oils)/;
function isEdibleOilOrFat(p) {
  const hay = [p && p.product_name, ...((p && p.categories_tags) || [])].map((x) => String(x || '').toLowerCase()).join(' ');
  return EDIBLE_OIL.test(hay);
}
// Claims that need lab data and cannot be checked from the label text or nutrition panel. Never a mismatch.
export const CANNOT_CHECK_CLAIMS = {
  'gluten-free': { item: 19, title: 'Gluten free', why: 'gluten must not exceed 20 mg/kg, a lab test' },
  'lactose-free': { item: 18, title: 'Lactose free', why: 'lactose must not exceed 0.1 per cent., a lab test' },
  'probiotic': { item: 15, title: 'Probiotic source', why: 'needs a count of colony forming units (CFU) per recommended daily serving, a lab test' },
  'low-gi': { item: 16, title: 'Low glycaemic index (GI)', why: 'GI below 55 is measured in human trials' },
  'omega-3': { item: 9, title: 'Omega-3 fatty acids', why: 'needs ALA, EPA and DHA content, a lab test' },
  'dha': { item: 17, title: 'DHA source', why: 'needs at least 40 mg DHA per 100 g or per 100 kcal, a lab test' },
  'cholesterol': { item: 3, title: 'Low or free of cholesterol', why: 'cholesterol (20 mg per 100 g low, 5 mg free) is a lab value that OFF rarely holds' }
};
for (const [id, s] of Object.entries(NUTRIENT_CLAIMS)) {
  RULES[id] = {
    id: 'R-' + id.toUpperCase(), title: s.title,
    text: `A "${s.title.toLowerCase()}" claim needs ${s.cond}.${s.sweeteners ? ' Sweeteners and polyols are not sugars (Reg 2(1)(o)); they are shown as an Info note, never a mismatch.' : ''} A mismatch is shown only when the value exists and every computable basis fails; no value means "Cannot check".`,
    citation: `${SCHEDULE_I}${s.item} (${s.noun}); synonyms in Schedule II.`, verified: true
  };
}
for (const [id, s] of Object.entries(CANNOT_CHECK_CLAIMS)) {
  RULES[id] = { id: 'R-' + id.toUpperCase(), title: s.title, text: `Cannot check from label text: ${s.why}.`, citation: `${SCHEDULE_I}${s.item}; synonyms in Schedule II.`, verified: true };
}
RULES['protein-source'] = {
  id: 'R-PROTEIN-SOURCE', title: 'Source of protein',
  text: 'A "source of protein" claim needs, on any one basis: 10% of the RDA per 100 g (solids), or 5% per 100 ml (liquids), or 5% per 100 kcal, or 10% per serving. The tool uses an RDA of 46 g/day (ICMR-NIN 2020, adult woman), shows a Borderline note when it passes at 46 g but fails at 54 g, and flags only when every computable basis fails.',
  citation: `${SCHEDULE_I}11 (Protein); synonyms in Schedule II ('source' = provides, contains); RDA per Reg 2(1)(o)/(n), see docs/RULES.md.`, verified: true
};
RULES['no-added-salt'] = {
  id: 'R-SALT', title: 'No added salt (non-addition of sodium salts)',
  text: 'A claim of non-addition of sodium salts needs: (a) no added sodium salts, including but not limited to sodium chloride and sodium tripolyphosphate; (b) no ingredients that contain added sodium salts, including but not limited to sauces, pickles, pepperoni, soya sauce, salted fish and fish sauce; (c) no ingredients that contain sodium salts used to substitute for added salt, including but not limited to seaweed.',
  citation: `${REG}, Reg 6(2)(a), (b) and (c).`, verified: true
};
/** Numeric nutriments for one claim: energy falls back to kJ / 4.2 (Note 2), sodium falls back to salt / 2.5. Returns { nutriments, notes }. */
function claimNutriments(spec, nutriments) {
  const n = { ...(nutriments || {}) };
  const has = (k) => n[k] != null && n[k] !== '' && Number.isFinite(Number(n[k]));
  const notes = [];
  if (spec.nutrient === 'energy-kcal' && !has('energy-kcal_100g') && has('energy-kj_100g')) { n['energy-kcal_100g'] = Number(n['energy-kj_100g']) / 4.2; notes.push('kcal from kJ / 4.2'); }
  if (spec.nutrient === 'sodium' && !has('sodium_100g') && has('salt_100g')) { n.sodium_100g = Number(n.salt_100g) / 2.5; notes.push('sodium from salt / 2.5'); }
  return { nutriments: n, notes };
}
const fmt = (x) => String(Math.round(x * 1000) / 1000);
const CMP_WORD = { max: 'at most', min: 'at least', lt: 'less than' };
const passes = (spec, limits, v, lim) => (spec.cmp === 'min' ? v >= lim - EPS : spec.cmp === 'lt' && !limits.inclusive ? v < lim - EPS : v <= lim + EPS);
/**
 * Schedule I nutrient content claim check for one product. spec is an entry of NUTRIENT_CLAIMS.
 * No value: 'cannot-check'. Compliant if ANY computable basis passes. Mismatch ('above-threshold' for max/lt limits,
 * 'below-threshold' for min limits) only when every computable basis fails. Solid/liquid unknown: per 100 g and per 100 ml are both tried.
 */
export function checkNutrientClaim(spec, product) {
  const clause = `Schedule I item ${spec.item}`;
  const p = product || {};
  const cannot = (term) => [{ term, tier: 'cannot-check', clause, excerpt: '' }];
  const { nutriments, notes } = claimNutriments(spec, p.nutriments);
  const all = nutritionBases({ quantity: p.quantity, categories_tags: p.categories_tags, serving_quantity: p.serving_quantity, nutriments }, spec.nutrient);
  if (!all.length) return cannot(`Cannot check: no ${spec.noun} value on OFF`);
  const limits = typeof spec.limits === 'function' ? spec.limits(p) : spec.limits;
  let bases = all.filter((b) => limits[b.basis] != null);
  if (!bases.length) return cannot(`Cannot check: "${spec.title.toLowerCase()}" is defined for liquids only (per 100 ml) and this product looks like a solid`);
  if (limits.per100g != null && limits.per100g === limits.per100ml && bases.length > 1) bases = bases.filter((b) => b.basis !== 'per100ml'); // same limit either way
  const merged = (b) => (limits.per100g != null && limits.per100g === limits.per100ml && b.basis === 'per100g' ? 'per 100 g or 100 ml' : BASIS_LABEL[b.basis]);
  const desc = (b) => `${fmt(b.value)} ${spec.unit} ${merged(b)} (needs ${CMP_WORD[spec.cmp]} ${limits[b.basis]} ${spec.unit})`;
  const via = notes.length ? ` [${notes.join('; ')}]` : '';
  const ok = bases.filter((b) => passes(spec, limits, b.value, limits[b.basis]));
  const tier = spec.cmp === 'min' ? 'below-threshold' : 'above-threshold';
  if (!ok.length) return [{ term: `${spec.noun} ${bases.map(desc).join('; ')}${via}`, tier, clause, excerpt: '' }];
  if (spec.energyShare) {
    // item 4 low saturated fat: also not more than 10% of energy from saturated fat (9 kcal per g)
    const sf = Math.min(...ok.map((b) => b.value));
    if (sf <= EPS) return [];
    const kcal = Number(claimNutriments({ nutrient: 'energy-kcal' }, p.nutriments).nutriments['energy-kcal_100g']);
    if (!Number.isFinite(kcal) || kcal <= 0) return cannot('Cannot check: no energy value on OFF for the "not more than 10% of energy from saturated fat" condition');
    const share = (sf * 9 / kcal) * 100;
    if (share > spec.energyShare + EPS) return [{ term: `saturated fat gives ${fmt(share)}% of energy (${fmt(sf)} g x 9 kcal / ${fmt(kcal)} kcal; needs at most ${spec.energyShare}%)`, tier, clause, excerpt: '' }];
  }
  return [];
}
/** Info notes for sweeteners (shared helper), cited to the sugars item as well as Reg 2(1)(o). */
function sugarSweetenerNotes(p) {
  return sweetenerInfoNotes(p.ingredients_text).map((f) => ({ ...f, clause: 'Schedule I item 10; Reg 2(1)(o)' }));
}
/** Cannot-check finding for a claim that needs lab data (never a mismatch). */
export function checkNeedsLab(claim) {
  const s = CANNOT_CHECK_CLAIMS[claim];
  return [{ term: `Cannot check from label text: ${s.why}`, tier: 'cannot-check', clause: `Schedule I item ${s.item}`, excerpt: '' }];
}
// ---------- no added salt (Reg 6(2)) ----------
const C6_A = 'Reg 6(2)(a)', C6_B = 'Reg 6(2)(b)', C6_C = 'Reg 6(2)(c)';
const SALT_PATTERNS = [
  [/\bapple\s*sauce\b/g, null, null], // not a salty ingredient
  [/\b(?:seaweeds?|sea\s+weeds?|kelp|nori|wakame|kombu|dulse|laver|sea\s+vegetables?)\b/g, 'salt-substitute', C6_C],
  [/\b(?:salted|brined?|pickles?|pickled|pickling|pepperoni)\b(?:\s+(?:fish|meat|beef|pork|cod|anchov(?:y|ies)))?/g, 'salty-ingredient', C6_B],
  [/\b(?!apple\b)(?:[a-z-]+\s+)?sauces?\b/g, 'salty-ingredient', C6_B],
  [/\bsodium\s+chloride\b|\bsodium\s+(?:tri)?polyphosphates?\b|\b(?:(?:iodi[sz]ed|sea|rock|black|pink|himalayan|table|common|edible|refined|kala|sendha|vacuum\s+evaporated)\s+)*(?:salt|namak)\b/g, 'added-salt', C6_A],
  [/\b(?:mono|di|tri)?sodium\s+[a-z]+|\b(?:msg|baking\s+soda)\b/g, 'added-salt', C6_A]
];
/** Findings for a "no added salt" claim (Reg 6(2)): added salt or sodium salts, salty ingredients, salt substitutes. */
export function checkNoAddedSalt(rawIngredients) {
  const clean = cleanIngredients(rawIngredients);
  const clause = 'Reg 6(2)';
  if (!clean) return [{ term: 'Cannot check: no ingredient text on OFF', tier: 'cannot-check', clause, excerpt: '' }];
  if (/^(?:sugar|salt)\.?$/.test(clean)) return [{ term: 'Cannot check: the OFF ingredient list is a single word, an unreliable entry', tier: 'cannot-check', clause, excerpt: '' }];
  const findings = [];
  let text = ' ' + clean + ' ';
  for (const [re, tier, cl] of SALT_PATTERNS) {
    text = consume(text, re, (m) => {
      if (!tier) return;
      const term = m.trim().replace(/^(?:and|of|with|from|the|a|in)\s+/, '');
      findings.push({ term, tier, clause: cl, excerpt: excerptAround(clean, term) });
    });
  }
  return dedupe(findings);
}
// ---------- claim phrase detection (Schedule II synonyms) ----------
// Free: zero, no, without, negligible. Low: little, few (calories), contains a small amount of, low source of, lite, light.
// High: rich. Source: source, provides, contains.
const FREE_PRE = String.raw`(?:zero|no|without|negligible|nil|0\s*g?\s*%?|free\s+(?:from|of))`;
const LOW_PRE = String.raw`(?:low|little|few|lite|light|contains?\s+a\s+small\s+amount\s+of|low\s+source\s+of|small\s+amount\s+of)(?:\s+in)?`;
const HIGH_PRE = String.raw`(?:high|rich)(?:\s+in)?`;
const SOURCE_PRE = String.raw`(?:(?:good\s+|excellent\s+)?source\s+of|provides?|contains?)`;
const NOT_SAT = String.raw`(?<!saturated\s)(?<!unsaturated\s)(?<!trans\s)(?<!trans-)(?<!sat\s)`;
const N_ENERGY = String.raw`(?:energy|calories?|cals?|kcal)`;
const N_FAT = String.raw`${NOT_SAT}fats?`;
const N_SAT = String.raw`sat(?:urated)?\s+fats?`;
const N_TRANS = String.raw`trans[\s-]*fats?`;
const N_SUGAR = String.raw`sugars?(?!\s+added)`;
const N_SODIUM = String.raw`(?:sodium|salt(?!\s+added))`;
const N_FIBRE = String.raw`(?:dietary\s+)?fib(?:re|er)s?`;
const N_PROTEIN = String.raw`proteins?`;
const free = (n) => `\\b${FREE_PRE}\\s+${n}\\b|\\b${n}[\\s-]*free\\b`;
const low = (n) => `\\b${LOW_PRE}\\s+${n}\\b`;
const DETECT = [
  ['low-energy', low(N_ENERGY)], ['energy-free', free(N_ENERGY)],
  ['low-fat', low(N_FAT)], ['fat-free', free(N_FAT)],
  ['low-saturated-fat', low(N_SAT)], ['saturated-fat-free', free(N_SAT)],
  ['trans-fat-free', free(N_TRANS)],
  ['low-sugar', low(N_SUGAR)], ['sugar-free', free(N_SUGAR)],
  ['low-sodium', String.raw`(?<!very\s)${low(N_SODIUM)}`], ['very-low-sodium', String.raw`\bvery\s+low(?:\s+in)?\s+${N_SODIUM}\b`], ['sodium-free', free(N_SODIUM)],
  ['protein-source', String.raw`\b${SOURCE_PRE}\s+${N_PROTEIN}\b`],
  ['fibre-source', String.raw`\b${SOURCE_PRE}\s+${N_FIBRE}\b`], ['high-fibre', String.raw`\b${HIGH_PRE}\s+${N_FIBRE}\b|\b${N_FIBRE}[\s-]+rich\b`],
  ['no-added-salt', String.raw`\b(?:no|zero|without|0\s*%)\s+added\s+salt\b|\bno\s+salt\s+added\b|\bno\s+added\s+sodium(?:\s+salts?)?\b|\bnon[\s-]*addition\s+of\s+(?:sodium\s+)?salts?\b`],
  ['gluten-free', free('gluten')], ['lactose-free', free('lactose')], ['probiotic', String.raw`\bprobiotics?\b`],
  ['low-gi', String.raw`\blow[\s-]+(?:gi|glyc[a]?emic(?:\s+index)?)\b`], ['omega-3', String.raw`\bomega[\s-]*3\b`], ['dha', String.raw`\bdha\b|\bdocosahexaenoic\b`],
  ['cholesterol', String.raw`(?:\b${FREE_PRE}\s+cholesterol\b|\bcholesterol[\s-]*free\b|\blow\s+cholesterol\b)`],
  // claim families: vegan, natural, pure, fresh, provenance words, organic. "non vegan" and "non organic" are not claims.
  ['vegan', String.raw`(?<!\bnon\s)(?<!\bnot\s)\bvegan\b(?!\s+(?:society|leather))`],
  ['natural', String.raw`\bnatur(?:al|ally)\b|\bnature's\s+way\b`], ['pure', String.raw`\bpure\b(?!\s+veg\b)`], ['fresh', String.raw`\bfresh(?:ly)?\b`],
  ['provenance-words', String.raw`\b(?:traditional|original|authentic|genuine|real)\b`],
  ['organic', String.raw`(?<!\bnon\s)(?<!\bnot\s)\borganic\b|\bjaivik\s+bharat\b`]
].map(([id, src]) => [id, new RegExp(src, 'i')]);
/** Claim ids found in claim text (product name, label tags) using the Schedule II synonyms. Pure text match; no nutrient values. */
export function detectClaims(text) {
  const t = String(text || '').normalize('NFKC').toLowerCase().replace(/\ben:/g, ' ').replace(/[_]+/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ');
  return DETECT.filter(([, re]) => re.test(t)).map(([id]) => id);
}
/** The claims to check for a snapshot product: the OFF label tags already on it plus claims found in its name and label text. */
export function claimsFor(product) {
  const labels = Array.isArray(product && product.labels) ? product.labels.join(' ') : String((product && product.labels) || '');
  const found = detectClaims([product && product.product_name, product && product.generic_name, labels].filter(Boolean).join(' . '));
  return [...new Set([...((product && product.claims) || []), ...found])];
}
// ---------- claim families: vegan, natural / pure / fresh (Schedule V), organic ----------
// Owner decisions: the regulation of the geography (India, FSSAI) is the only standard, and where a rule is ambiguous the
// softer tier is used. Findings for these families are an "apparent inconsistency", never an accusation. See docs/RULES.md.
const VEGAN_REG = 'FSS (Vegan Foods) Regulations, 2022, compendium Version I (26.10.2026 as printed)';
const ORGANIC_REG = 'FSS (Organic Foods) Regulations, 2017, compendium Version II (01.06.2022)';
RULES.vegan = {
  id: 'R-VEGAN', title: 'Vegan',
  text: 'Vegan food is food or a food ingredient, including additives, flavourings, enzymes, carriers and processing aids, that is not of animal origin, and in which nothing of animal origin was used at any stage of production and processing. ClaimCheck reads the ingredient list only: an animal-derived ingredient is shown as an apparent inconsistency; a "may contain" advisory (cross-contact, Reg 3(4)) and additives whose origin is unknown (INS 471/472, L-cysteine, flavours, vitamin D3) are notes. The vegan logo and the animal-testing rule cannot be checked from page text.',
  citation: `${VEGAN_REG}, Reg 2(1)(a) (definition), Reg 3(2) (no animal testing), Reg 3(4) (unintended presence of non-vegan substances), Reg 4(2) (logo on every package, after approval).`,
  verified: true
};
RULES.natural = {
  id: 'R-NATURAL', title: 'Natural',
  text: '"Natural" may describe a single food from a recognised source (plant, animal, microorganism or mineral) to which nothing has been added and which has had only processing that makes it fit to eat (smoking without chemicals, roasting, blanching, dehydration, physical refining, freezing, concentration, pasteurisation, sterilisation, fermentation, packaging without chemicals or preservatives), or permitted additives obtained from natural sources by physical processing. Composite foods shall not be described as "natural", but may be described as "made from natural ingredients" if every ingredient and additive meets that test. "Real" or "genuine" used in place of "natural" follows the same principle. "Natural goodness", "naturally better" and "nature\'s way" shall not be used. A brand or fancy name that uses these words where it is likely to mislead needs a front-of-pack disclaimer.',
  citation: `${REG}, Schedule V item 1(a), (b), (c) and its two provisos; Reg 9(2) (these words follow Schedule V); Reg 4(7) (brand or fancy names).`,
  verified: true
};
RULES.pure = {
  id: 'R-PURE', title: 'Pure',
  text: '"Pure" may describe only a single-ingredient food to which nothing has been added and which is free from avoidable contamination. Compound foods shall not generally be described as "pure", but may be described as "made with pure ingredients" if every ingredient meets that test.',
  citation: `${REG}, Schedule V item 3(a) and (b); Reg 9(2).`, verified: true
};
RULES.fresh = {
  id: 'R-FRESH', title: 'Fresh',
  text: '"Fresh" may be used only on products not processed in any manner except washing, peeling, chilling, trimming, cutting, or irradiation not above 1 kGy, or other processing needed for safety without altering the basic characteristics. "Frozen from fresh" and similar wording is allowed. A claim on a processed or packaged food is shown as a note only, because the page text cannot show how the food was processed.',
  citation: `${REG}, Schedule V item 2(a) and (b); Reg 9(2).`, verified: true
};
RULES['provenance-words'] = {
  id: 'R-PROVENANCE', title: 'Authentic, genuine, real, traditional, original',
  text: '"Authentic", "genuine" and "real" may be used only if the label also explains in what way the quality is tangibly justified. "Traditional" needs a recipe or method that has existed, substantially unchanged, for thirty years. "Original" needs a traceable formulation that has stayed essentially unchanged, and the product must remain available as the standard product when variants are introduced. None of this can be checked from page text.',
  citation: `${REG}, Schedule V items 4, 5 and 6; Reg 9(2).`, verified: true
};
RULES.organic = {
  id: 'R-ORGANIC', title: 'Organic',
  text: 'Organic food must comply with NPOP, PGS-India or another notified system. Labelling must convey full and accurate information on the organic status, and the pack may carry a certification mark in addition to the FSSAI organic logo. Small original producers selling directly to the consumer are exempt. Organic status rests on certification, so ClaimCheck never reports an inconsistency for this claim.',
  citation: `${ORGANIC_REG}, Reg 4(1) (NPOP, PGS-India or notified system), Reg 4(2) (small producers exempt), Reg 5(1) (labelling).`,
  verified: true
};
const NOT_CHECKABLE = 'Cannot check from page text';
// -- ingredient counting: top-level items, brackets kept together. 0 means "no usable ingredient text".
/** Number of top-level ingredients in a cleaned (lower-case) list. A bracketed list of 2 or more parts makes the food composite. */
export function countIngredients(clean) {
  if (typeof clean !== 'string') return 0;
  const t = clean.replace(/^\s*ingredients?(?:\s+list)?\s*[:\-]\s*/, '').replace(/[\s.]+$/, '');
  const items = [];
  let depth = 0, cur = '', inner = false;
  for (const ch of t) {
    if (ch === '(' || ch === '[') { depth++; cur += ch; continue; }
    if (ch === ')' || ch === ']') { depth = Math.max(0, depth - 1); cur += ch; continue; }
    if (depth > 0 && (ch === ',' || ch === ';')) { inner = true; cur += ch; continue; }
    if (depth === 0 && (ch === ',' || ch === ';')) { items.push(cur); cur = ''; continue; }
    cur += ch;
  }
  items.push(cur);
  const n = items.map((x) => x.replace(/[\s%\d.]+/g, ' ').trim()).filter((x) => /[a-z]/.test(x)).length;
  return inner ? Math.max(n, 2) : n;
}
/** True when every use of the claim word in the texts lies inside the brand name (Reg 4(7) brand-name case). */
export function brandOnlyUse(wordRe, brand, texts) {
  const b = typeof brand === 'string' ? brand.normalize('NFKC').toLowerCase().trim() : '';
  if (b.length < 3) return false;
  const re = new RegExp(wordRe.source, 'i');
  let seen = false;
  for (const raw of texts || []) {
    const t = typeof raw === 'string' ? raw.normalize('NFKC').toLowerCase() : '';
    if (!re.test(t)) continue;
    if (re.test(t.split(b).join(' '))) return false;
    seen = true;
  }
  return seen;
}
const BRAND_NOTE = 'Brand-name use: a front-of-pack disclaimer is required where the name is likely to mislead; cannot check from page text';
const brandFinding = () => ({ term: BRAND_NOTE, tier: 'note', clause: 'Reg 4(7)', excerpt: '', kind: 'brand' });
const noIngredients = (clause) => ({ term: 'Cannot check: no ingredient text', tier: 'cannot-check', clause, excerpt: '', kind: 'no-ingredients' });
const nameTexts = (p) => [p.product_name, p.generic_name].filter((x) => typeof x === 'string' && x);
const labelText = (p) => (Array.isArray(p.labels) ? p.labels.join(' ') : String(p.labels || ''));
// -- vegan
/** Animal-derived items. [name, regex, INS base numbers]. Bone char is not detectable and is left out. */
export const VEGAN_ANIMAL = Object.freeze([
  ['milk', /\b(?:butter\s*milk|milk)\b/g, []], ['whey', /\bwhey\b/g, []], ['casein', /\bcasein(?:ate)?s?\b/g, []], ['lactose', /\blactose\b/g, []],
  ['butter', /\bbutter\b/g, []], ['ghee', /\bghee\b/g, []], ['cream', /\bcream\b/g, []], ['cheese', /\bcheese\b/g, []],
  ['curd or yogurt', /\b(?:curd|dahi|yogh?urt)s?\b/g, []], ['paneer', /\bpaneer\b/g, []], ['khoa (mawa)', /\b(?:khoa|khoya|mawa)\b/g, []],
  ['egg', /\b(?:eggs?|albumin|albumen)\b/g, []], ['honey', /\bhoney\b/g, []], ['beeswax', /\bbees\s*wax\b/g, [901]],
  ['gelatin', /\bgelatin(?:e)?\b/g, [441]], ['collagen', /\bcollagen\b/g, []], ['fish', /\b(?:fish|anchov(?:y|ies)|isinglass)\b/g, []],
  ['meat', /\b(?:meat|chicken|beef|pork|mutton|lamb|bacon)\b/g, []], ['animal fat (lard, tallow, suet)', /\b(?:lard|tallow|suet)\b/g, []],
  ['shellac', /\bshellac\b/g, [904]], ['carmine (cochineal)', /\b(?:carmine|cochineal)\b/g, [120]], ['lanolin', /\blanolin\b/g, []]
]);
/** Plant items that contain an animal word. Blanked before matching (benefit of the doubt). Each entry has an example used by the tests. */
export const VEGAN_PLANT_EXCLUSIONS = Object.freeze([
  { re: /\b(?:cocoa|cacao|shea|mango|kokum|illipe|sal|peanut|almond|cashew|nut|seed|sesame|sunflower|soy|soya|apple|coconut|plant|vegetable|vegan)\s+butter\b/g, example: 'cocoa butter, shea butter, peanut butter' },
  { re: /\b(?:coconut|soy|soya|soybean|almond|oat|rice|cashew|hazelnut|pea|plant|vegetable|vegan|nut)\s+(?:milk|cream)(?:\s+(?:powder|solids))?\b/g, example: 'coconut milk powder, soy milk, oat cream' },
  { re: /\bcream\s+of\s+tartar\b/g, example: 'cream of tartar' },
  { re: /\beggplants?\b|\begg\s+plants?\b/g, example: 'eggplant' },
  { re: /\b(?:vegetable|vegan|plant)\s+ghee\b/g, example: 'vegetable ghee' },
  { re: /\bhoneydew\b/g, example: 'honeydew melon' },
  { re: /\blactose[\s-]*free\b/g, example: 'lactose free' },
  { re: /\bvegan\s+(?:butter|cheese|milk|honey|egg|cream|gelatin(?:e)?|yogh?urt)\b/g, example: 'vegan cheese' },
  { re: /\bbutter\s+flavou?r(?:ing)?s?\b/g, example: 'butter flavour' },
  { re: /\bmilk\s+thistle\b/g, example: 'milk thistle' },
  { re: /\bmeat\s+(?:free|alternative|substitute|analogue)\b/g, example: 'meat substitute' }
]);
/** Additives that might be of animal origin: [name, regex, INS base numbers]. Shown as a note. */
export const VEGAN_AMBIGUOUS = Object.freeze([
  ['mono- and diglycerides (INS 471, 472a-e)', /\bmono[\s-]*(?:and|&)?[\s-]*diglycerides?\b|\bdiglycerides?\b/g, [471, 472]],
  ['L-cysteine (INS 920)', /\bl[\s-]*cysteine\b/g, [920]],
  ['flavour', /\b(?:natural\s+|nature[\s-]identical\s+|artificial\s+)?flavou?r(?:ing)?s?\b/g, []]
]);
const VEGAN_D3 = /\b(?:vitamin\s+d3|cholecalciferol)\b/;
const VEGAN_ALLERGEN_ANIMAL = /\b(?:milk|eggs?|fish|crustaceans?|shellfish|molluscs?)\b/;
const ADVISORY_RE = new RegExp(String.raw`\bmay\s+contains?\s*:?\s*${ALLERGEN_LIST}`, 'g');
const DECLARATION_RE = new RegExp(String.raw`(?<!may\s)\ballergen(?:s|\s+information|\s+advice)?\s*[:\-]?\s*contains?\s*:?\s*(${ALLERGEN_LIST})`, 'g');
/** "may contain ..." advisories in raw ingredient text (cleanIngredients removes them, so they are read from the raw text). */
export function allergenAdvisories(raw) {
  if (typeof raw !== 'string') return [];
  const t = raw.normalize('NFKC').toLowerCase();
  return [...new Set([...t.matchAll(ADVISORY_RE)].map((m) => m[0].replace(/\s+/g, ' ').trim()).filter((s) => VEGAN_ALLERGEN_ANIMAL.test(s)))];
}
/** Animal-derived terms in an ingredient text (display names). Plant exclusions are applied first. */
export function veganAnimalTerms(rawIngredients) {
  const clean = cleanIngredients(rawIngredients);
  let text = ' ' + clean + ' ';
  for (const { re } of VEGAN_PLANT_EXCLUSIONS) text = consume(text, new RegExp(re.source, re.flags), () => {});
  const names = [];
  const add = (n) => { if (!names.includes(n)) names.push(n); };
  for (const [name, re] of VEGAN_ANIMAL) { if (new RegExp(re.source, re.flags).test(text)) add(name); }
  const ins = parseInsNumbers(clean);
  for (const [name, , nums] of VEGAN_ANIMAL) if (nums.length && ins.some((n) => nums.includes(n.base))) add(name);
  const t = typeof rawIngredients === 'string' ? rawIngredients.normalize('NFKC').toLowerCase() : '';
  for (const m of t.matchAll(new RegExp(DECLARATION_RE.source, 'g'))) {
    const w = VEGAN_ALLERGEN_ANIMAL.exec(m[1] || '');
    if (w) add(`${w[0]} (allergen declaration)`);
  }
  return names;
}
function veganAmbiguousTerms(clean) {
  const out = [];
  for (const [name, re, nums] of VEGAN_AMBIGUOUS) {
    const hit = new RegExp(re.source, re.flags).test(clean) || (nums.length && parseInsNumbers(clean).some((n) => nums.includes(n.base)));
    if (hit) out.push(name);
  }
  if (VEGAN_D3.test(clean) && !/\b(?:vegan|lichen)\b/.test(clean)) out.push('vitamin D3');
  return out;
}
const VEGAN_LOGO = { term: `${NOT_CHECKABLE}: the vegan logo (Reg 4(2)) and the animal-testing rule (Reg 3(2))`, tier: 'cannot-check', clause: 'Reg 4(2), 3(2)', excerpt: '', kind: 'logo' };
/** Vegan claim: apparent inconsistency for animal-derived ingredients; notes for advisories and unknown-origin additives; logo cannot be checked. */
export function checkVegan(p) {
  const raw = p && p.ingredients_text;
  const clean = cleanIngredients(raw);
  const out = [];
  if (!clean) return [noIngredients('Reg 2(1)(a)'), { ...VEGAN_LOGO }];
  for (const name of veganAnimalTerms(raw)) out.push({ term: name, tier: 'animal-derived', clause: 'Reg 2(1)(a)', excerpt: excerptAround(clean, name.split(' ')[0]), kind: 'animal' });
  for (const a of allergenAdvisories(raw)) out.push({ term: `Advisory "${a}": cross-contact advisory, Reg 3(4) deals with unintended presence`, tier: 'note', clause: 'Reg 3(4)', excerpt: '', kind: 'advisory' });
  for (const name of veganAmbiguousTerms(clean)) out.push({ term: `${name} could be animal-derived; check with the brand`, tier: 'note', clause: 'Reg 2(1)(a)', excerpt: '', kind: 'ambiguous' });
  out.push({ ...VEGAN_LOGO });
  return out;
}
// -- natural / pure / fresh / provenance words
export const NATURAL_PHRASE_RE = /\b(?:(?:made\s+(?:from|with|using)\s+)?(?:100\s*%\s*|all\s+)?natur(?:al|ally)\b(?:\s+[a-z-]+)?|nature['\u2019]s\s+way\b)/i;
const QUALIFIER_RE = /\bnatural\s+(?:flavou?rs?|flavou?rings?|colou?rs?|colou?rings?|sweeteners?|source|sources|extracts?|preservatives?|antioxidants?|essences?|occurring)\b/;
/** Classifies a phrase containing "natural": barred | made-from | conditional | skip | qualifier | bare. */
export function naturalKind(phrase) {
  const p = String(phrase || '').normalize('NFKC').toLowerCase().replace(/\u2019/g, "'");
  if (/nature's\s+way\b|\bnatur(?:al|ally)\s+(?:goodness|better)\b/.test(p)) return 'barred';
  if (/\bnatural\s+ingredients?\b/.test(p)) return 'made-from';
  if (/\bnaturally\s+(?:low|free|high|rich)\b/.test(p)) return 'conditional';
  if (/\bnaturally\b/.test(p)) return 'skip';
  if (QUALIFIER_RE.test(p)) return 'qualifier';
  return 'bare';
}
const SYNTHETIC_MARKERS = Object.freeze([
  /\bartificial(?:\s+[a-z]+)?/g, /\bnature[\s-]identical(?:\s+[a-z]+)?/g, /\bidentical\s+to\s+natural(?:\s+[a-z]+)?/g, /\bsynthetic(?:\s+[a-z]+)?/g, /\bpreservatives?\b/g
]);
const SYNTHETIC_COLOUR_INS = Object.freeze([102, 110, 122, 124, 127, 129, 132, 133, 142, 143]);
const SYNTHETIC_SWEETENER_INS = Object.freeze([950, 951, 952, 953, 954, 955, 961, 962, 969]);
function syntheticTerms(clean) {
  const names = [];
  const add = (n) => { if (!names.includes(n)) names.push(n); };
  let text = ' ' + clean + ' ';
  for (const re of SYNTHETIC_MARKERS) text = consume(text, new RegExp(re.source, re.flags), (m) => add(m.trim()));
  for (const n of parseInsNumbers(clean)) {
    if (SYNTHETIC_COLOUR_INS.includes(n.base)) add('INS ' + n.number + ' (artificial colour)');
    else if (SYNTHETIC_SWEETENER_INS.includes(n.base)) add('INS ' + n.number + ' (artificial sweetener)');
    else if (n.declared || PRESERVATIVE_INS.has(n.base)) add('INS ' + n.number + ' (preservative)');
  }
  for (const m of clean.matchAll(NAMED_PRESERVATIVES)) add(m[0]);
  for (const [name, re, ins] of SWEETENERS) {
    if (!ins.some((i) => SYNTHETIC_SWEETENER_INS.includes(i))) continue;
    if (new RegExp(re.source, re.flags).test(clean)) add(name);
  }
  return names;
}
function unknownOriginTerms(clean) {
  const names = [];
  const t = clean.replace(/\bnatural\s+(?:flavou?r(?:ing)?s?|colou?r(?:ing)?s?)\b/g, ' ');
  if (/\bflavou?r(?:ing)?s?\b/.test(t)) names.push('flavour');
  if (/\bcolou?r(?:ing)?s?\b/.test(t)) names.push('colour');
  if (/\b(?:acidity\s+regulators?|emulsifiers?|stabili[sz]ers?|anti[\s-]?caking\s+agents?|thickeners?)\b/.test(t)) names.push('added additive');
  return names;
}
function phraseFor(p, re) {
  if (typeof p.claim_phrase === 'string' && p.claim_phrase) return p.claim_phrase;
  const m = re.exec([...nameTexts(p), labelText(p)].join(' . ').normalize('NFKC').replace(/\ben:/g, ' ').replace(/[_-]+/g, ' '));
  return m ? m[0] : '';
}
function isBrandOnly(p, wordRe) {
  if (p.brand_only != null) return Boolean(p.brand_only);
  const b = p.brand || (Array.isArray(p.brands) ? p.brands[0] : typeof p.brands === 'string' ? p.brands.split(',')[0] : '');
  return brandOnlyUse(wordRe, String(b || '').replace(/^[a-z]{2}:/, ''), p.texts || nameTexts(p));
}
const NAT_CLAUSE = 'Schedule V item 1';
/** "Natural" claim. Composite food called natural: apparent inconsistency. "Made from natural ingredients": each ingredient is checked. */
export function checkNatural(p) {
  const phrase = phraseFor(p, NATURAL_PHRASE_RE);
  const kind = naturalKind(phrase);
  if (kind === 'conditional' || kind === 'skip') return [];
  if (kind !== 'barred' && isBrandOnly(p, /\bnatur(?:al|ally)\b/)) return [brandFinding()];
  if (kind === 'barred') return [{ term: `"${phrase.trim()}" is a phrase the regulation bars`, tier: 'barred-phrase', clause: `${NAT_CLAUSE}, second proviso`, excerpt: '', kind: 'barred' }];
  const clean = cleanIngredients(p.ingredients_text);
  const n = countIngredients(clean);
  if (!n) return [noIngredients(NAT_CLAUSE)];
  if (kind === 'made-from') {
    const out = syntheticTerms(clean).map((t) => ({ term: t, tier: 'synthetic-ingredient', clause: `${NAT_CLAUSE}(c)`, excerpt: excerptAround(clean, t.split(' ')[0]), kind: 'synthetic' }));
    for (const t of unknownOriginTerms(clean)) out.push({ term: `${t}: could not tell if from a natural source; check with the brand`, tier: 'note', clause: `${NAT_CLAUSE}(c)`, excerpt: '', kind: 'unknown-origin' });
    return out;
  }
  if (n < 2) return [];
  if (kind === 'qualifier') return [{ term: `"${phrase.trim()}" describes one ingredient of this composite food; the food itself is not called natural`, tier: 'note', clause: `${NAT_CLAUSE}(c)`, excerpt: '', kind: 'qualifier' }];
  return [{ term: `${n} ingredients listed (composite food)`, tier: 'composite-natural', clause: `${NAT_CLAUSE}(c)`, excerpt: excerptAround(clean, clean.slice(0, 20)), kind: 'composite' }];
}
export const PURE_PHRASE_RE = /\bmade\s+with\s+pure\s+ingredients\b|\b(?:(?:with|and|using|from|in|of)\s+)?pure\b(?![\s-]+veg\b)(?:\s+[a-z-]+)?/i;
/** "Pure" claim (Schedule V item 3): compound food called pure is an apparent inconsistency. */
export function checkPure(p) {
  const phrase = phraseFor(p, PURE_PHRASE_RE);
  if (/\bpure[\s-]+veg\b/i.test(phrase)) return [];
  if (isBrandOnly(p, /\bpure\b/)) return [brandFinding()];
  const clean = cleanIngredients(p.ingredients_text);
  const n = countIngredients(clean);
  if (!n) return [noIngredients('Schedule V item 3')];
  if (/^(?:with|and|using|from|in|of)\s+pure\b/i.test(phrase.trim())) {
    // "... honey and pure ghee": the word describes one ingredient, not the whole food (benefit of the doubt)
    return n >= 2 ? [{ term: `"${phrase.trim()}" appears to describe one ingredient, not the whole food`, tier: 'note', clause: 'Schedule V item 3(b)', excerpt: '', kind: 'pure-ingredient' }] : [];
  }
  if (/\bmade\s+with\s+pure\s+ingredients\b/i.test(phrase)) {
    return n >= 2 ? [{ term: 'Cannot check that every ingredient is a single pure food', tier: 'note', clause: 'Schedule V item 3(b)', excerpt: '', kind: 'pure-ingredients' }] : [];
  }
  if (n < 2) return [];
  return [{ term: `${n} ingredients listed (compound food)`, tier: 'compound-pure', clause: 'Schedule V item 3(b)', excerpt: excerptAround(clean, clean.slice(0, 20)), kind: 'compound' }];
}
export const FRESH_PHRASE_RE = /\bfresh(?:ly)?\b/i;
const PROCESSED_RE = /\b(?:frozen|canned|dried|dehydrated|preserved|uht|pasteuri[sz]ed|packaged)\b/;
/** "Fresh" claim (Schedule V item 2): a note at most, because "frozen from fresh" is allowed and processing cannot be read from text. */
export function checkFresh(p) {
  if (isBrandOnly(p, FRESH_PHRASE_RE)) return [brandFinding()];
  const clean = cleanIngredients(p.ingredients_text);
  const n = countIngredients(clean);
  if (!n) return [noIngredients('Schedule V item 2')];
  if (n < 2 && !PROCESSED_RE.test(clean)) return [];
  return [{ term: '"Fresh" may be used only on products not processed beyond washing, peeling, chilling, trimming, cutting or irradiation up to 1 kGy ("frozen from fresh" is allowed). The ingredient list suggests some processing, so check the pack', tier: 'note', clause: 'Schedule V item 2(a)', excerpt: '', kind: 'fresh' }];
}
export const PROVENANCE_PHRASE_RE = /\b(?:traditional|original|authentic|genuine|real)\b/i;
const PROVENANCE_ITEM = { authentic: 4, genuine: 4, real: 4, traditional: 5, original: 6 };
const PROVENANCE_WHY = {
  authentic: 'needs a label explanation of why the quality is tangibly justified', genuine: 'needs a label explanation of why the quality is tangibly justified', real: 'needs a label explanation of why the quality is tangibly justified',
  traditional: 'needs a recipe or method that has existed for thirty years', original: 'needs a traceable formulation that has stayed essentially unchanged'
};
/** Traditional, original, authentic, genuine, real: never checkable from text. */
export function checkProvenance(p) {
  const phrase = phraseFor(p, PROVENANCE_PHRASE_RE);
  const m = PROVENANCE_PHRASE_RE.exec(phrase);
  const word = m ? m[0].toLowerCase() : '';
  if (!word) return [];
  if (isBrandOnly(p, new RegExp('\\b' + word + '\\b'))) return [brandFinding()];
  return [{ term: `${NOT_CHECKABLE}: "${word}" ${PROVENANCE_WHY[word]}`, tier: 'cannot-check', clause: `Schedule V item ${PROVENANCE_ITEM[word]}`, excerpt: '', kind: 'provenance' }];
}
// -- organic: always cannot-check, never a flag
const ORGANIC_MARK_RE = /\bjaivik\s+bharat\b|\bindia\s+organic\b|\bpgs\b/i;
export const ORGANIC_NOTE = `${NOT_CHECKABLE}: organic status rests on certification under NPOP or PGS-India (Reg 4(1)) and a label that states the organic status accurately (Reg 5(1)); small producers selling directly to the buyer are exempt (Reg 4(2))`;
/** Organic claim: always "cannot check". A mark found by OCR in `ocr_text` is reported in `mark`; it never changes the tier. */
export function checkOrganic(p) {
  const m = typeof (p && p.ocr_text) === 'string' ? ORGANIC_MARK_RE.exec(p.ocr_text.normalize('NFKC')) : null;
  return [{ term: ORGANIC_NOTE, tier: 'cannot-check', clause: 'Reg 4(1), 4(2), 5(1)', excerpt: '', kind: 'organic', ...(m ? { mark: m[0] } : {}) }];
}
// ---------- claim registry ----------
// To add a claim type: add an entry to RULES and an entry here. check(product) returns findings; use isFlag() to tell flags from notes.
export const CLAIM_CHECKS = {
  'no-added-sugar': { rule: RULES['no-added-sugar'], check: (p) => checkNoAddedSugar(p.ingredients_text) },
  'no-preservatives': { rule: RULES['no-preservatives'], check: (p) => checkNoPreservatives(p.ingredients_text) },
  'high-protein': { rule: RULES['high-protein'], check: (p) => checkHighProtein(p.nutriments, p.quantity, { serving_quantity: p.serving_quantity, categories_tags: p.categories_tags }) },
  'protein-source': { rule: RULES['protein-source'], check: (p) => checkProteinSource(p.nutriments, p.quantity, { serving_quantity: p.serving_quantity, categories_tags: p.categories_tags }) },
  'no-added-salt': { rule: RULES['no-added-salt'], check: (p) => checkNoAddedSalt(p.ingredients_text) }
};
for (const [id, spec] of Object.entries(NUTRIENT_CLAIMS)) {
  CLAIM_CHECKS[id] = { rule: RULES[id], check: (p) => [...checkNutrientClaim(spec, p), ...(spec.sweeteners ? dedupe(sugarSweetenerNotes(p)) : [])] };
}
CLAIM_CHECKS.vegan = { rule: RULES.vegan, check: checkVegan };
CLAIM_CHECKS.natural = { rule: RULES.natural, check: checkNatural };
CLAIM_CHECKS.pure = { rule: RULES.pure, check: checkPure };
CLAIM_CHECKS.fresh = { rule: RULES.fresh, check: checkFresh };
CLAIM_CHECKS['provenance-words'] = { rule: RULES['provenance-words'], check: checkProvenance };
CLAIM_CHECKS.organic = { rule: RULES.organic, check: checkOrganic };
for (const id of Object.keys(CANNOT_CHECK_CLAIMS)) CLAIM_CHECKS[id] = { rule: RULES[id], check: () => checkNeedsLab(id) };
/**
 * Check one product. product = { code, claims: [...], ingredients_text, nutriments, quantity }.
 * Returns an array of findings: { code, claim, tier, term, clause, excerpt, rule: {id,title,text,citation,verified} }.
 * Tiers 'info', 'note' and 'cannot-check' are never mismatches (see isFlag).
 */
export function checkProduct(product) {
  const out = [];
  if (!product || !Array.isArray(product.claims)) return out;
  for (const claim of product.claims) {
    const c = CLAIM_CHECKS[claim];
    if (!c) continue;
    for (const f of c.check(product)) out.push({ code: product.code, claim, ...f, rule: c.rule });
  }
  return out;
}
// ---------- links (only openfoodfacts.org is ever linked) ----------

/** Return the URL string if it is https on openfoodfacts.org or a subdomain, otherwise null. */
export function safeOffUrl(url) {
  if (typeof url !== 'string') return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (h !== 'openfoodfacts.org' && !h.endsWith('.openfoodfacts.org')) return null;
  return u.href;
}

export function offProductUrl(code) {
  if (!/^\d{4,14}$/.test(String(code))) return null;
  return 'https://world.openfoodfacts.org/product/' + code;
}

function imageFolder(code) {
  const c = String(code);
  if (!/^\d{4,14}$/.test(c)) return null;
  if (c.length < 9) return c;
  const p = c.padStart(13, '0');
  return `${p.slice(0, 3)}/${p.slice(3, 6)}/${p.slice(6, 9)}/${p.slice(9)}`;
}

/** Photo links for a product from its OFF `images` object. Returns [{kind, url}] with safe URLs only. */
export function photoLinks(product) {
  const out = [];
  const folder = imageFolder(product && product.code);
  const images = product && product.images;
  if (!folder || !images || typeof images !== 'object') return out;
  const sel = images.selected || {};
  for (const kind of ['ingredients', 'front', 'nutrition']) {
    const byLang = sel[kind];
    if (!byLang || typeof byLang !== 'object') continue;
    const lang = Object.keys(byLang)[0];
    const rev = byLang[lang] && byLang[lang].rev;
    if (/^[a-z]{2,3}$/.test(lang || '') && Number.isInteger(rev)) {
      const u = safeOffUrl(`https://images.openfoodfacts.org/images/products/${folder}/${kind}_${lang}.${rev}.400.jpg`);
      if (u) out.push({ kind, url: u });
    }
  }
  if (!out.length && images.uploaded && typeof images.uploaded === 'object') {
    const id = Object.keys(images.uploaded).find((k) => /^\d{1,3}$/.test(k));
    if (id) {
      const u = safeOffUrl(`https://images.openfoodfacts.org/images/products/${folder}/${id}.400.jpg`);
      if (u) out.push({ kind: 'uploaded', url: u });
    }
  }
  return out;
}

/** Brand string for display from OFF `brands` (array or string). Strips language prefixes like "xx:". */
export function brandName(brands) {
  const b = Array.isArray(brands) ? brands[0] : typeof brands === 'string' ? brands.split(',')[0] : '';
  return String(b || '').replace(/^[a-z]{2}:/, '').trim() || '(no brand)';
}

// ---------- internals ----------

function round1(n) { return Math.round(n * 10) / 10; }

function dedupe(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const k = f.tier + '|' + f.term.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function excerptAround(text, term) {
  const i = text.indexOf(term);
  if (i < 0) return text.slice(0, 80);
  return text.slice(Math.max(0, i - 40), i + term.length + 40);
}

