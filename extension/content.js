(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.1.0","rulesCommit":"ebe7fbafe0fbb04ab7301d08587400a93895c03b","rulesSha256":"2c4057825219c3d623c461e8371b15069eea1b1866471dbc73ae2b61c974a929"});
// ---- vendor/rules ----
// Rules engine for "label claims vs ingredients". Pure functions only.
// No imports, no I/O, no DOM, no Node APIs: runs unchanged in Node and in a browser.
// All input text is untrusted crowd data. This module never builds HTML.
// Source of the rules: FSS (Advertising and Claims) Regulations, 2018, compendium Version IV (14.12.2022). See docs/RULES.md.
const REG = 'FSS (Advertising and Claims) Regulations, 2018, compendium Version IV (14.12.2022)';
const RULES = {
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
const PROTEIN_RDA_G = 46;
const PROTEIN_RDA_STRICT_G = 54;
// Percent of RDA per basis for "high/rich" (Schedule I item 11).
const HIGH_PROTEIN_PCT = { per100g: 20, per100ml: 10, per100kcal: 10, perServing: 20 };
// Percent of RDA per basis for "source" (Schedule I item 11).
const SOURCE_PROTEIN_PCT = { per100g: 10, per100ml: 5, per100kcal: 5, perServing: 10 };
const EPS = 1e-9;
const HIGH_PROTEIN_SOLID_PCT = HIGH_PROTEIN_PCT.per100g;
const HIGH_PROTEIN_LIQUID_PCT = HIGH_PROTEIN_PCT.per100ml;
// Tiers that count as a possible mismatch (a "flag"), strongest first.
const TIERS = ['added-sugar', 'sugar-like', 'preservative', 'added-salt', 'salty-ingredient', 'salt-substitute', 'above-threshold', 'below-threshold', 'debatable'];
// Tiers that are information only: never a mismatch, never counted as a flag in the review queue or in precision/recall.
const NON_FLAG_TIERS = ['info', 'note', 'cannot-check'];
/** True when a finding is a possible mismatch (not an info, note or cannot-check finding). */
function isFlag(f) { return !!f && !NON_FLAG_TIERS.includes(f.tier); }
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
function cleanIngredients(raw) {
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
function sweetenerInfoNotes(rawIngredients, clean = cleanIngredients(rawIngredients)) {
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
function parseInsNumbers(clean) {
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
const PRESERVATIVE_INS = new Set([200, 201, 202, 203, 210, 211, 212, 213, 214, 215, 218, 219, 220, 221, 222, 223, 224, 225, 226, 227, 228, 234, 235, 239, 242, 249, 250, 251, 252, 280, 281, 282, 283]);
const NAMED_PRESERVATIVES = /\b(?:potassium\s+sorbate|sodium\s+sorbate|calcium\s+sorbate|sorbic\s+acid|sodium\s+benzoate|potassium\s+benzoate|calcium\s+benzoate|benzoic\s+acid|(?:sodium|potassium)\s+(?:meta)?bisulph?ite|(?:sodium|potassium)\s+(?:meta)?sulph?ite|sodium\s+metabisulph?ite|potassium\s+metabisulph?ite|sulph?ur\s+dioxide|calcium\s+propionate|sodium\s+propionate|propionic\s+acid|sodium\s+nitrite|potassium\s+nitrite|sodium\s+nitrate|potassium\s+nitrate|natamycin|nisin|sulph?ites?)\b/g;
// ---------- claim checks ----------
/** Sugar findings for a "no added sugar" claim (Reg 6(1)). Returns flags, info notes (sweeteners) and notes (6(1)(b) disclaimer). */
function checkNoAddedSugar(rawIngredients) {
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
function checkNoPreservatives(rawIngredients) {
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
function physicalState(quantity, categoryTags) {
  if (typeof quantity === 'string') {
    const q = quantity.toLowerCase();
    if (/\d\s*(?:ml|cl|dl|l|ltr|lit|litre|liter|litres|liters)\b/.test(q)) return 'liquid';
    if (/\d\s*(?:g|gm|gms|gram|grams|kg|oz)\b/.test(q)) return 'solid';
  }
  if (Array.isArray(categoryTags) && categoryTags.some((t) => /beverage|drinks?\b|juices?\b|^en:milks$|lassi|buttermilk|smoothie/.test(String(t)))) return 'liquid';
  return 'unknown';
}
function isLiquid(quantity) { return physicalState(quantity) === 'liquid'; }
/**
 * Values of one nutrient on every basis that can be computed from the OFF record.
 * product = { nutriments, quantity, categories_tags, serving_quantity }; nutrient is the OFF key stem, e.g. 'proteins'.
 * Returns [{ basis: 'per100g'|'per100ml'|'per100kcal'|'perServing', value }]. Solid/liquid unknown: both per100g and per100ml.
 */
function nutritionBases(product, nutrient) {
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
function proteinNeeded(basis, rda = PROTEIN_RDA_G, pct = HIGH_PROTEIN_PCT) { return (rda * pct[basis]) / 100; }
function proteinThresholdPer100(quantity) {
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
function checkHighProtein(nutriments, quantity, extra = {}) { return checkProteinPct(nutriments, quantity, extra, HIGH_PROTEIN_PCT); }
/** Protein "source" check (Schedule I item 11): 10% RDA per 100 g, 5% per 100 ml, 5% per 100 kcal or 10% per serving. Same any-basis and Borderline logic as "high". */
function checkProteinSource(nutriments, quantity, extra = {}) { return checkProteinPct(nutriments, quantity, extra, SOURCE_PROTEIN_PCT); }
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
const NUTRIENT_CLAIMS = {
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
const CANNOT_CHECK_CLAIMS = {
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
function checkNutrientClaim(spec, product) {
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
function checkNeedsLab(claim) {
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
function checkNoAddedSalt(rawIngredients) {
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
  ['cholesterol', String.raw`(?:\b${FREE_PRE}\s+cholesterol\b|\bcholesterol[\s-]*free\b|\blow\s+cholesterol\b)`]
].map(([id, src]) => [id, new RegExp(src, 'i')]);
/** Claim ids found in claim text (product name, label tags) using the Schedule II synonyms. Pure text match; no nutrient values. */
function detectClaims(text) {
  const t = String(text || '').normalize('NFKC').toLowerCase().replace(/\ben:/g, ' ').replace(/[_]+/g, ' ').replace(/-/g, ' ').replace(/\s+/g, ' ');
  return DETECT.filter(([, re]) => re.test(t)).map(([id]) => id);
}
/** The claims to check for a snapshot product: the OFF label tags already on it plus claims found in its name and label text. */
function claimsFor(product) {
  const labels = Array.isArray(product && product.labels) ? product.labels.join(' ') : String((product && product.labels) || '');
  const found = detectClaims([product && product.product_name, product && product.generic_name, labels].filter(Boolean).join(' . '));
  return [...new Set([...((product && product.claims) || []), ...found])];
}
// ---------- claim registry ----------
// To add a claim type: add an entry to RULES and an entry here. check(product) returns findings; use isFlag() to tell flags from notes.
const CLAIM_CHECKS = {
  'no-added-sugar': { rule: RULES['no-added-sugar'], check: (p) => checkNoAddedSugar(p.ingredients_text) },
  'no-preservatives': { rule: RULES['no-preservatives'], check: (p) => checkNoPreservatives(p.ingredients_text) },
  'high-protein': { rule: RULES['high-protein'], check: (p) => checkHighProtein(p.nutriments, p.quantity, { serving_quantity: p.serving_quantity, categories_tags: p.categories_tags }) },
  'protein-source': { rule: RULES['protein-source'], check: (p) => checkProteinSource(p.nutriments, p.quantity, { serving_quantity: p.serving_quantity, categories_tags: p.categories_tags }) },
  'no-added-salt': { rule: RULES['no-added-salt'], check: (p) => checkNoAddedSalt(p.ingredients_text) }
};
for (const [id, spec] of Object.entries(NUTRIENT_CLAIMS)) {
  CLAIM_CHECKS[id] = { rule: RULES[id], check: (p) => [...checkNutrientClaim(spec, p), ...(spec.sweeteners ? dedupe(sugarSweetenerNotes(p)) : [])] };
}
for (const id of Object.keys(CANNOT_CHECK_CLAIMS)) CLAIM_CHECKS[id] = { rule: RULES[id], check: () => checkNeedsLab(id) };
/**
 * Check one product. product = { code, claims: [...], ingredients_text, nutriments, quantity }.
 * Returns an array of findings: { code, claim, tier, term, clause, excerpt, rule: {id,title,text,citation,verified} }.
 * Tiers 'info', 'note' and 'cannot-check' are never mismatches (see isFlag).
 */
function checkProduct(product) {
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
function safeOffUrl(url) {
  if (typeof url !== 'string') return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password) return null;
  const h = u.hostname.toLowerCase();
  if (h !== 'openfoodfacts.org' && !h.endsWith('.openfoodfacts.org')) return null;
  return u.href;
}

function offProductUrl(code) {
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
function photoLinks(product) {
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
function brandName(brands) {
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


// ---- text ----
// Text helpers. Pure functions; page text is untrusted and only ever handled as strings.

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'TABLE', 'SECTION', 'BR', 'DL', 'DT', 'DD', 'ARTICLE', 'HEADER', 'FOOTER']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Strip bidi marks and control characters, turn no-break spaces into spaces, collapse whitespace. */
function normalizeText(s) {
  if (typeof s !== 'string') return '';
  return s.replace(INVISIBLE_RE, '').replace(CONTROL_RE, '').replace(/\u00A0/g, ' ')
    .replace(/[ \t\r\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function clip(str, n) {
  const s = typeof str === 'string' ? str : '';
  return s.length > n ? s.slice(0, n) : s;
}

/** Text of an element. Block elements are separated by newlines; script/style/svg subtrees are skipped. */
function textOf(el, maxChars = 40000) {
  if (!el) return '';
  const parts = [];
  let size = 0;
  const walk = (node) => {
    if (size > maxChars) return;
    if (node.nodeType === 3) { parts.push(node.nodeValue); size += node.nodeValue.length; return; }
    if (node.nodeType !== 1) return;
    const tag = String(node.tagName).toUpperCase();
    if (SKIP_TAGS.has(tag)) return;
    const block = BLOCK_TAGS.has(tag);
    if (block) parts.push('\n');
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
    if (block) parts.push('\n');
  };
  walk(el);
  return normalizeText(parts.join(''));
}

// ---- claims ----
// Claim detection from the title and feature bullets. Pure functions.
// Synonyms follow FSS Advertising and Claims Regs 2018 (Version IV, 14.12.2022) Schedule II:
// Free = zero, no, without, negligible; Low = little, few, lite, light; High = rich; Source = source, provides, contains.
// This file is the extension's own detection code. The shared rules (src/vendor/rules.mjs) decide what a claim needs.
const NM_FREE = String.raw`(?:zero|no|without|negligible|nil|free\s+(?:from|of))`;
const NM_LOW = String.raw`(?:low|little|few|lite|light|contains?\s+a\s+small\s+amount\s+of|low\s+source\s+of)(?:\s+in)?`;
const NM_HIGH = String.raw`(?:high|rich)(?:\s+in)?`;
const NM_SOURCE = String.raw`(?:(?:good\s+|excellent\s+)?source\s+of|provides?|contains?)`;
const NM_ENERGY = String.raw`(?:energy|calories?|cals?|kcal)`;
const NM_FAT = String.raw`(?<!saturated\s)(?<!unsaturated\s)(?<!trans\s)(?<!trans-)(?<!sat\s)fats?`;
const NM_SATFAT = String.raw`sat(?:urated)?\s+fats?`;
const NM_TRANSFAT = String.raw`trans[\s-]*fats?`;
const NM_SUGAR = String.raw`(?<!refined\s)(?<!refined-)(?<!added\s)sugars?(?!\s+added)(?![\s-]+(?:infused|coated|coating|cane|syrup))`;
const NM_SODIUM = String.raw`(?:sodium|salt(?!\s+added))`;
const NM_FIBRE = String.raw`(?:dietary\s+)?fib(?:re|er)s?`;
const nmFree = (n) => String.raw`\b${NM_FREE}[\s-]+${n}\b|\b${n}[\s-]*free\b`;
const nmLow = (n) => String.raw`\b${NM_LOW}[\s-]+${n}\b`;
const re = (src) => new RegExp(src, 'i');
const PATTERNS = [
  ['no-added-sugar', [
    /\b(?:no|zero|without|nil)\s+added\s+sugars?\b/i,
    /\b0\s*%\s*(?:added\s+)?sugars?\b/i,
    /\bzero\s+sugars?\s+added\b/i,
    /\bno\s+sugars?\s+added\b/i
  ]],
  ['no-preservatives', [
    /\b(?:no|zero|without|free\s+(?:from|of))\s+(?:added\s+|artificial\s+)?preservatives?\b/i,
    /\bpreservatives?[\s-]+free\b/i,
    /\b0\s*%\s*preservatives?\b/i
  ]],
  ['high-protein', [re(String.raw`\b${NM_HIGH}[\s-]+proteins?\b`), re(String.raw`\bproteins?[\s-]+rich\b`)]],
  ['no-refined-sugar', [
    /\b(?:no|without|free\s+(?:from|of))\s+refined\s+sugars?\b/i,
    /\brefined\s+sugars?[\s-]+free\b/i
  ]],
  ['no-added-salt', [re(String.raw`\b(?:no|zero|without|0\s*%)\s+added\s+salt\b|\bno\s+salt\s+added\b|\bno\s+added\s+sodium(?:\s+salts?)?\b|\bnon[\s-]*addition\s+of\s+(?:sodium\s+)?salts?\b`)]],
  ['low-energy', [re(nmLow(NM_ENERGY))]],
  ['energy-free', [re(nmFree(NM_ENERGY))]],
  ['low-fat', [re(nmLow(NM_FAT))]],
  ['fat-free', [re(nmFree(NM_FAT))]],
  ['low-saturated-fat', [re(nmLow(NM_SATFAT))]],
  ['saturated-fat-free', [re(nmFree(NM_SATFAT))]],
  ['trans-fat-free', [re(nmFree(NM_TRANSFAT))]],
  ['low-sugar', [re(nmLow(NM_SUGAR))]],
  ['sugar-free', [re(nmFree(NM_SUGAR))]],
  ['low-sodium', [re(String.raw`(?<!very[\s-])` + nmLow(NM_SODIUM))]],
  ['very-low-sodium', [re(String.raw`\bvery[\s-]+low(?:\s+in)?[\s-]+${NM_SODIUM}\b`)]],
  ['sodium-free', [re(nmFree(NM_SODIUM))]],
  ['protein-source', [re(String.raw`\b${NM_SOURCE}\s+proteins?\b`)]],
  ['fibre-source', [re(String.raw`\b${NM_SOURCE}\s+${NM_FIBRE}\b`)]],
  ['high-fibre', [re(String.raw`\b${NM_HIGH}[\s-]+${NM_FIBRE}\b|\b${NM_FIBRE}[\s-]+rich\b`)]],
  ['gluten-free', [re(nmFree('gluten'))]],
  ['lactose-free', [re(nmFree('lactose'))]],
  ['probiotic', [/\bprobiotics?\b/i]],
  ['low-gi', [/\blow[\s-]+(?:gi|glyc[a]?emic(?:[\s-]+index)?)\b/i]],
  ['omega-3', [/\bomega[\s-]*3\b/i]],
  ['dha', [/\bdha\b|\bdocosahexaenoic\b/i]],
  ['cholesterol', [re(String.raw`\b${NM_FREE}[\s-]+cholesterol\b|\bcholesterol[\s-]*free\b|\blow[\s-]+(?:in\s+)?cholesterol\b`)]]
];
const CLAIM_IDS = PATTERNS.map(([id]) => id);
function findClaimPhrase(text, patterns) {
  for (const rx of patterns) {
    const m = rx.exec(text);
    if (!m) continue;
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    if (/\b(?:not|isn['\u2019]t)\b/i.test(before)) continue;
    return m[0].slice(0, 60);
  }
  return null;
}
/** One entry per claim. The title is preferred, then the first bullet that has it. */
function detectPageClaims(titleText, bulletTexts) {
  const sources = [['title', titleText]];
  (bulletTexts || []).forEach((b, i) => sources.push(['bullet ' + (i + 1), b]));
  const out = [];
  for (const [claim, patterns] of PATTERNS) {
    for (const [source, raw] of sources) {
      if (typeof raw !== 'string' || !raw) continue;
      const phrase = findClaimPhrase(raw.normalize('NFKC'), patterns);
      if (phrase) { out.push({ claim, phrase, source }); break; }
    }
  }
  return out;
}

// ---- nutrition ----
// Quantity and nutrition parsing from page text. Never guesses: only a per-100 value is returned as comparable.

const UNIT_MAP = {
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg',
  ml: 'ml', millilitre: 'ml', millilitres: 'ml', milliliter: 'ml', milliliters: 'ml',
  l: 'l', ltr: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l'
};

function parseQuantity(str) {
  if (typeof str !== 'string') return null;
  const m = /^\s*(\d{1,6}(?:\.\d{1,3})?)\s*([a-z]+)\b/i.exec(str.normalize('NFKC'));
  if (!m) return null;
  const unit = UNIT_MAP[m[2].toLowerCase()];
  const value = Number(m[1]);
  if (!unit || !Number.isFinite(value) || value <= 0 || value > 100000) return null;
  return { value, unit, normalized: `${value} ${unit}` };
}

const PER_100_RE = /per\s*100\s*(?:g|gm|gms|ml)\b|\b100\s*(?:g|gm|gms|ml)\b/i;
const PER_SERVING_RE = /per\s*(?:serving|serve|portion)\b|\bserving\s+size\b|per\s*(?!100\b)\d+\s*(?:g|gm|gms|ml)\b/i;
const AMOUNT = String.raw`\s*[:\-]?\s*(\d{1,4}(?:\.\d{1,3})?)\s*(g|gm|gms|gram|grams|mg)\b`;
// Row names, matched case-insensitively. A value must follow the name (name first, then number and unit).
const NUTRIENT_NAMES = {
  proteins: String.raw`protein[a-z]*`,
  fat: String.raw`(?<!saturated\s)(?<!unsaturated\s)(?<!trans\s)(?<!sat\s)(?<!sat\.\s)(?<!poly)(?<!mono)(?:total\s+)?fats?`,
  'saturated-fat': String.raw`(?:saturated|sat\.?)\s+fat(?:ty\s+acids?)?`,
  'trans-fat': String.raw`trans[\s-]*fat(?:ty\s+acids?)?`,
  sugars: String.raw`(?<!added\s)(?:total\s+)?sugars?`,
  sodium: String.raw`sodium`,
  salt: String.raw`salt`,
  fiber: String.raw`(?:dietary\s+)?fib(?:re|er)`
};
const NUTRIENT_RES = Object.fromEntries(Object.entries(NUTRIENT_NAMES).map(([k, n]) => [k, new RegExp(`\\b${n}${AMOUNT}`, 'gi')]));
const ENERGY_RE = /\b(?:energy|calories?)\s*(?:\(\s*(kcal|cal|kj)\s*\))?\s*[:\-]?\s*(\d{1,5}(?:\.\d{1,2})?)\s*(kcal|cal|kj)?\b/gi;
function basisOf(text, m) {
  const win = text.slice(Math.max(0, m.index - 250), m.index + m[0].length + 250);
  return PER_100_RE.test(win) ? 'per-100' : PER_SERVING_RE.test(win) ? 'per-serving' : 'unknown';
}
/** Scans texts for the matches of one regex. Returns {value, basis} (per-100 preferred) or null. `read(m)` gives a number or NaN. */
function scan(texts, rx, read, max) {
  let firstAny = null;
  for (const t of texts || []) {
    if (typeof t !== 'string') continue;
    const text = t.normalize('NFKC');
    rx.lastIndex = 0;
    let m;
    while ((m = rx.exec(text))) {
      const value = read(m);
      if (!(value >= 0 && value <= max)) continue;
      const basis = basisOf(text, m);
      if (basis === 'per-100') return { value, basis };
      if (!firstAny) firstAny = { value, basis };
    }
  }
  return firstAny;
}
const grams = (m) => Number(m[1]) / (m[2].toLowerCase() === 'mg' ? 1000 : 1);
/** Returns {value, basis: 'per-100'|'per-serving'|'unknown'} or null when no protein value is in the text. */
function parseProtein(texts) {
  return scan(texts, NUTRIENT_RES.proteins, (m) => (m[2].toLowerCase() === 'mg' ? NaN : Number(m[1])), 100);
}
/**
 * Every nutrient value that can be read from the page text, in the key names the shared rules use.
 * Returns { found: {key: {value, basis}}, nutriments: {key_100g | key_serving: number} }.
 * Only values stated per 100 g/ml or per serving go into `nutriments`; a value with no clear basis is left out.
 * Energy is kcal (or kJ under energy-kj). Nothing is guessed: no value means no key.
 */
function parseNutrition(texts) {
  const found = {};
  for (const [key, rx] of Object.entries(NUTRIENT_RES)) {
    const hit = scan(texts, rx, grams, 100);
    if (hit) found[key] = hit;
  }
  const energyUnit = (m) => (m[1] || m[3] || (/^calor/i.test(m[0]) ? 'kcal' : '')).toLowerCase();
  const kcal = scan(texts, ENERGY_RE, (m) => (['kcal', 'cal'].includes(energyUnit(m)) ? Number(m[2]) : NaN), 5000);
  if (kcal) found['energy-kcal'] = kcal;
  const kj = scan(texts, ENERGY_RE, (m) => (energyUnit(m) === 'kj' ? Number(m[2]) : NaN), 30000);
  if (kj) found['energy-kj'] = kj;  const nutriments = {};
  for (const [key, { value, basis }] of Object.entries(found)) {
    if (basis === 'per-100') nutriments[`${key}_100g`] = value;
    else if (basis === 'per-serving') nutriments[`${key}_serving`] = value;
  }
  return { found, nutriments };
}
// ---- parser ----
// Reads the product sections of an Amazon.in page. Pure function over a Document.
// Text only. Nothing outside the sections listed here is read.

const SOURCES = [
  ['important-information', ['#important-information']],
  ['product-description', ['#productDescription', '#productDescription_feature_div']],
  ['aplus-text', ['#aplus', '#aplus_feature_div', '#aplusBatch', '[data-feature-name="aplus"]']]
];
const LABEL_RE = /\bingredients?(?:\s+list)?\s*[:\-\u2013\u2014]\s*/i;
const STOP_RE = /\b(?:legal\s+disclaimer|product\s+description|safety\s+information|nutrition(?:al)?\s+(?:information|facts|value)|allergen\s+information|manufacturer\s+details?|from\s+the\s+manufacturer)\b|\b(?:directions?(?:\s+for\s+use)?|indications?)\s*:/i;
const MAX_SECTION_READ = 20000;
const MAX_INGREDIENTS = 2500;
const MAX_TITLE = 300;
const MAX_BULLET = 600;
const MAX_BULLETS = 15;

function extractIngredients(sectionText) {
  const m = LABEL_RE.exec(sectionText || '');
  if (!m) return null;
  let rest = sectionText.slice(m.index + m[0].length);
  const stop = STOP_RE.exec(rest);
  if (stop) rest = rest.slice(0, stop.index);
  let text = rest.replace(/\s+/g, ' ').trim();
  if (text.length < 3) return null;
  let truncated = false;
  if (text.length > MAX_INGREDIENTS) { text = text.slice(0, MAX_INGREDIENTS); truncated = true; }
  return { text, truncated };
}

function safe(name, fn, fallback) {
  try { return fn(); } catch (e) {
    console.debug('[ClaimCheck] source skipped', name);
    return fallback;
  }
}

function firstElement(doc, selectors) {
  for (const s of selectors) {
    const el = doc.querySelector(s);
    if (el) return el;
  }
  return null;
}

function readMeta(doc) {
  const meta = {};
  const rows = [];
  for (const li of doc.querySelectorAll('#detailBullets_feature_div li')) rows.push(textOf(li, 2000));
  if (!rows.length) {
    for (const tr of doc.querySelectorAll('#productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr')) {
      const th = tr.querySelector('th'); const td = tr.querySelector('td');
      if (th && td) rows.push(textOf(th, 200) + ' : ' + textOf(td, 2000));
    }
  }
  for (const row of rows) {
    const i = row.indexOf(':');
    if (i < 0) continue;
    const label = row.slice(0, i).replace(/\s+/g, ' ').trim().toLowerCase();
    const value = clip(row.slice(i + 1).replace(/\s+/g, ' ').trim(), 120);
    if (!value) continue;
    if (label === 'manufacturer' && !meta.manufacturer) meta.manufacturer = value;
    else if (label === 'generic name' && !meta.genericName) meta.genericName = value;
    else if (label === 'net quantity' && !meta.netQuantity) meta.netQuantity = value;
  }
  return meta;
}

function asinFromPath(pathname) {
  const m = /^\/(?:[^/]+\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/.exec(pathname || '');
  return m ? m[1] : null;
}

/** Never throws for missing nodes. Returns PageFacts. */
function readPage(doc, pathname) {
  const facts = {
    asin: asinFromPath(pathname),
    titleText: '',
    bulletTexts: [],
    ingredients: { text: '', source: null, truncated: false },
    nutritionTexts: [],
    meta: {},
    hasTitle: false
  };
  facts.hasTitle = safe('title', () => {
    const t = doc.querySelector('#productTitle');
    if (t) facts.titleText = clip(textOf(t, 2000), MAX_TITLE);
    return Boolean(t);
  }, false);
  safe('bullets', () => {
    let items = doc.querySelectorAll('#feature-bullets li');
    if (!items.length) items = doc.querySelectorAll('#featurebullets_feature_div li');
    facts.bulletTexts = [...items].slice(0, MAX_BULLETS).map((li) => clip(textOf(li, 3000), MAX_BULLET)).filter(Boolean);
  }, null);
  const sectionTexts = [];
  for (const [name, selectors] of SOURCES) {
    const text = safe(name, () => {
      const el = firstElement(doc, selectors);
      return el ? clip(textOf(el, MAX_SECTION_READ * 2), MAX_SECTION_READ) : '';
    }, '');
    if (text) sectionTexts.push(text);
    if (facts.ingredients.source) continue;
    const found = safe(name, () => extractIngredients(text), null);
    if (found) facts.ingredients = { text: found.text, source: name, truncated: found.truncated };
  }
  facts.nutritionTexts = [...sectionTexts, ...facts.bulletTexts];
  facts.meta = safe('meta', () => readMeta(doc), {});
  return facts;
}

// ---- evaluate ----
// Turns page facts into results. This is the only place that maps rule tiers to user tiers.

const TIER_ORDER = { mismatch: 0, note: 1, info: 2, 'cannot-check': 3, none: 4 };
const CLAIM_ORDER = CLAIM_IDS;
// Claims judged from the ingredients text. The others are judged from nutrition values on the page, or cannot be checked from text.
const INGREDIENT_CLAIMS = new Set(['no-added-sugar', 'no-preservatives', 'no-added-salt']);
const NUTRITION_CLAIMS = new Set([...Object.keys(NUTRIENT_CLAIMS), 'high-protein', 'protein-source']);
const FLAG_TIERS = new Set(['added-sugar', 'preservative', 'added-salt', 'salty-ingredient', 'salt-substitute', 'below-threshold', 'above-threshold']);
function userTier(ruleTier) {
  if (FLAG_TIERS.has(ruleTier)) return 'mismatch';
  if (ruleTier === 'info') return 'info';
  return 'note';
}
function termKind(claim, finding) {
  if (finding.tier === 'info') return 'sweetener';
  if (claim === 'no-preservatives' && finding.tier === 'debatable') return 'acidity-regulator';
  return finding.tier;
}
/** Display text for a rule term, taken from the original-case ingredients when it can be found. */
function displayTerm(ingredientText, term) {
  const [r] = findRanges(ingredientText, [term]);
  return r ? ingredientText.normalize('NFKC').slice(r[0], r[1]) : term;
}

function cannotCheck(base, reason, detail) {
  return { ...base, tier: 'cannot-check', terms: [], reason, ...(detail ? { detail } : {}) };
}
const DISCLAIMER_CLAUSE = 'Reg 6(1)(b)';
/** Display text for a sweetener info note, plus the word to highlight in the ingredients text. */
function infoTerm(ingredientText, finding) {
  const m = /^Contains (.+?) \(a sweetener/.exec(finding.term);
  const word = m ? m[1].split(' ')[0] : '';
  const shown = word ? displayTerm(ingredientText, word) : '';
  return { text: finding.term, kind: 'sweetener', ...(shown && shown.toLowerCase() === word.toLowerCase() ? { mark: shown } : {}) };
}
function evaluateTextClaim(c, facts, base) {
  const text = facts.ingredients.text;
  if (!text) return [cannotCheck(base, 'no-ingredients')];
  const findings = checkProduct({ code: facts.asin || '', claims: [c.claim], ingredients_text: text });
  const groups = { mismatch: [], note: [], info: [] };
  const seen = new Set();
  let disclaimer = null;
  let cannot = null;
  for (const f of findings) {
    if (f.tier === 'cannot-check') { cannot = cannot || f.term; continue; }
    if (f.tier === 'note' && f.clause === DISCLAIMER_CLAUSE) { disclaimer = f.term; continue; }
    const tier = userTier(f.tier);
    const shown = tier === 'info' ? f.term : displayTerm(text, f.term);
    const key = tier + '|' + shown.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    groups[tier].push(tier === 'info' ? infoTerm(text, f) : { text: shown, kind: termKind(c.claim, f) });
  }
  const out = [];
  if (groups.mismatch.length) out.push({ ...base, tier: 'mismatch', terms: groups.mismatch });
  if (groups.note.length || disclaimer) out.push({ ...base, tier: 'note', terms: groups.note, ...(disclaimer ? { detail: { text: disclaimer, kind: 'disclaimer' } } : {}) });
  if (groups.info.length) out.push({ ...base, tier: 'info', terms: groups.info });
  if (!out.length && cannot) out.push(cannotCheck(base, 'rule-note', { text: cannot }));
  if (!out.length) out.push({ ...base, tier: 'none', terms: [] });
  return out;
}
// Value keys the shared rules read for each nutrient claim (a fallback key is listed second).
function nutrientKeys(claim) {
  if (claim === 'high-protein' || claim === 'protein-source') return ['proteins'];
  const n = NUTRIENT_CLAIMS[claim].nutrient;
  if (n === 'energy-kcal') return ['energy-kcal', 'energy-kj'];
  if (n === 'sodium') return ['sodium', 'salt'];
  return [n];
}
function evaluateNutrition(c, facts, base) {
  const { found, nutriments } = parseNutrition(facts.nutritionTexts);
  const qty = parseQuantity(facts.meta && facts.meta.netQuantity);
  const keys = nutrientKeys(c.claim);
  const have = keys.filter((k) => found[k]);
  const comparable = keys.filter((k) => found[k] && found[k].basis === 'per-100');
  const nutr = { ...nutriments };
  // Schedule I Note 2: 1 kcal = 4.2 kJ. For energy claims the shared rule converts and says so.
  if (c.claim !== 'low-energy' && c.claim !== 'energy-free' && nutr['energy-kcal_100g'] == null && nutr['energy-kj_100g'] != null) nutr['energy-kcal_100g'] = nutr['energy-kj_100g'] / 4.2;
  const product = { code: facts.asin || '', claims: [c.claim], nutriments: nutr, ingredients_text: facts.ingredients.text || '', ...(qty ? { quantity: qty.normalized } : {}) };
  // Without a per-100 value there is nothing comparable: the shared rule would only say "no value", so ask only for its sweetener notes.
  if (!comparable.length) product.nutriments = {};
  const findings = checkProduct(product);
  const out = [];
  const infos = [];
  const seen = new Set();
  for (const f of findings) {
    if (f.tier === 'info') {
      if (!seen.has(f.term)) { seen.add(f.term); infos.push(infoTerm(facts.ingredients.text || '', f)); }
      continue;
    }
    if (!comparable.length) continue;
    const tier = f.tier === 'cannot-check' ? 'cannot-check' : userTier(f.tier);
    if (tier === 'cannot-check') out.push(cannotCheck(base, 'rule-note', { text: f.term }));
    else out.push({ ...base, tier, terms: [], detail: { text: f.term } });
  }
  if (!comparable.length) out.push(cannotCheck(base, have.length ? 'nutrition-basis-unclear' : 'no-nutrition'));
  else if (!out.length) out.push({ ...base, tier: 'none', terms: [] });
  if (infos.length) out.push({ ...base, tier: 'info', terms: infos });
  return out;
}
function evaluateLab(c, base) {
  const [f] = checkProduct({ code: '', claims: [c.claim] });
  return [cannotCheck(base, 'needs-lab', { text: f.term })];
}
/** Returns Result[]. An empty array means: show nothing. */
function evaluate(facts) {
  const claims = detectPageClaims(facts.titleText, facts.bulletTexts).filter((c) => c.claim !== 'no-refined-sugar');
  const results = [];
  for (const c of claims) {
    const base = { claim: c.claim, claimPhrase: c.phrase, claimSource: c.source, rule: RULES[c.claim], check: INGREDIENT_CLAIMS.has(c.claim) ? 'ingredients' : NUTRITION_CLAIMS.has(c.claim) ? 'nutrition' : 'lab' };
    try {
      let r;
      if (INGREDIENT_CLAIMS.has(c.claim)) r = evaluateTextClaim(c, facts, base);
      else if (NUTRITION_CLAIMS.has(c.claim)) r = evaluateNutrition(c, facts, base);
      else if (CANNOT_CHECK_CLAIMS[c.claim]) r = evaluateLab(c, base);
      else continue;
      results.push(...r);
    } catch (e) {
      console.debug('[ClaimCheck] check failed', e && e.name);
      results.push(cannotCheck(base, 'read-error'));
    }
  }
  const claimRank = (r) => CLAIM_ORDER.indexOf(r.claim);
  return results.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || claimRank(a) - claimRank(b));
}
// ---- highlight ----
// Matched-word ranges for highlighting. Pure functions.

const MAX_RANGES = 50;

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function patternFor(term) {
  const t = String(term).normalize('NFKC').trim();
  if (!t) return null;
  const ins = /^ins\s*(\d{3,4}[a-z]?)$/i.exec(t);
  if (ins) {
    const n = esc(ins[1]);
    return new RegExp(String.raw`(?<![a-z\d])(?:(?:ins|e)\s*-?\s*)?${n}(?![a-z\d])`, 'gi');
  }
  return new RegExp(String.raw`(?<![a-z])${esc(t).replace(/\s+/g, String.raw`\s+`)}(?![a-z])`, 'gi');
}

/** Sorted, non-overlapping [start, end, termIndex] ranges over text.normalize('NFKC'). Longest match wins. */
function findRanges(text, terms) {
  const src = String(text || '').normalize('NFKC');
  const all = [];
  (terms || []).forEach((term, idx) => {
    const re = patternFor(term);
    if (!re) return;
    for (const m of src.matchAll(re)) {
      if (m[0].length === 0) continue;
      all.push([m.index, m.index + m[0].length, idx]);
      if (all.length > 500) break;
    }
  });
  all.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]) || a[0] - b[0]);
  const kept = [];
  for (const r of all) {
    if (kept.some((k) => r[0] < k[1] && k[0] < r[1])) continue;
    kept.push(r);
    if (kept.length >= MAX_RANGES) break;
  }
  return kept.sort((a, b) => a[0] - b[0]);
}

/** Normalised text plus ranges, ready for the UI. */
function highlightParts(text, terms) {
  const src = String(text || '').normalize('NFKC');
  const parts = [];
  let pos = 0;
  for (const [s, e] of findRanges(src, terms)) {
    if (s > pos) parts.push({ text: src.slice(pos, s) });
    parts.push({ text: src.slice(s, e), mark: true });
    pos = e;
  }
  if (pos < src.length) parts.push({ text: src.slice(pos) });
  return parts;
}

// ---- feedback-schema ----
// Feedback record schema. Records are built from in-memory state, never read back from the page DOM.

const KEY_PREFIX = 'fb:';
const MAX_RECORDS = 500;
const REASONS = {
  'ingredient-not-covered': 'The ingredient is not what the claim covers',
  'page-text-wrong': "The page's ingredients text is wrong or incomplete",
  'claim-misread': 'The claim was misread',
  other: 'Other'
};
const KNOWN_CLAIMS = ['no-added-sugar', 'no-preservatives', 'high-protein', 'protein-source', 'no-added-salt',
  'low-energy', 'energy-free', 'low-fat', 'fat-free', 'low-saturated-fat', 'saturated-fat-free', 'trans-fat-free', 'low-sugar', 'sugar-free',
  'low-sodium', 'very-low-sodium', 'sodium-free', 'fibre-source', 'high-fibre',
  'gluten-free', 'lactose-free', 'probiotic', 'low-gi', 'omega-3', 'dha', 'cholesterol'];
const KNOWN_TIERS = ['mismatch', 'note', 'info', 'cannot-check', 'none'];
const NOTE_MAX = 280;

function clean(s, n) {
  // eslint-disable-next-line no-control-regex
  return String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
}

function originAndPath(url) {
  try { const u = new URL(url); return u.origin + u.pathname; } catch { return ''; }
}

/** state = { asin, pageUrl, result, facts }, form = { reason, note }, info = { version, rulesCommit } */
function makeRecord(state, form, info) {
  const r = state.result;
  return {
    schema: 1,
    id: globalThis.crypto.randomUUID(),
    ts: new Date().toISOString(),
    asin: clean(state.asin, 10),
    pageUrl: originAndPath(state.pageUrl),
    claim: r.claim,
    claimPhrase: clean(r.claimPhrase, 60),
    tier: r.tier,
    terms: (r.terms || []).slice(0, 10).map((t) => clean(t.text, 60)),
    reason: form.reason,
    note: clean(form.note, NOTE_MAX),
    ingredientsSource: state.facts.ingredients.source || '',
    ingredientsText: clean(state.facts.ingredients.text, 1500),
    extensionVersion: clean(info.version, 20),
    rulesCommit: clean(info.rulesCommit, 40)
  };
}

/** Returns the record coerced to the schema, or null when it cannot be trusted. */
function validateRecord(obj) {
  if (!obj || typeof obj !== 'object' || obj.schema !== 1) return null;
  if (typeof obj.id !== 'string' || !obj.id) return null;
  if (typeof obj.ts !== 'string' || Number.isNaN(Date.parse(obj.ts))) return null;
  if (!KNOWN_CLAIMS.includes(obj.claim)) return null;
  if (!Object.prototype.hasOwnProperty.call(REASONS, obj.reason)) return null;
  return {
    schema: 1,
    id: clean(obj.id, 64),
    ts: obj.ts,
    asin: clean(obj.asin, 10),
    pageUrl: clean(obj.pageUrl, 200),
    claim: obj.claim,
    claimPhrase: clean(obj.claimPhrase, 60),
    tier: KNOWN_TIERS.includes(obj.tier) ? obj.tier : 'none',
    terms: Array.isArray(obj.terms) ? obj.terms.slice(0, 10).map((t) => clean(t, 60)) : [],
    reason: obj.reason,
    note: clean(obj.note, NOTE_MAX),
    ingredientsSource: clean(obj.ingredientsSource, 40),
    ingredientsText: clean(obj.ingredientsText, 1500),
    extensionVersion: clean(obj.extensionVersion, 20),
    rulesCommit: clean(obj.rulesCommit, 40)
  };
}

// ---- feedback ----
// Content-script side of feedback storage. Only chrome.storage.local is used.

function storageArea() {
  const c = globalThis.chrome;
  return c && c.storage && c.storage.local ? c.storage.local : null;
}

/** Resolves to {ok:true} or {ok:false, error}. Never throws. */
async function saveFeedback(record) {
  const area = storageArea();
  if (!area) return { ok: false, error: 'storage-unavailable' };
  try {
    const all = await area.get(null);
    const count = Object.keys(all || {}).filter((k) => k.startsWith(KEY_PREFIX)).length;
    if (count >= MAX_RECORDS) return { ok: false, error: 'full' };
    await area.set({ [KEY_PREFIX + record.id]: record });
    return { ok: true };
  } catch (e) {
    console.warn('[ClaimCheck] feedback not saved:', e && e.name);
    return { ok: false, error: 'write-failed' };
  }
}

// ---- ui ----
// Shadow DOM UI. Built with createElement and textContent only: page text is never parsed as markup.
// This module renders what evaluate() decided; it contains no tier logic.

const STRINGS = {
  title: 'ClaimCheck',
  subtitle: "Reads this page's text on your device. Nothing is sent anywhere.",
  dismiss: 'Dismiss',
  wrongFlag: 'Wrong flag?',
  save: 'Save',
  cancel: 'Cancel',
  saved: 'Saved on this device.',
  saveFailed: 'Could not save. Nothing was stored.',
  saveFull: 'Feedback store is full (500). Export and clear it in the ClaimCheck options page.',
  notePlaceholder: 'Optional note (280 characters)',
  noIngredients: 'No ingredients text on this page',
  shortened: 'Ingredients text was shortened',
  checkPhoto: 'Check the pack photo.',
  rdaNote: 'Protein reference: the regulation names no reference person. ICMR-NIN 2020 (0.83 g per kg per day) gives about 46 g for an adult woman and about 54 g for an adult man. ClaimCheck uses 46 g to decide a possible mismatch, which gives the claim the benefit of the doubt, and shows a Borderline note when a product passes at 46 g but fails at 54 g.',
  disclaimer: 'The page text does not show the statement "CONTAINS NATURALLY OCCURRING SUGARS" that Reg 6(1)(b) asks for when sugars are naturally present. It may be on the pack.',
  footer: 'Text only. Not legal advice.'
};

const REASON_TEXT = {
  'no-ingredients': 'Cannot check: no ingredients text on this page. The label may be in images. Check the pack photo.',
  'no-nutrition': 'Cannot check: nutrition not on page',
  'nutrition-basis-unclear': 'Cannot check: the value is on the page but not stated per 100 g or per 100 ml',
  'read-error': 'Cannot check: ClaimCheck could not read this page'
};
const KIND_TEXT = {
  sweetener: 'sweetener',
  'sugar-like': 'sugar-like',
  debatable: 'debatable (not counted as added sugar)',
  'acidity-regulator': 'acidity regulator in most products'
};
const SOURCE_TEXT = { 'important-information': 'Important information', 'product-description': 'Product description', 'aplus-text': 'A+ text' };
const SYMBOL = { mismatch: '!', note: 'i', info: 'i', 'cannot-check': '?', none: '\u2713' };
const MAX_TERMS_SHOWN = 6;
const ATTR_OK = /^(class|role|type|aria-[a-z-]+|data-cc-[a-z-]+|tabindex|open|for|id|name|value|maxlength|rows|checked)$/;
const ATTR_DENY = /^(on.*|href|src|srcdoc|style)$/i;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap { font: 13px/1.45 system-ui, sans-serif; color: #1a1a1a; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: min(380px, 92vw); }
button { font: inherit; cursor: pointer; }
button:focus-visible, summary:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid #0b57d0; outline-offset: 2px; }
.pill { background: #fff; color: #1a1a1a; border: 1px solid #5f6368; border-radius: 999px; padding: 5px 12px; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.pill[data-cc-top="mismatch"] { border-color: #9a3b00; border-width: 2px; }
.panel { background: #fff; border: 1px solid #5f6368; border-radius: 8px; padding: 10px 12px; box-shadow: 0 2px 10px rgba(0,0,0,.3); max-height: 70vh; overflow: auto; width: 100%; }
.panel[hidden] { display: none; }
.head { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
.head h2 { font-size: 14px; margin: 0; }
.sub { margin: 2px 0 8px; color: #404040; font-size: 12px; }
.btn { background: #f1f3f4; color: #1a1a1a; border: 1px solid #5f6368; border-radius: 4px; padding: 2px 8px; }
.btn[disabled] { opacity: .6; cursor: default; }
.block { border-top: 1px solid #c4c7c5; padding: 8px 0; }
.row { display: flex; gap: 8px; }
.sym { flex: none; width: 20px; height: 20px; border-radius: 50%; border: 1.5px solid #1a1a1a; text-align: center; font-weight: 700; line-height: 17px; font-size: 12px; }
.mismatch .sym { background: #fde7d9; border-color: #9a3b00; color: #6b2800; }
.note .sym, .info .sym { background: #e8f0fe; border-color: #0b57d0; color: #0b3d91; }
.msg { margin: 0; }
.small { font-size: 12px; color: #404040; margin: 4px 0 0; }
mark { background: #ffe08a; color: #000; padding: 0 2px; border-radius: 2px; }
details { margin-top: 6px; font-size: 12px; }
summary { cursor: pointer; }
.rule p { margin: 4px 0; }
.form { margin-top: 6px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.form textarea { width: 100%; font: inherit; }
.actions { display: flex; gap: 6px; }
.foot { border-top: 1px solid #c4c7c5; padding-top: 6px; margin-top: 6px; font-size: 12px; color: #404040; }
`;

function el(doc, tag, opts = {}) {
  const node = doc.createElement(tag);
  if (opts.cls) node.setAttribute('class', opts.cls);
  if (opts.text != null) node.textContent = String(opts.text);
  for (const [k, v] of Object.entries(opts.attrs || {})) {
    if (ATTR_DENY.test(k) || !ATTR_OK.test(k)) throw new Error('attribute not allowed: ' + k);
    node.setAttribute(k, String(v));
  }
  for (const c of opts.children || []) node.appendChild(c);
  return node;
}

/** parts: strings and {mark: string}. Builds a paragraph of text nodes and mark elements. */
function sentence(doc, parts, cls = 'msg') {
  const p = el(doc, 'p', { cls });
  for (const part of parts) {
    if (typeof part === 'string') p.appendChild(doc.createTextNode(part));
    else p.appendChild(el(doc, 'mark', { text: part.mark }));
  }
  return p;
}

function termParts(terms, withKind) {
  const shown = terms.slice(0, MAX_TERMS_SHOWN);
  const parts = [];
  shown.forEach((t, i) => {
    if (i) parts.push(', ');
    parts.push("'", { mark: t.text }, "'");
    if (withKind) parts.push(' (' + (KIND_TEXT[t.kind] || t.kind) + ')');
  });
  if (terms.length > shown.length) parts.push(` and ${terms.length - shown.length} more`);
  return parts;
}

function resultSentence(r) {
  const q = `label says '${r.claimPhrase}'`;
  const disclaimer = r.detail && r.detail.kind === 'disclaimer' ? ' ' + STRINGS.disclaimer : '';
  if (r.tier === 'mismatch' && r.detail) return [`Possible mismatch: ${q}, page shows ${r.detail.text}. ${STRINGS.checkPhoto}`];
  if (r.tier === 'mismatch') return [`Possible mismatch: ${q}, ingredients list `, ...termParts(r.terms, false), `. ${STRINGS.checkPhoto}`];
  if (r.tier === 'note' && r.terms.length) return [`Note: ${q}; ingredients also list `, ...termParts(r.terms, true), `.${disclaimer} ${STRINGS.checkPhoto}`];
  if (r.tier === 'note') return [`Note: ${q}.${disclaimer || ' ' + r.detail.text + '.'} ${STRINGS.checkPhoto}`];
  if (r.tier === 'info') return [`Info: ${q}. ${r.terms.map((t) => t.text).join('. ')}.`];
  if (r.tier === 'cannot-check') {
    if (r.reason === 'rule-note' || r.reason === 'needs-lab') return [r.detail.text + '.'];
    return [REASON_TEXT[r.reason] || REASON_TEXT['read-error']];
  }
  if (r.check === 'nutrition') return [`No conflict found: ${q}. The nutrition values on the page meet the limit. Text only; the pack photo is the reference.`];
  return [`No conflict found: ${q}. No matching ingredient in the page text. Text only; the pack photo is the reference.`];
}
function pillText(results) {
  const n = (t) => results.filter((r) => r.tier === t).length;
  if (n('mismatch')) return `ClaimCheck: possible mismatch (${n('mismatch')})`;
  if (n('note')) return `ClaimCheck: note (${n('note')})`;
  if (n('info')) return `ClaimCheck: info (${n('info')})`;
  if (n('cannot-check')) return 'ClaimCheck: cannot check';
  return 'ClaimCheck: no conflict found in text';
}
function buildForm(doc, ctx, state, onDone, uid) {
  let chosen = null;
  const form = el(doc, 'div', { cls: 'form', attrs: { role: 'group', 'aria-label': 'Wrong flag feedback' } });
  const status = el(doc, 'p', { cls: 'small', attrs: { role: 'status' } });
  const save = el(doc, 'button', { cls: 'btn', text: STRINGS.save, attrs: { type: 'button' } });
  save.disabled = true;
  for (const [key, label] of Object.entries(REASONS)) {
    const id = `cc-r-${uid}-${key}`;
    const input = el(doc, 'input', { attrs: { type: 'radio', name: 'reason-' + uid, id, value: key } });
    input.addEventListener('change', () => { chosen = key; save.disabled = false; });
    form.appendChild(el(doc, 'label', { attrs: { for: id }, children: [input, doc.createTextNode(' ' + label)] }));
  }
  const note = el(doc, 'textarea', { attrs: { maxlength: 280, rows: 2, 'aria-label': STRINGS.notePlaceholder } });
  note.setAttribute('placeholder', STRINGS.notePlaceholder);
  const cancel = el(doc, 'button', { cls: 'btn', text: STRINGS.cancel, attrs: { type: 'button' } });
  cancel.addEventListener('click', () => onDone(null));
  save.addEventListener('click', async () => {
    if (!chosen) return;
    save.disabled = true;
    const record = makeRecord(state, { reason: chosen, note: note.value }, ctx.info);
    const res = await (ctx.save || saveFeedback)(record);
    if (res && res.ok) { onDone(STRINGS.saved); return; }
    status.textContent = res && res.error === 'full' ? STRINGS.saveFull : STRINGS.saveFailed;
    save.disabled = false;
  });
  form.appendChild(note);
  form.appendChild(el(doc, 'div', { cls: 'actions', children: [save, cancel] }));
  form.appendChild(status);
  return form;
}

function ruleDetails(doc, rule) {
  const d = el(doc, 'details', { cls: 'rule' });
  d.appendChild(el(doc, 'summary', { text: 'Rule used: ' + rule.title }));
  d.appendChild(el(doc, 'p', { text: rule.text }));
  d.appendChild(el(doc, 'p', { text: rule.citation }));
  if (rule.id === 'R-PROTEIN' || rule.id === 'R-PROTEIN-SOURCE') d.appendChild(el(doc, 'p', { text: STRINGS.rdaNote }));
  return d;
}

function buildBlock(doc, r, ctx, facts, uid, withRule) {
  const block = el(doc, 'div', { cls: 'block ' + r.tier });
  const row = el(doc, 'div', { cls: 'row' });
  row.appendChild(el(doc, 'span', { cls: 'sym', text: SYMBOL[r.tier], attrs: { 'aria-hidden': 'true' } }));
  const body = el(doc, 'div');
  body.appendChild(sentence(doc, resultSentence(r)));
  if (r.tier === 'cannot-check') body.appendChild(el(doc, 'p', { cls: 'small', text: `Claim: '${r.claimPhrase}'` }));
  row.appendChild(body);
  block.appendChild(row);
  if (r.tier === 'mismatch' || r.tier === 'note') {
    const slot = el(doc, 'div');
    const btn = el(doc, 'button', { cls: 'btn', text: STRINGS.wrongFlag, attrs: { type: 'button' } });
    btn.addEventListener('click', () => {
      btn.hidden = true;
      const state = { asin: facts.asin, pageUrl: ctx.pageUrl, result: r, facts };
      slot.appendChild(buildForm(doc, ctx, state, (msg) => {
        slot.replaceChildren();
        if (msg) slot.appendChild(el(doc, 'p', { cls: 'small', text: msg, attrs: { role: 'status' } }));
        else { btn.hidden = false; slot.appendChild(btn); }
      }, uid));
    });
    slot.appendChild(btn);
    body.appendChild(slot);
  }
  if (withRule) body.appendChild(ruleDetails(doc, r.rule));
  return block;
}

function buildIngredients(doc, facts, results) {
  const d = el(doc, 'details');
  const src = facts.ingredients.source;
  if (!src) {
    d.appendChild(el(doc, 'summary', { text: 'Ingredients text read from this page' }));
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.noIngredients }));
  } else {
    d.appendChild(el(doc, 'summary', { text: `Ingredients text read from this page (source: ${SOURCE_TEXT[src]})` }));
    const terms = [];
    for (const r of results) for (const t of r.terms || []) { const w = t.mark || (r.tier === 'info' ? '' : t.text); if (w) terms.push(w); }
    const p = el(doc, 'p', { cls: 'small' });
    for (const part of highlightParts(facts.ingredients.text, terms)) {
      p.appendChild(part.mark ? el(doc, 'mark', { text: part.text }) : doc.createTextNode(part.text));
    }
    d.appendChild(p);
    if (facts.ingredients.truncated) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.shortened }));
  }
  const m = facts.meta || {};
  const bits = [];
  if (m.manufacturer) bits.push('Manufacturer: ' + m.manufacturer);
  if (m.genericName) bits.push('Generic name: ' + m.genericName);
  if (bits.length) d.appendChild(el(doc, 'p', { cls: 'small', text: bits.join(', ') }));
  return d;
}

function applyStyles(doc, shadow) {
  const win = doc.defaultView || globalThis;
  try {
    if (typeof win.CSSStyleSheet === 'function' && 'replaceSync' in win.CSSStyleSheet.prototype && 'adoptedStyleSheets' in shadow) {
      const sheet = new win.CSSStyleSheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
      return;
    }
  } catch (e) { /* fall through to a style element */ }
  shadow.appendChild(el(doc, 'style', { text: CSS }));
}

/** ctx = { info: {version, rulesCommit}, pageUrl, save? }. Returns the host element (already attached). */
function renderBadge(doc, results, facts, ctx) {
  for (const old of doc.querySelectorAll('[data-claimcheck="host"]')) old.remove();
  const host = doc.createElement('div');
  host.setAttribute('data-claimcheck', 'host');
  // `all: initial` must come first so it does not reset the position properties after it.
  for (const [k, v] of [['all', 'initial'], ['position', 'fixed'], ['right', '16px'], ['bottom', '16px'], ['z-index', '2147483000']]) {
    host.style.setProperty(k, v);
  }
  const shadow = host.attachShadow({ mode: 'open' });
  applyStyles(doc, shadow);

  const wrap = el(doc, 'div', { cls: 'wrap' });
  const panel = el(doc, 'div', { cls: 'panel', attrs: { role: 'region', 'aria-label': 'ClaimCheck results' } });
  panel.hidden = true;
  const top = ['mismatch', 'note', 'info', 'cannot-check', 'none'].find((t) => results.some((r) => r.tier === t));
  const pill = el(doc, 'button', { cls: 'pill', text: pillText(results), attrs: { type: 'button', 'aria-expanded': 'false', 'data-cc-top': top } });
  const setOpen = (open) => { panel.hidden = !open; pill.setAttribute('aria-expanded', String(open)); };
  pill.addEventListener('click', () => setOpen(panel.hidden));
  shadow.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { setOpen(false); pill.focus(); } });

  const dismiss = el(doc, 'button', { cls: 'btn', text: STRINGS.dismiss, attrs: { type: 'button' } });
  dismiss.addEventListener('click', () => host.remove());
  panel.appendChild(el(doc, 'div', { cls: 'head', children: [el(doc, 'h2', { text: STRINGS.title }), dismiss] }));
  panel.appendChild(el(doc, 'p', { cls: 'sub', text: STRINGS.subtitle }));
  const ruled = new Set();
  results.forEach((r, i) => {
    const withRule = !ruled.has(r.claim);
    ruled.add(r.claim);
    panel.appendChild(buildBlock(doc, r, ctx, facts, i, withRule));
  });
  panel.appendChild(buildIngredients(doc, facts, results));
  const commit = String((ctx.info && ctx.info.rulesCommit) || '').slice(0, 7);
  panel.appendChild(el(doc, 'p', { cls: 'foot', text: `${STRINGS.footer} Rules: off-claims ${commit}.` }));

  wrap.appendChild(panel);
  wrap.appendChild(pill);
  shadow.appendChild(wrap);
  doc.body.appendChild(host);
  return host;
}

// ---- content ----
// Entry point of the content script. Runs once per page load on Amazon.in product pages.

const PRODUCT_PATH_RE = /^\/(?:[^/]+\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/;
const BLOCKED_SEGMENTS = new Set(['cart', 'checkout', 'buy', 'signin', 'your-account', 'css', 'ap']);
const RETRY_DELAYS_MS = [1000, 2500, 5000];

let started = false;

/** Second check after the manifest match patterns: product pages only. */
function isProductPage(hostname, pathname) {
  if (hostname !== 'www.amazon.in') return false;
  if (!PRODUCT_PATH_RE.test(pathname)) return false;
  return !pathname.split('/').some((seg) => BLOCKED_SEGMENTS.has(seg));
}

function runOnce(info, attemptNo) {
  let facts;
  let results;
  try {
    facts = readPage(document, location.pathname);
    results = evaluate(facts);
  } catch (e) {
    console.debug('[ClaimCheck] read failed', e && e.name);
    return;
  }
  if (results.length) {
    try {
      renderBadge(document, results, facts, { info, pageUrl: location.href });
    } catch (e) {
      console.debug('[ClaimCheck] render failed', e && e.name);
    }
    return;
  }
  const incomplete = !facts.hasTitle || !facts.ingredients.source;
  if (incomplete && attemptNo < RETRY_DELAYS_MS.length) {
    setTimeout(() => runOnce(info, attemptNo + 1), RETRY_DELAYS_MS[attemptNo]);
  }
}

function main(info) {
  if (started) return;
  if (!isProductPage(location.hostname, location.pathname)) return;
  started = true;
  if (!document.body) {
    setTimeout(() => runOnce(info, 0), 500);
    return;
  }
  runOnce(info, 0);
}

main(BUILD_INFO);
})();
