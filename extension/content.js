(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.3.5","rulesCommit":"5eadd263ff581034a6392aa655d5a4e1b9baa108","rulesSha256":"c2c05b103f714fbc5087ffb41587c733335f0fb845e43849c9bb71c93cdc5931"});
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
const TIERS = ['added-sugar', 'sugar-like', 'preservative', 'animal-derived', 'composite-natural', 'synthetic-ingredient', 'barred-phrase', 'compound-pure', 'added-salt', 'salty-ingredient', 'salt-substitute', 'above-threshold', 'below-threshold', 'debatable'];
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
  ['cholesterol', String.raw`(?:\b${FREE_PRE}\s+cholesterol\b|\bcholesterol[\s-]*free\b|\blow\s+cholesterol\b)`],
  // claim families: vegan, natural, pure, fresh, provenance words, organic. "non vegan" and "non organic" are not claims.
  ['vegan', String.raw`(?<!\bnon\s)(?<!\bnot\s)\bvegan\b(?!\s+(?:society|leather))`],
  ['natural', String.raw`\bnatur(?:al|ally)\b|\bnature's\s+way\b`], ['pure', String.raw`\bpure\b(?!\s+veg\b)`], ['fresh', String.raw`\bfresh(?:ly)?\b`],
  ['provenance-words', String.raw`\b(?:traditional|original|authentic|genuine|real)\b`],
  ['organic', String.raw`(?<!\bnon\s)(?<!\bnot\s)\borganic\b|\bjaivik\s+bharat\b`]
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
function countIngredients(clean) {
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
function brandOnlyUse(wordRe, brand, texts) {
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
const VEGAN_ANIMAL = Object.freeze([
  ['milk', /\b(?:butter\s*milk|milk)\b/g, []], ['whey', /\bwhey\b/g, []], ['casein', /\bcasein(?:ate)?s?\b/g, []], ['lactose', /\blactose\b/g, []],
  ['butter', /\bbutter\b/g, []], ['ghee', /\bghee\b/g, []], ['cream', /\bcream\b/g, []], ['cheese', /\bcheese\b/g, []],
  ['curd or yogurt', /\b(?:curd|dahi|yogh?urt)s?\b/g, []], ['paneer', /\bpaneer\b/g, []], ['khoa (mawa)', /\b(?:khoa|khoya|mawa)\b/g, []],
  ['egg', /\b(?:eggs?|albumin|albumen)\b/g, []], ['honey', /\bhoney\b/g, []], ['beeswax', /\bbees\s*wax\b/g, [901]],
  ['gelatin', /\bgelatin(?:e)?\b/g, [441]], ['collagen', /\bcollagen\b/g, []], ['fish', /\b(?:fish|anchov(?:y|ies)|isinglass)\b/g, []],
  ['meat', /\b(?:meat|chicken|beef|pork|mutton|lamb|bacon)\b/g, []], ['animal fat (lard, tallow, suet)', /\b(?:lard|tallow|suet)\b/g, []],
  ['shellac', /\bshellac\b/g, [904]], ['carmine (cochineal)', /\b(?:carmine|cochineal)\b/g, [120]], ['lanolin', /\blanolin\b/g, []]
]);
/** Plant items that contain an animal word. Blanked before matching (benefit of the doubt). Each entry has an example used by the tests. */
const VEGAN_PLANT_EXCLUSIONS = Object.freeze([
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
const VEGAN_AMBIGUOUS = Object.freeze([
  ['mono- and diglycerides (INS 471, 472a-e)', /\bmono[\s-]*(?:and|&)?[\s-]*diglycerides?\b|\bdiglycerides?\b/g, [471, 472]],
  ['L-cysteine (INS 920)', /\bl[\s-]*cysteine\b/g, [920]],
  ['flavour', /\b(?:natural\s+|nature[\s-]identical\s+|artificial\s+)?flavou?r(?:ing)?s?\b/g, []]
]);
const VEGAN_D3 = /\b(?:vitamin\s+d3|cholecalciferol)\b/;
const VEGAN_ALLERGEN_ANIMAL = /\b(?:milk|eggs?|fish|crustaceans?|shellfish|molluscs?)\b/;
const ADVISORY_RE = new RegExp(String.raw`\bmay\s+contains?\s*:?\s*${ALLERGEN_LIST}`, 'g');
const DECLARATION_RE = new RegExp(String.raw`(?<!may\s)\ballergen(?:s|\s+information|\s+advice)?\s*[:\-]?\s*contains?\s*:?\s*(${ALLERGEN_LIST})`, 'g');
/** "may contain ..." advisories in raw ingredient text (cleanIngredients removes them, so they are read from the raw text). */
function allergenAdvisories(raw) {
  if (typeof raw !== 'string') return [];
  const t = raw.normalize('NFKC').toLowerCase();
  return [...new Set([...t.matchAll(ADVISORY_RE)].map((m) => m[0].replace(/\s+/g, ' ').trim()).filter((s) => VEGAN_ALLERGEN_ANIMAL.test(s)))];
}
/** Animal-derived terms in an ingredient text (display names). Plant exclusions are applied first. */
function veganAnimalTerms(rawIngredients) {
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
function checkVegan(p) {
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
const NATURAL_PHRASE_RE = /\b(?:(?:made\s+(?:from|with|using)\s+)?(?:100\s*%\s*|all\s+)?natur(?:al|ally)\b(?:\s+[a-z-]+)?|nature['\u2019]s\s+way\b)/i;
const QUALIFIER_RE = /\bnatural\s+(?:flavou?rs?|flavou?rings?|colou?rs?|colou?rings?|sweeteners?|source|sources|extracts?|preservatives?|antioxidants?|essences?|occurring)\b/;
/** Classifies a phrase containing "natural": barred | made-from | conditional | skip | qualifier | bare. */
function naturalKind(phrase) {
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
function checkNatural(p) {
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
const PURE_PHRASE_RE = /\bmade\s+with\s+pure\s+ingredients\b|\b(?:(?:with|and|using|from|in|of)\s+)?pure\b(?![\s-]+veg\b)(?:\s+[a-z-]+)?/i;
/** "Pure" claim (Schedule V item 3): compound food called pure is an apparent inconsistency. */
function checkPure(p) {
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
const FRESH_PHRASE_RE = /\bfresh(?:ly)?\b/i;
const PROCESSED_RE = /\b(?:frozen|canned|dried|dehydrated|preserved|uht|pasteuri[sz]ed|packaged)\b/;
/** "Fresh" claim (Schedule V item 2): a note at most, because "frozen from fresh" is allowed and processing cannot be read from text. */
function checkFresh(p) {
  if (isBrandOnly(p, FRESH_PHRASE_RE)) return [brandFinding()];
  const clean = cleanIngredients(p.ingredients_text);
  const n = countIngredients(clean);
  if (!n) return [noIngredients('Schedule V item 2')];
  if (n < 2 && !PROCESSED_RE.test(clean)) return [];
  return [{ term: '"Fresh" may be used only on products not processed beyond washing, peeling, chilling, trimming, cutting or irradiation up to 1 kGy ("frozen from fresh" is allowed). The ingredient list suggests some processing, so check the pack', tier: 'note', clause: 'Schedule V item 2(a)', excerpt: '', kind: 'fresh' }];
}
const PROVENANCE_PHRASE_RE = /\b(?:traditional|original|authentic|genuine|real)\b/i;
const PROVENANCE_ITEM = { authentic: 4, genuine: 4, real: 4, traditional: 5, original: 6 };
const PROVENANCE_WHY = {
  authentic: 'needs a label explanation of why the quality is tangibly justified', genuine: 'needs a label explanation of why the quality is tangibly justified', real: 'needs a label explanation of why the quality is tangibly justified',
  traditional: 'needs a recipe or method that has existed for thirty years', original: 'needs a traceable formulation that has stayed essentially unchanged'
};
/** Traditional, original, authentic, genuine, real: never checkable from text. */
function checkProvenance(p) {
  const phrase = phraseFor(p, PROVENANCE_PHRASE_RE);
  const m = PROVENANCE_PHRASE_RE.exec(phrase);
  const word = m ? m[0].toLowerCase() : '';
  if (!word) return [];
  if (isBrandOnly(p, new RegExp('\\b' + word + '\\b'))) return [brandFinding()];
  return [{ term: `${NOT_CHECKABLE}: "${word}" ${PROVENANCE_WHY[word]}`, tier: 'cannot-check', clause: `Schedule V item ${PROVENANCE_ITEM[word]}`, excerpt: '', kind: 'provenance' }];
}
// -- organic: always cannot-check, never a flag
const ORGANIC_MARK_RE = /\bjaivik\s+bharat\b|\bindia\s+organic\b|\bpgs\b/i;
const ORGANIC_NOTE = `${NOT_CHECKABLE}: organic status rests on certification under NPOP or PGS-India (Reg 4(1)) and a label that states the organic status accurately (Reg 5(1)); small producers selling directly to the buyer are exempt (Reg 4(2))`;
/** Organic claim: always "cannot check". A mark found by OCR in `ocr_text` is reported in `mark`; it never changes the tier. */
function checkOrganic(p) {
  const m = typeof (p && p.ocr_text) === 'string' ? ORGANIC_MARK_RE.exec(p.ocr_text.normalize('NFKC')) : null;
  return [{ term: ORGANIC_NOTE, tier: 'cannot-check', clause: 'Reg 4(1), 4(2), 5(1)', excerpt: '', kind: 'organic', ...(m ? { mark: m[0] } : {}) }];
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
    const cell = tag === 'TD' || tag === 'TH';
    if (block) parts.push('\n');
    else if (cell) parts.push(' ');
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
    if (block) parts.push('\n');
    else if (cell) parts.push(' ');
  };
  walk(el);
  return normalizeText(parts.join(''));
}

// ---- urls ----
// Amazon.in product URL recognition. One place decides which URLs are product pages and what their ASIN is.
// The manifest match and exclude patterns are kept consistent with this by tests/manifest.test.mjs.
const HOSTS = new Set(['www.amazon.in', 'amazon.in', 'm.amazon.in']);
const ASIN = '([A-Z0-9]{10})';
const PATH_FORMS = [
  new RegExp(`^/(?:[^/]+/)?dp/${ASIN}(?:/|$)`),
  new RegExp(`^/(?:[^/]+/)?product/${ASIN}(?:/|$)`),
  new RegExp(`^/gp/product/${ASIN}(?:/|$)`),
  new RegExp(`^/gp/aw/d/${ASIN}(?:/|$)`),
  new RegExp(`^/gp/aw/dp/${ASIN}(?:/|$)`),
  new RegExp(`^/exec/obidos/ASIN/${ASIN}(?:/|$)`),
  new RegExp(`^/o/${ASIN}(?:/|$)`)
];
const QUERY_PATHS = ['/dp', '/gp/product', '/product', '/gp/aw/d'];
// Leading path prefixes that are never product pages. A prefix matches the whole path or a path below it.
const BLOCKED_PREFIXES = [
  '/gp/cart', '/cart', '/gp/buy', '/checkout', '/ap', '/gp/css', '/gp/your-account', '/your-account',
  '/gp/registry/wishlist', '/hz/wishlist', '/wishlist', '/s', '/gp/goldbox', '/deals', '/gp/bestsellers',
  '/product-reviews', '/gp/aw/c', '/gp/aw/ya', '/gp/aw/o'
];
const underPrefix = (path, prefix) => path === prefix || path.startsWith(prefix + '/');
function blocked(pathname) {
  if (BLOCKED_PREFIXES.some((p) => underPrefix(pathname, p))) return true;
  return /^\/.+\/checkout\//.test(pathname);
}
/** Returns the 10-character ASIN of a product URL, or null when the URL is not a product page. */
function asinFromUrl(hostname, pathname, search) {
  if (!HOSTS.has(hostname) || typeof pathname !== 'string' || !pathname.startsWith('/')) return null;
  if (blocked(pathname)) return null;
  for (const rx of PATH_FORMS) {
    const m = rx.exec(pathname);
    if (m) return m[1];
  }
  if (QUERY_PATHS.some((p) => underPrefix(pathname, p))) {
    const q = new URLSearchParams(search || '');
    for (const [k, v] of q) if (k.toLowerCase() === 'asin' && /^[A-Z0-9]{10}$/.test(v)) return v;
  }
  return null;
}
function isProductPage(hostname, pathname, search) {
  return asinFromUrl(hostname, pathname, search) !== null;
}

// ---- image-allow ----
// Allowlist for image URLs the extension may download. Used by the page reader, the service worker and the offscreen page.
const IMAGE_URL_RE = /^https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9%._+,\-]+\.(?:jpg|jpeg|png|webp)$/;
function isAllowedImageUrl(u) {
  return typeof u === 'string' && u.length <= 300 && IMAGE_URL_RE.test(u);
}
const SIZE_TOKEN_RE = /\._([A-Za-z0-9_,]+)_\.(jpg|jpeg|png|webp)$/;
/**
 * The largest useful variant of a gallery image URL: any size token (._SL1000_., ._SX679_., ._AC_SY300_SX300_.) becomes ._SL1500_.
 * An ._SL1500_. or ._AC_SL1500_. token is kept as it is. The server never enlarges past the original, so this is the original
 * size for images up to 1500 px, and the OCR pass works at 1500 px at most anyway. A URL with no size token is left unchanged.
 */
function largestImageUrl(u) {
  if (typeof u !== 'string') return u;
  const m = SIZE_TOKEN_RE.exec(u);
  if (!m || /^(?:AC_)?SL1500$/.test(m[1])) return u;
  return u.slice(0, m.index) + '._SL1500_.' + m[2];
}

// ---- ocr-config ----
// Tunable OCR parameters (set from the 0.2.0 benchmark). Every OCR cap, size and model choice lives here; no literals elsewhere.
// Pass 1 scans gallery images with the fast model. One job looks for the ingredients list, the nutrition table and the
// Reg 6(1)(b) statement together, and stops when everything it was asked for is found or the caps are hit.
// Retry (pass 3): when an image still lacks something wanted and its text is small or read with low confidence, it is read once
// more, cropped to Tesseract's largest text block and enlarged. Pass 2 re-reads the ingredients image at a larger size,
// only when pass 1 was not confident.
const OCR_CONFIG = Object.freeze({
  maxImages: 6,
  scanOrder: Object.freeze([1, 2, 3, 4, 5, 0]),
  totalMs: 20000,
  perImageMs: 10000,
  maxImageBytes: 6000000,
  pass1: Object.freeze({ model: 'fast', maxLongSidePx: 1500, upscale: false }),
  pass2: Object.freeze({ model: 'fast', maxLongSidePx: 2000, upscale: true, onlyBelowConfidence: 60 }),
  retry: Object.freeze({ belowWordHeightPx: 14, belowConfidence: 60, targetWordHeightPx: 28, minScale: 2, maxScale: 3, maxLongSidePx: 3000, padPx: 12 }),
  refine: true,
  idleTerminateMs: 60000,
  idleCloseMs: 65000,
  negativeClaimMinConfidence: 70,
  nutritionMinConfidence: 70,
  cacheTtlDays: 30
});

// ---- units ----
// Whole-unit reading of page text. Pure functions, no DOM.
// A claim word can sit inside a larger unit ("palm sugar free", "sugar crash", "Pack of 100g"). These helpers find those units
// so claim detection and nutrition parsing read the whole unit, not the part. Ported from ListingCheck 0.3.2 (same idea, ClaimCheck's own term lists).
const NAMED_SUGAR_RE = /(?<![a-z])(?:palm|palmyra|coconut|cane|jaggery|date|brown|raw|beet|maple|icing|castor|coco|khandsari)\s+sugars?(?![a-z])/gi;
const SUGAR_COMPOUND_RE = /(?<![a-z])sugar[\s-]?(?:cane|alcohols?|crash|rush|spike|cravings?|cubes?|beet|apple|bowl|coat(?:ed|ing)|infused|syrup)(?![a-z])/gi;
const QTY = String.raw`\d+(?:\.\d+)?\s*(?:gms?|g|kg|ml|l)(?![a-z0-9])`;
const PACK_BEFORE_RE = new RegExp(String.raw`(?<![a-z])(?:pack\s+of|net\s+(?:wt|weight|qty|quantity|content)|weight|wt|(?<!serving\s)size|qty|quantity)\s*[:\-]?\s*(?:\d+\s*[x\u00d7]\s*)?${QTY}`, 'gi');
const PACK_AFTER_RE = new RegExp(String.raw`(?<![a-z0-9.])${QTY}\s*(?:pack|pouch|packet|jar|box|bottle|each|sachets?|tub|bag)(?![a-z])`, 'gi');
const PACK_MULTI_RE = /(?<![a-z0-9.])\d+\s*[x\u00d7]\s*\d+(?:\.\d+)?\s*(?:gms?|g|kg|ml|l)(?![a-z0-9])/gi;
const KIND_RES = [['named-sugar', NAMED_SUGAR_RE], ['sugar-compound', SUGAR_COMPOUND_RE], ['pack-size', PACK_BEFORE_RE], ['pack-size', PACK_AFTER_RE], ['pack-size', PACK_MULTI_RE]];
/** Whole units found in text: [{kind, start, end, text}] sorted by start. Kinds: named-sugar, sugar-compound, pack-size. */
function unitsIn(text) {
  const s = String(text || '');
  const out = [];
  for (const [kind, rx] of KIND_RES) {
    for (const m of s.matchAll(rx)) out.push({ kind, start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  return out.sort((a, b) => a.start - b.start);
}
/** True when [start, end) overlaps (partly or wholly) a unit of one of the kinds. */
function overlapsUnit(text, start, end, kinds) {
  return unitsIn(text).some((u) => kinds.includes(u.kind) && u.start < end && u.end > start);
}
/** True when the characters just before start and just after end are not letters or digits. */
function isWholeWord(text, start, end) {
  const s = String(text || '');
  const alnum = /[\p{L}\p{N}]/u;
  return !(start > 0 && alnum.test(s[start - 1])) && !(end < s.length && alnum.test(s[end]));
}
/** The text with every pack-size unit replaced by spaces of the same length (offsets stay the same). */
function withoutPackSizes(text) {
  let s = String(text || '');
  for (const u of unitsIn(s)) if (u.kind === 'pack-size') s = s.slice(0, u.start) + ' '.repeat(u.end - u.start) + s.slice(u.end);
  return s;
}
// ---- claims ----
// Claim detection from the title and feature bullets. Pure functions.
// Synonyms follow FSS Advertising and Claims Regs 2018 (Version IV, 14.12.2022) Schedule II:
// Free = zero, no, without, negligible; Low = little, few, lite, light; High = rich; Source = source, provides, contains.
// 0.3.5: claim words are read as whole units (src/units.mjs), range and counterpart mentions are skipped, and a brand name is not a claim.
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
  ['cholesterol', [re(String.raw`\b${NM_FREE}[\s-]+cholesterol\b|\bcholesterol[\s-]*free\b|\blow[\s-]+(?:in\s+)?cholesterol\b`)]],
  // Claim families (0.3.0). "Vegetarian" never matches. "Plant-based" counts as a vegan claim only as a standalone word (not "plant-based protein").
  ['vegan', [/\b(?:100\s*%\s*)?vegan\b(?![\s-]+(?:society|leather))/i, /\bplant[\s-]*based\b(?![\s-]+(?:proteins?|fib(?:re|er)s?|ingredients?|sweeteners?|flavou?rs?|oils?|fats?|source|extracts?))/i]],
  // the phrase keeps one word after "natural" so the shared rules can tell "natural sweetener", "natural goodness" and "made from natural ingredients" apart
  ['natural', [/\b(?:made\s+(?:from|with|using)\s+)?(?:100\s*%\s*|all\s+)?natur(?:al|ally)\b(?:\s+(?!(?:and|or|for|with|of|in|to|the|a)\b)[a-z-]+)?|\bnature['\u2019]s\s+way\b/i]],
  ['pure', [/\bmade\s+with\s+pure\s+ingredients\b|\b(?:(?:with|and|using|from|in|of)\s+)?pure\b(?![\s-]+veg\b)(?:\s+(?!(?:and|or|for|with|of|in|to|the|a)\b)[a-z-]+)?/i]],
  ['fresh', [/\bfresh(?:ly)?\b/i]],
  ['provenance-words', [/\b(?:traditional|original|authentic|genuine|real)\b/i]],
  ['organic', [/\b(?:certified\s+)?organic\b|\bjaivik\s+bharat\b/i]]
];
const FAMILY_CLAIM_IDS = ['vegan', 'natural', 'pure', 'fresh', 'provenance-words', 'organic'];
const CLAIM_IDS = PATTERNS.map(([id]) => id);
const NEGATION_RE = /\b(?:not|isn['\u2019]t|aren['\u2019]t|never)\b/i;
// "non-vegan", "non organic", "un-natural": the prefix sits right before the claim word (claim families only)
const PREFIX_NEGATION_RE = /\b(?:non|un)[\s-]*$/i;
const COMPARISON_RE = /\b(?:unlike|compared\s+(?:to|with)|than|versus|vs\.?|instead\s+of|as\s+opposed\s+to|other\s+brands?|regular|ordinary|alternative\s+to|substitute\s+for|replaces?|similar\s+to|just\s+like|tastes?\s+like)\b/i;
// A clause that lists a range of products or flavours is not a claim about this product ("choose from ... varieties", "our range").
const RANGE_CUE_RE = /\b(?:varieties|assorted|assortment|flavou?rs?\s+(?:include|like|such\s+as)|choose\s+(?:from|your)|pick\s+(?:from|your)|select\s+(?:from|your)|our\s+range|range\s+(?:of|includes?)|other\s+(?:flavou?rs?|varieties|variants))\b/i;
// "sugar free or regular", "sugar free / regular": the claim is named next to its counterpart, so it describes a choice, not this product.
const COUNTERPART_AFTER_RE = /^\s*(?:[,/&]|and|or|vs\.?)\s*(?:regular|normal|standard|classic|plain|sweetened)\b/i;
const SUGAR_GROUP = new Set(['sugar-free', 'low-sugar', 'no-added-sugar']);
const DISCLAIMER_RE = /\b(?:disclaimer|may\s+contain|actual\s+product|images?\s+(?:shown|for\s+illustration)|we\s+strive|also\s+available|available\s+in|variants?)\b/i;
const HEALTH_RE = /\b(?:help(?:s|ing)?|maintain|support|promote|manage|reduc(?:e|es|ing)|lower(?:s|ing)?|control)\b/i;
const HEALTH_GUARDED = new Set(['cholesterol', 'low-energy', 'low-fat', 'low-saturated-fat', 'low-sugar', 'low-sodium', 'very-low-sodium', 'low-gi']);
const NEGATION_WINDOW = 20;
const HEALTH_WINDOW = 25;
const PHRASE_MAX = 60;
const PRIORITY_STATED = new Set(['title', 'bullets', 'details']);
function clauses(text) {
  return String(text || '').normalize('NFKC').split(/(?<=[.;!?\n|\u2022])(?!\d)/).map((c) => c.trim()).filter(Boolean);
}
function findInClause(claim, clause, patterns) {
  if (clause.endsWith('?') || DISCLAIMER_RE.test(clause) || RANGE_CUE_RE.test(clause)) return null;
  const family = FAMILY_CLAIM_IDS.includes(claim);
  for (const rx of patterns) {
    const g = new RegExp(rx.source, rx.flags.replace('g', '') + 'g');
    for (const m of clause.matchAll(g)) {
      const end = m.index + m[0].length;
      if (!isWholeWord(clause, m.index, end)) continue;
      if (!family && SUGAR_GROUP.has(claim) && overlapsUnit(clause, m.index, end, ['named-sugar', 'sugar-compound'])) continue;
      if (!family && COUNTERPART_AFTER_RE.test(clause.slice(end))) continue;
      const before = clause.slice(0, m.index);
      if (NEGATION_RE.test(before.slice(-NEGATION_WINDOW)) || COMPARISON_RE.test(before)) continue;
      if (family && PREFIX_NEGATION_RE.test(before)) continue;
      if (HEALTH_GUARDED.has(claim) && HEALTH_RE.test(before.slice(-HEALTH_WINDOW))) continue;
      return m[0].slice(0, PHRASE_MAX);
    }
  }
  return null;
}
/**
 * sources: [{label, kind, text}] in priority order. One entry per claim:
 * { claim, phrase, sources: [labels], confidence: 'stated-on-page' | 'stated-in-description' | 'from-image' }.
 */
function detectClaimsFromSources(sources, opts = {}) {
  const brand = String((opts && opts.brand) || '').trim();
  const brandRe = brand.length >= 3 ? new RegExp('(?<![\\p{L}\\p{N}])' + brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + '(?![\\p{L}\\p{N}])', 'iu') : null;
  // the first whole-word use of the brand in a source is a name, not a claim (claim families are left alone)
  const maskBrand = (t) => (brandRe ? t.replace(brandRe, (m) => ' '.repeat(m.length)) : t);
  const prepared = (sources || []).filter((s) => s && typeof s.text === 'string' && s.text).map((s) => ({ ...s, parts: clauses(s.text), brandParts: brandRe ? clauses(maskBrand(s.text)) : null }));
  const out = [];
  for (const [claim, patterns] of PATTERNS) {
    let phrase = null;
    const labels = [];
    const kinds = [];
    for (const s of prepared) {
      let hit = null;
      for (const c of (FAMILY_CLAIM_IDS.includes(claim) || !s.brandParts ? s.parts : s.brandParts)) { hit = findInClause(claim, c, patterns); if (hit) break; }
      if (!hit) continue;
      // a plain "vegan" wins over "plant-based" found earlier (plant-based is capped at a note)
      if (!phrase || (claim === 'vegan' && /^plant/i.test(phrase) && !/^plant/i.test(hit))) phrase = hit;
      if (!labels.includes(s.label)) labels.push(s.label);
      kinds.push(s.kind);
    }
    if (!phrase) continue;
    const confidence = kinds.some((k) => PRIORITY_STATED.has(k)) ? 'stated-on-page' : kinds.some((k) => k !== 'ocr') ? 'stated-in-description' : 'from-image';
    out.push({ claim, phrase, sources: labels, confidence });
  }
  return out;
}
/** One entry per claim from the title and bullets. Kept for callers that only have those two. */
function detectPageClaims(titleText, bulletTexts) {
  const sources = [{ label: 'title', kind: 'title', text: titleText }];
  (bulletTexts || []).forEach((b, i) => sources.push({ label: 'bullet ' + (i + 1), kind: 'bullets', text: b }));
  return detectClaimsFromSources(sources).map((c) => ({ claim: c.claim, phrase: c.phrase, source: c.sources[0] }));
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
const CHOLESTEROL_RE = /\bcholesterol\s*[:\-]?\s*(\d{1,4}(?:\.\d{1,3})?)\s*(mg|g)\b/gi;
function basisOf(text, m) {
  // a pack size ("Pack of 100g", "Net weight 100g") is not a per-100 or per-serving statement
  const win = withoutPackSizes(text).slice(Math.max(0, m.index - 250), m.index + m[0].length + 250);
  return PER_100_RE.test(win) ? 'per-100' : PER_SERVING_RE.test(win) ? 'per-serving' : 'unknown';
}
/** Scans texts for the matches of one regex. Returns {value, basis} (per-100 preferred) or null. `read(m)` gives a number or NaN. */
function scan(texts, rx, read, max) {
  let firstAny = null;
  for (const t of texts || []) {
    if (typeof t !== 'string') continue;
    const text = t.normalize('NFKC');
    rx.lastIndex = 0;
    const units = unitsIn(text);
    let m;
    while ((m = rx.exec(text))) {
      const end = m.index + m[0].length;
      // "Palm Sugar 100g": the nutrient word is the end of a name, and a pack size is not an amount
      if (units.some((u) => (u.kind === 'pack-size' && u.start < end && u.end > m.index) || (u.kind === 'named-sugar' && u.start <= m.index && u.end > m.index))) continue;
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
  if (kj) found['energy-kj'] = kj;
  // Cholesterol is kept in mg, the unit of its Schedule I limits.
  const chol = scan(texts, CHOLESTEROL_RE, (m) => Number(m[1]) * (m[2].toLowerCase() === 'g' ? 1000 : 1), 3000);
  if (chol) found.cholesterol = chol;
  const nutriments = {};
  for (const [key, { value, basis }] of Object.entries(found)) {
    if (basis === 'per-100') nutriments[`${key}_100g`] = value;
    else if (basis === 'per-serving') nutriments[`${key}_serving`] = value;
  }
  return { found, nutriments };
}
// ---- parser ----
// Reads the product sections of an Amazon.in page. Pure function over a Document.
// Text only. Nothing outside the sections listed here is read. Questions, answers and reviews are never read.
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
const MAX_BRAND = 80;
const MAX_BULLET = 600;
const MAX_BULLETS = 15;
const MAX_DETAIL_ROWS = 60;
const MAX_SCRIPT_READ = 400000;
const CLAIM_LABELS = [[/^specialty$/i, 'Specialty'], [/^special features?$/i, 'Special feature'], [/^diet type$/i, 'Diet type'], [/^allergen information$/i, 'Allergen information']];
const DROP_HEADING_RE = /^(?:ingredients?|directions?(?:\s+for\s+use)?|legal\s+disclaimer|safety\s+information|indications?|nutrition(?:al)?\s+(?:information|facts|value))\s*:?/i;
const ANY_HEADING_RE = /^[A-Z][A-Za-z &/,'-]{2,40}:/;
/** Where the ingredients block sits in a text: { start, end } (end is exclusive), or null. */
function ingredientsSpan(sectionText) {
  const text = sectionText || '';
  const m = LABEL_RE.exec(text);
  if (!m) return null;
  const from = m.index + m[0].length;
  const stop = STOP_RE.exec(text.slice(from));
  return { start: m.index, labelEnd: from, end: stop ? from + stop.index : text.length };
}
function extractIngredients(sectionText) {
  const span = ingredientsSpan(sectionText);
  if (!span) return null;
  let text = sectionText.slice(span.labelEnd, span.end).replace(/\s+/g, ' ').trim();
  if (text.length < 3) return null;
  let truncated = false;
  if (text.length > MAX_INGREDIENTS) { text = text.slice(0, MAX_INGREDIENTS); truncated = true; }
  return { text, truncated };
}
/** Removes the ingredients block and the legal disclaimer tail, so that claim words inside them are not read as claims. */
function stripNonClaimText(text) {
  let t = text || '';
  const span = ingredientsSpan(t);
  if (span) t = t.slice(0, span.start) + '\n' + t.slice(span.end);
  const legal = /\blegal\s+disclaimer\s*:?/i.exec(t);
  if (legal) t = t.slice(0, legal.index);
  return t;
}
/** Keeps the unlabelled lead and unknown headings of #important-information; drops Ingredients, Directions, Legal disclaimer, Safety, Indications, Nutrition. */
function importantClaimText(text) {
  const keep = [];
  let dropping = false;
  for (const line of (text || '').split('\n')) {
    const t = line.trim();
    if (DROP_HEADING_RE.test(t)) { dropping = true; continue; }
    if (ANY_HEADING_RE.test(t)) dropping = false;
    if (!dropping) keep.push(line);
  }
  return keep.join('\n');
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
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:\-]+|[\s:]+$/g, '').trim();
/** Rows of the product-details areas as [{label, value}]. */
function readDetailRows(doc) {
  const rows = [];
  const add = (label, value) => {
    const l = tidy(label); const v = tidy(value);
    if (l && v && rows.length < MAX_DETAIL_ROWS) rows.push({ label: l, value: v });
  };
  for (const li of doc.querySelectorAll('#detailBullets_feature_div li, #detailBulletsWrapper_feature_div li, #productFactsDesktopExpander li')) {
    const t = textOf(li, 2000).replace(/\s+/g, ' ');
    const i = t.indexOf(':');
    if (i > 0) add(t.slice(0, i), t.slice(i + 1));
  }
  const tableSelectors = ['#productDetails_techSpec_section_1', '#productDetails_techSpec_section_2', '#productDetails_detailBullets_sections1', '#productDetails_db_sections',
    '#technicalSpecifications_section_1', '#item_details', '#prodDetails', '#productOverview_feature_div', '#productFactsDesktopExpander', '#poExpander'].map((s) => s + ' tr').join(', ') + ', tr[class*="po-"], table.voyager-ns-desktop-table tr, table.prodDetTable tr';
  for (const tr of doc.querySelectorAll(tableSelectors)) {
    const cells = tr.querySelectorAll('th, td');
    if (cells.length >= 2) add(textOf(cells[0], 200), textOf(cells[1], 2000));
  }
  for (const f of doc.querySelectorAll('.product-facts-detail')) {
    const l = f.querySelector('.a-col-left'); const r = f.querySelector('.a-col-right');
    if (l && r) add(textOf(l, 200), textOf(r, 2000));
  }
  const seen = new Set();
  return rows.filter((r) => { const k = r.label.toLowerCase() + '|' + r.value.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
// Low-trust A+ content (0.3.5): brand-story modules, carousels and sibling-comparison tables describe the brand or other products, not this one.
const LOW_TRUST_SELECTOR = '#aplusBrandStory_feature_div, [id*="brandStory" i], [class*="brand-story" i], [class*="brandStory" i], [class*="carousel" i], [id*="compar" i], [class*="compar" i]';
const LOW_TRUST_HEADING_RE = /^(?:from the brand|brand story|our story|explore more.*|shop the collection|shop (?:by|other) categor(?:y|ies)|our categories|more from.*|visit the store|compare.*|comparison.*|our (?:range|products|variants|flavou?rs|collection)|other (?:products|variants|flavou?rs))$/i;
const MODULE_SELECTOR = '.aplus-module, [class*="aplus-module"], [class*="apm-"], [data-module-id], section';
const COMPARISON_HEADER_RE = /\bper\b|serving|100|rda|%|nutri|amount|value|daily|\bqty\b/i;
/** A table with 3 or more product columns and no nutrition-style header: a sibling-comparison table. A nutrition table ("Per 100 g", "Per serving", "%RDA") is never one. */
function isComparisonTable(table) {
  const rows = [...table.querySelectorAll('tr')];
  if (!rows.length) return false;
  const widest = Math.max(...rows.map((r) => r.querySelectorAll('th, td').length));
  const header = [...rows[0].querySelectorAll('th, td')].map((c) => textOf(c, 200));
  return widest - 1 >= 3 && !header.some((h) => COMPARISON_HEADER_RE.test(h));
}
/** Text of an A+ element without brand-story modules, carousels and sibling-comparison tables. */
function aplusText(el, maxChars = MAX_SECTION_READ * 2) {
  if (!el) return '';
  const root = el.cloneNode(true);
  const drop = (n) => { if (n && n !== root && root.contains(n) && n.parentNode) n.parentNode.removeChild(n); };
  for (const n of root.querySelectorAll(LOW_TRUST_SELECTOR)) drop(n);
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6, .a-text-bold, strong')) {
    if (!root.contains(h)) continue;
    const t = textOf(h, 100).replace(/[:\s]+$/, '');
    if (!t || t.length > 60 || !LOW_TRUST_HEADING_RE.test(t)) continue;
    const mod = h.closest(MODULE_SELECTOR);
    drop(mod && mod !== root && root.contains(mod) ? mod : h.parentNode !== root ? h.parentNode : h);
  }
  for (const tb of root.querySelectorAll('table')) if (root.contains(tb) && isComparisonTable(tb)) drop(tb);
  return textOf(root, maxChars);
}
const NUTRITION_TABLE_SELECTOR = '#aplus table, #aplus_feature_div table, #aplusBatch table, .aplus-v2 table, [data-feature-name="aplus"] table, #productDescription table, #productDescription_feature_div table, table.a-keyvalue';
const NUTRIENT_WORD_RE = /\b(?:protein|energy|calories?|fat|sugars?|sodium|fib(?:re|er)|cholesterol)\b/i;
const MAX_NUTRITION_TABLES = 6;
/** Text of the tables in A+ content, the description and key-value tables that name nutrients, one row per line. Page text only. */
function readNutritionTables(doc) {
  const out = [];
  for (const table of doc.querySelectorAll(NUTRITION_TABLE_SELECTOR)) {
    if (out.length >= MAX_NUTRITION_TABLES) break;
    if (table.closest(LOW_TRUST_SELECTOR) || isComparisonTable(table)) continue;
    const text = textOf(table, 6000);
    if (NUTRIENT_WORD_RE.test(text)) out.push(clip(text, 4000));
  }
  return out;
}
function metaFromRows(rows) {
  const meta = {};
  for (const { label, value } of rows) {
    const l = label.toLowerCase();
    const v = clip(value, 120);
    if (l === 'manufacturer' && !meta.manufacturer) meta.manufacturer = v;
    else if (l === 'generic name' && !meta.genericName) meta.genericName = v;
    else if (l === 'net quantity' && !meta.netQuantity) meta.netQuantity = v;
  }
  return meta;
}
function asinFromPath(pathname) {
  return asinFromUrl('www.amazon.in', pathname || '', '');
}
const imageId = (u) => (u.split('/').pop() || '').split('.')[0];
/** Product gallery image URLs on Amazon's image server, main image first. Never evaluates page script. */
function readImageUrls(doc) {
  const found = [];
  safe('image-main', () => {
    const img = doc.querySelector('#landingImage') || doc.querySelector('#imgTagWrapperId img');
    if (!img) return;
    const raw = img.getAttribute('data-a-dynamic-image');
    if (raw && raw.length < 20000) {
      const best = Object.entries(JSON.parse(raw)).filter(([, d]) => Array.isArray(d)).sort((a, b) => b[1][0] * b[1][1] - a[1][0] * a[1][1])[0];
      if (best) found.push(best[0]);
    }
    const hi = img.getAttribute('data-old-hires');
    if (hi) found.push(hi);
  }, null);
  safe('image-scripts', () => {
    for (const s of doc.querySelectorAll('script:not([src])')) {
      const t = clip(s.textContent || '', MAX_SCRIPT_READ);
      if (!t.includes('colorImages')) continue;
      for (const m of t.matchAll(/"(?:hiRes|large)"\s*:\s*"(https:\/\/m\.media-amazon\.com\/images\/I\/[^"\\]+)"/g)) found.push(m[1]);
    }
  }, null);
  safe('image-thumbs', () => {
    for (const img of doc.querySelectorAll('#altImages img')) {
      const src = img.getAttribute('src');
      if (src) found.push(src);
    }
  }, null);
  const seen = new Set();
  const out = [];
  for (const raw of found) {
    // Every source (dynamic-image, old-hires, hiRes/large, thumbnails) is read at its largest variant.
    const u = largestImageUrl(raw);
    if (!IMAGE_URL_RE.test(u)) continue;
    const id = imageId(u);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(u);
    if (out.length >= OCR_CONFIG.maxImages) break;
  }
  return out;
}
/** The brand name: the "Brand" details row, else the byline ("Visit the X Store", "Brand: X"). Empty when neither is found. */
function readBrand(doc, rows) {
  const row = (rows || []).find((r) => /^brand(?:\s+name)?$/i.test(r.label));
  const byline = doc.querySelector('#bylineInfo');
  const raw = row ? row.value : byline ? textOf(byline, 300) : '';
  return clip(String(raw || '').replace(/^\s*(?:visit\s+the\s+|brand\s*:\s*)/i, '').replace(/\s+store\s*$/i, '').replace(/\s+/g, ' ').trim(), MAX_BRAND);
}
/** Never throws for missing nodes. Returns PageFacts. */
function readPage(doc, pathname, search) {
  const facts = {
    asin: asinFromUrl('www.amazon.in', pathname || '', search || ''),
    titleText: '',
    brand: '',
    bulletTexts: [],
    claimSources: [],
    imageUrls: [],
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
    if (!items.length) items = doc.querySelectorAll('[data-feature-name="featurebullets"] li');
    facts.bulletTexts = [...items].slice(0, MAX_BULLETS).map((li) => clip(textOf(li, 3000), MAX_BULLET)).filter(Boolean);
  }, null);
  const sectionTexts = [];
  const sectionByName = {};
  let aplusClaimText = '';
  for (const [name, selectors] of SOURCES) {
    const text = safe(name, () => {
      const el = firstElement(doc, selectors);
      return el ? clip(textOf(el, MAX_SECTION_READ * 2), MAX_SECTION_READ) : '';
    }, '');
    sectionByName[name] = text;
    if (name === 'aplus-text') {
      // ingredients are read from the raw A+ text below; claims and nutrition read only the trusted part
      aplusClaimText = text ? safe('aplus-filter', () => clip(aplusText(firstElement(doc, selectors)), MAX_SECTION_READ), text) : '';
      if (aplusClaimText) sectionTexts.push(aplusClaimText);
    } else if (text) sectionTexts.push(text);
    if (facts.ingredients.source) continue;
    const found = safe(name, () => extractIngredients(text), null);
    if (found) facts.ingredients = { text: found.text, source: name, truncated: found.truncated };
  }
  const rows = safe('details', () => readDetailRows(doc), []);
  if (!facts.ingredients.source) {
    const row = rows.find((r) => /^ingredients?$/i.test(r.label));
    if (row) {
      const text = clip(row.value, MAX_INGREDIENTS);
      if (text.length >= 3) facts.ingredients = { text, source: 'product-details', truncated: row.value.length > MAX_INGREDIENTS };
    }
  }
  facts.nutritionTexts = [...sectionTexts, ...facts.bulletTexts, ...safe('nutrition-tables', () => readNutritionTables(doc), [])];
  facts.meta = metaFromRows(rows);
  facts.brand = safe('brand', () => readBrand(doc, rows), '');
  const cs = facts.claimSources;
  if (facts.titleText) cs.push({ label: 'Title', kind: 'title', text: facts.titleText });
  if (facts.bulletTexts.length) cs.push({ label: 'Bullets', kind: 'bullets', text: facts.bulletTexts.join('\n') });
  for (const r of rows) {
    const hit = CLAIM_LABELS.find(([rx]) => rx.test(r.label));
    if (hit) cs.push({ label: 'Product details: ' + hit[1], kind: 'details', text: r.value });
  }
  const desc = stripNonClaimText(sectionByName['product-description']);
  if (desc.trim()) cs.push({ label: 'Description', kind: 'description', text: desc });
  const aplus = stripNonClaimText(aplusClaimText);
  if (aplus.trim()) cs.push({ label: 'A+ content', kind: 'aplus', text: aplus });
  const imp = importantClaimText(sectionByName['important-information']);
  if (imp.trim()) cs.push({ label: 'Important information', kind: 'important', text: imp });
  facts.imageUrls = safe('images', () => readImageUrls(doc), []);
  return facts;
}

// ---- pack-nutrition ----
// Reads a nutrition table from OCR lines of a pack image. Pure functions. Conservative: a row is kept only when its label,
// number and unit are read clearly on a confident line, from the per-100 g / per-100 ml column, and the value is plausible.
const HEADING_RE = /\bnutri\w{0,6}\s*(?:info\w*|facts?|values?|declaration)\b/i;
const PER100_RE = /\bper\s*100\s*(g|gm|gms|ml)\b/i;
const PER_SERVE_RE = /\bper\s*(?:serv\w*|portion)\b|\bserving\b/i;
const NUMBER = String.raw`(nil|\d{1,4}(?:[.,]\d{1,3})?)`;
const UNIT = String.raw`(kcal|kj|mcg|\u00b5g|\u03bcg|ug|mg|gm|g)`;
const VALUE_RE = new RegExp(String.raw`^[\s|:;\-\u2013\u2014\[\]]*${NUMBER}\s*${UNIT}?(?![a-z0-9])`, 'i');
const HINT_RE = new RegExp(String.raw`^\s*\(\s*${UNIT}\s*\)`, 'i');
/** Row keys in the names the shared rules use. Rule units: g, except energy (kcal or kJ) and cholesterol (mg). */
const PACK_ROWS = [
  ['energy-kcal', 'Energy', /\b(?:energy|calories)\b/i],
  ['proteins', 'Protein', /\bproteins?\b/i],
  ['carbohydrates', 'Carbohydrate', /\b(?:total\s+)?carbohydrates?\b/i],
  ['sugars', 'Total sugars', /(?<!added\s)(?<!added\s\s)\b(?:total\s+)?sugars?\b/i],
  ['added-sugars', 'Added sugars', /\badded\s+sugars?\b/i],
  ['fat', 'Total fat', /(?<!trans\s)(?<!trans-)(?<!saturated\s)\b(?:total\s+)?fats?\b/i],
  ['saturated-fat', 'Saturated fat', /(?<![a-z])saturated\s+fat(?:ty\s+acids?|s)?\b/i],
  ['trans-fat', 'Trans fat', /\btrans[\s-]*fat(?:ty\s+acids?|s)?\b/i],
  ['cholesterol', 'Cholesterol', /\bcholesterol\b/i],
  ['sodium', 'Sodium', /\bsodium\b/i],
  ['salt', 'Salt', /\bsalt\b/i],
  ['fiber', 'Dietary fibre', /\b(?:dietary\s+)?fib(?:re|er)\b/i]
];
const PACK_ROW_NAMES = Object.fromEntries(PACK_ROWS.map(([k, n]) => [k, n]));
// Highest plausible value per 100 g or 100 ml, in rule units.
const MAX = { 'energy-kcal': 900, 'energy-kj': 3800, cholesterol: 3000, sodium: 40 };
const PARTS = [['saturated-fat', 'fat'], ['trans-fat', 'fat'], ['sugars', 'carbohydrates'], ['added-sugars', 'sugars']];
const toLines = (input, conf) => (typeof input === 'string' ? input.split(/\r?\n/).map((t) => ({ t, c: conf })) : (Array.isArray(input) ? input : []))
  .filter((l) => l && typeof l.t === 'string').map((l) => ({ t: l.t.normalize('NFKC'), c: Number(l.c) || 0 }));
/** True when the text has a nutrition table heading ('Nutrition(al) Information', 'Nutrition Facts', ...). */
function hasNutritionHeading(text) { return HEADING_RE.test(String(text || '')); }
function labelAt(line) {
  let best = null;
  for (const [key, name, rx] of PACK_ROWS) {
    const m = rx.exec(line);
    if (m && (!best || m.index < best.index || (m.index === best.index && m[0].length > best.len))) best = { key, name, index: m.index, len: m[0].length, end: m.index + m[0].length };
  }
  return best;
}
function readValues(rest) {
  const out = [];
  let hint = null;
  const h = HINT_RE.exec(rest);
  if (h) { hint = h[1].toLowerCase(); rest = rest.slice(h[0].length); }
  for (let i = 0; i < 3; i++) {
    const m = VALUE_RE.exec(rest);
    if (!m) break;
    const nil = /^nil$/i.test(m[1]);
    out.push({ value: nil ? 0 : Number(m[1].replace(',', '.')), unit: m[2] ? m[2].toLowerCase().replace(/^(?:\u00b5g|\u03bcg|ug)$/, 'mcg').replace(/^gm$/, 'g') : null, raw: m[0].trim() });
    rest = rest.slice(m[0].length);
  }
  return { values: out, hint };
}
/** The value in rule units, or null when the unit does not fit the row or is missing for a non-zero value. */
function ruleValue(key, v, hint) {
  const unit = v.unit || hint;
  if (!Number.isFinite(v.value)) return null;
  if (key === 'energy-kcal') {
    if (unit === 'kcal') return { key, value: v.value, unit: 'kcal' };
    if (unit === 'kj') return { key: 'energy-kj', value: v.value, unit: 'kJ' };
    return v.value === 0 ? { key, value: 0, unit: 'kcal' } : null;
  }
  if (unit === 'kcal' || unit === 'kj') return null;
  if (!unit) return v.value === 0 ? { key, value: 0, unit: key === 'cholesterol' ? 'mg' : 'g' } : null;
  const grams = unit === 'g' ? v.value : unit === 'mg' ? v.value / 1000 : v.value / 1e6;
  return key === 'cholesterol' ? { key, value: grams * 1000, unit } : { key, value: grams, unit };
}
/**
 * Parses a nutrition table. lines: [{t: text, c: confidence 0-100}] (Tesseract lines) or a plain string (every line gets `conf`).
 * Returns null when no 'per 100 g/ml' column header is read. Otherwise
 * { heading: bool, basis: 'per 100 g'|'per 100 ml', rows: [{ key, name, per100: {value, unit}, perServe?: {value, unit}, rule: {key, value}, text, conf }] }.
 * Columns: the per-100 column is taken by its position in the header. A per-serve value is kept only when it has a unit;
 * a bare number in that column is a % RDA and is ignored. Lines below `minConf`, implausible values and repeated rows
 * with different values are dropped.
 */
function parsePackNutrition(input, { minConf = 70, conf = 100 } = {}) {
  const lines = toLines(input, conf);
  const heading = lines.some((l) => HEADING_RE.test(l.t));
  const hi = lines.findIndex((l) => PER100_RE.test(l.t));
  if (hi < 0) return null;
  const header = lines[hi].t;
  const p100 = PER100_RE.exec(header);
  const ps = PER_SERVE_RE.exec(header);
  const per100First = !ps || p100.index < ps.index;
  const basis = /ml/i.test(p100[1]) ? 'per 100 ml' : 'per 100 g';
  const found = new Map();
  const conflicted = new Set();
  for (const l of lines.slice(hi + 1, hi + 60)) {
    if (l.c < minConf) continue;
    const lab = labelAt(l.t);
    if (!lab) continue;
    const { values, hint } = readValues(l.t.slice(lab.end));
    if (!values.length) continue;
    const v100 = per100First ? values[0] : values[1];
    const vServe = per100First ? values[1] : values[0];
    if (!v100) continue;
    const rule = ruleValue(lab.key, v100, hint);
    if (!rule || !(rule.value >= 0) || rule.value > (MAX[rule.key] != null ? MAX[rule.key] : 100)) continue;
    const row = { key: rule.key, name: rule.key === 'energy-kj' ? 'Energy' : lab.name, per100: { value: v100.value, unit: rule.unit }, rule: { key: rule.key, value: rule.value }, text: l.t.trim().slice(0, 160), conf: Math.round(l.c) };
    if (vServe && vServe.unit && ps) {
      const s = ruleValue(lab.key, vServe, hint);
      if (s && s.key === rule.key) row.perServe = { value: vServe.value, unit: s.unit };
    }
    const prev = found.get(rule.key);
    if (prev && Math.abs(prev.rule.value - rule.value) > 1e-9) conflicted.add(rule.key);
    else if (!prev) found.set(rule.key, row);
  }
  for (const k of conflicted) found.delete(k);
  for (const [part, whole] of PARTS) {
    const p = found.get(part); const w = found.get(whole);
    if (p && w && p.rule.value > w.rule.value + 1e-9) found.delete(part);
  }
  return { heading, basis, rows: [...found.values()] };
}
/** True when the lines hold a nutrition table with at least one clear row (two rows when no heading was read). */
function isNutritionTable(input, opts) {
  const t = parsePackNutrition(input, opts);
  return Boolean(t && t.rows.length >= (t.heading ? 1 : 2));
}

// ---- ocr-hits ----
// What counts as "found" in OCR text of a pack image: an ingredients list, a nutrition table, the Reg 6(1)(b) statement.
// Pure functions, shared by the offscreen page (to know when to stop scanning) and the content script (to use the text).
/** Levenshtein distance, capped: returns max + 1 as soon as the distance is known to exceed max. */
function editDistance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < low) low = cur[j];
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}
// A word that reads like "ingredient(s)" (OCR swaps l/I/1/| for i and misreads a few letters), directly followed by a colon
// or a semicolon. A heading with no colon is never a hit: that is how marketing banners ("Ingredients, Endless nourishment") look.
const HEAD_WORD_RE = /(^|[^A-Za-z])([iIlL1|][A-Za-z1|]{6,11})[ \t]*[:;]/g;
function headingWord(w) {
  const x = w.toLowerCase().replace(/[1|]/g, 'i').replace(/^l/, 'i');
  if (!x.startsWith('in')) return false;
  return editDistance(x, 'ingredients', 3) <= (x.length >= 9 ? 3 : 1) || editDistance(x, 'ingredient', 2) <= 2;
}
/** Index of the first ingredients heading in OCR text: { start, end } (end is just after the colon), or null. */
function findIngredientsHeading(text) {
  const t = String(text || '');
  HEAD_WORD_RE.lastIndex = 0;
  let m;
  while ((m = HEAD_WORD_RE.exec(t))) {
    if (headingWord(m[2])) return { start: m.index + m[1].length, end: m.index + m[0].length };
  }
  return null;
}
// The ingredients list ends at a sentence end, at a line break (unless the line ends mid-list), or at the next label heading.
const NEXT_HEADING_RE = /\b(?:store|storage|stored|mfd|mkt|manufactured|marketed|net\s*(?:qty|quantity|wt|weight|content)?|nutri\w*|allergen\w*|best\s+before|use\s+by|customer\s+care|consumer\s+care|fssai|lic(?:ence|ense)?\.?\s*no|lic)\b/i;
/** The text of the list after a heading, cut at its end. Returns '' when nothing usable follows. */
const HEADING_START_RE = new RegExp('^' + NEXT_HEADING_RE.source, 'i');
function listAfterHeading(text, end) {
  const rest = String(text || '').slice(end, end + 2500).replace(/^[ \t]*\n/, '');
  const lines = rest.split('\n');
  let out = lines[0];
  for (let i = 1; i < lines.length; i++) {
    const next = lines[i].trim();
    if (!next || HEADING_START_RE.test(next)) break;
    const continues = /[,(&/\-]$|\band$/i.test(out.trimEnd()) || /^[a-z0-9(]/.test(next);
    if (!continues) break;
    out += ' ' + next;
  }
  const stop = NEXT_HEADING_RE.exec(out);
  if (stop && stop.index > 0) out = out.slice(0, stop.index);
  const sentence = /\.(?=\s+[A-Z])(?<!\d\.)/.exec(out);
  if (sentence) out = out.slice(0, sentence.index + 1);
  return out.replace(/\s+/g, ' ').trim();
}
/** A hit is an ingredients heading with a colon followed by at least one item (single-ingredient lists count). */
function isIngredientsHit(text) {
  const h = findIngredientsHeading(text);
  if (!h) return false;
  const list = listAfterHeading(text, h.end);
  return list.split(/[,;]/).some((tok) => (tok.match(/[A-Za-z]/g) || []).length >= 3);
}
/** A hit is a nutrition table with at least one clearly read per-100 row. lines: Tesseract lines [{t, c}] (or text). */
function isNutritionHit(lines, minConf) {
  return isNutritionTable(lines, minConf == null ? undefined : { minConf });
}
const DISCLAIMER_WORDS = ['naturally', 'occurring', 'sugars'];
/** True when OCR text holds "(contains) naturally occurring sugar(s)", allowing up to 2 OCR errors per word. */
function findDisclaimer(text) {
  const words = String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i + 2 < words.length; i++) {
    if (DISCLAIMER_WORDS.every((w, k) => editDistance(words[i + k], w, 2) <= 2)) return true;
  }
  return false;
}

// ---- ocr-text ----
// Cleans raw OCR text so that the normal ingredients reader can use it. Pure functions.
const NOT_JOINED = new Set(['and', 'the', 'for', 'with', 'from', 'per', 'may', 'not', 'are', 'but', 'can', 'all', 'use', 'rich', 'complex', 'source', 'vitamin', 'contains']);
const DIGIT_FIX = { l: '1', I: '1', '|': '1', O: '0', o: '0', S: '5' };
const SNIPPET_MAX = 400;
function cleanOcrText(raw) {
  let t = normalizeText(typeof raw === 'string' ? raw : '');
  t = t.replace(/(\w)-\n(\w)/g, '$1$2');
  t = t.replace(/\b([B-HJ-Z]) ([a-z]{3,})\b/g, (m, a, b) => (NOT_JOINED.has(b) ? m : a + b));
  t = t.replace(/\bINS\s?(\d[\dlIOoS|]{2})\b/g, (m, code) => 'INS' + code.replace(/[lIOoS|]/g, (c) => DIGIT_FIX[c]));
  const lineLabel = /(^|\n)[ \t]*[lI1|]ngred[il1]ents?[ \t]*[:;.\-\u2013\u2014]?[ \t]*/i;
  if (lineLabel.test(t)) t = t.replace(lineLabel, '$1Ingredients: ');
  else t = t.replace(/\b[lI1|]ngred[il1]ents?(?=\s*[:\-\u2013\u2014])/i, 'Ingredients');
  return t;
}
// Words that open the next section of a label, so the ingredients list before them was read to its end.
const END_MARKER_RE = new RegExp('^\\W*(?:' + NEXT_HEADING_RE.source + '|contains?|may\\s+contain)', 'i');
/**
 * True when the list was read to its end: it finishes with a full stop, or the OCR text right after it opens a new section
 * (Contains, Allergen, Store, Nutrition, Mfd/Mkt ...). A list that simply stops (a crop or a cut-off label) is not complete.
 */
function listReachedEnd(cleaned, headingEnd, list) {
  if (/\.\s*$/.test(list)) return true;
  const rest = String(cleaned || '').slice(headingEnd).replace(/\s+/g, ' ').trim();
  const at = rest.indexOf(list.slice(0, 40));
  if (at < 0) return false;
  return END_MARKER_RE.test(rest.slice(at + list.length).replace(/^[\s.,;:|\-]+/, ''));
}
/** { text, truncated, snippet, complete } of the ingredients block in OCR text, or null. */
function ocrIngredients(raw) {
  const t = cleanOcrText(raw);
  const h = findIngredientsHeading(t);
  if (!h) return null;
  // The list ends at a sentence end, a line break that does not continue the list, or the next label heading.
  const found = extractIngredients('Ingredients: ' + listAfterHeading(t, h.end));
  return found ? { text: found.text, truncated: found.truncated, snippet: clip(found.text, SNIPPET_MAX), complete: listReachedEnd(t, h.end, found.text) } : null;
}

// ---- ingredient-diff ----
// Word-level comparison of the ingredients text on the page with the ingredients read from the pack image. Pure functions.
// Matching ignores case, punctuation, percentages, plurals and a few simple synonyms, and allows small spelling errors (OCR noise).
const MAX_SHOWN = 50;
const MIN_WORDS_TO_ALERT = 2;
const SYNONYMS = { pista: 'pistachio', soya: 'soy', cashewnut: 'cashew', gur: 'jaggery', groundnut: 'peanut', capsicum: 'pepper' };
const FILLER = new Set(['pure', 'dried', 'dry', 'natural', 'added', 'and', 'of', 'the', 'with', 'nut', 'nuts', 'powder', 'flavour', 'flavor', 'edible', 'refined', 'whole', 'fresh', 'organic', 'less', 'than', 'contains', 'per', 'total']);
const CLAIM_TERM_RE = /sugar|syrup|honey|jaggery|molasses|glucose|fructose|dextrose|maltose|sucrose|treacle|nectar|preservative|sorbate|benzoate|propionate|nitrite|sulphite|sulfite|\bINS\s?2\d\d\b|\bE\s?2\d\d\b/i;
const MAX_DISTANCE = (len) => (len >= 8 ? 2 : len >= 5 ? 1 : 0);
function singular(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
function canon(word) {
  const w = singular(word);
  return SYNONYMS[w] || w;
}
function wordsOf(shown) {
  return shown.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w && !/^\d+$/.test(w)).map(canon);
}
/**
 * Flattens an ingredient list to terms, sub-ingredients included. All bracket types ( ) [ ] { } count as one kind, a closer that
 * does not match its opener is accepted, a stray closer is ignored, and percentages are dropped. A term followed by a bracketed
 * sub-list of two or more items is a group heading ("Protein Blend (25%) {Soy Protein, Whey}"): it stays in the list but is
 * never counted as missing. A last fragment cut off by an ellipsis is dropped.
 */
function terms(text) {
  let t = String(text || '').replace(/[([{]\s*[<\u2264]?\s*\d{1,3}(?:[.,]\d+)?\s*%\s*[)\]}]/g, ' ').replace(/\d{1,3}(?:[.,]\d+)?\s*%/g, ' ');
  const cut = /(?:\u2026|\.{3})\s*$/.test(t);
  if (cut) t = t.replace(/(?:\u2026|\.{3})\s*$/, '');
  const out = [];
  const stack = [];
  let buf = '';
  const flush = () => {
    const shown = buf.replace(/\s+/g, ' ').replace(/^[\s.:\-&]+|[\s.:\-&]+$/g, '').trim();
    buf = '';
    const words = wordsOf(shown);
    if (!words.length || words.join('').length < 2) return -1;
    out.push({ shown, words, key: words.join(''), group: false });
    return out.length - 1;
  };
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === ',' || ch === ';') { flush(); if (stack.length) stack[stack.length - 1].commas += 1; }
    else if (ch === '.' && /\s/.test(t[i + 1] || ' ')) flush();
    else if (ch === '(' || ch === '[' || ch === '{') stack.push({ idx: flush(), commas: 0 });
    else if (ch === ')' || ch === ']' || ch === '}') {
      flush();
      const top = stack.pop();
      if (top && top.idx >= 0 && top.commas >= 1) out[top.idx].group = true;
    } else buf += ch;
  }
  flush();
  if (cut && out.length) out.pop();
  return out;
}
function distance(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
function sameWord(a, b) {
  if (a === b) return true;
  const allowed = MAX_DISTANCE(Math.min(a.length, b.length));
  return allowed > 0 && Math.abs(a.length - b.length) <= allowed && distance(a, b) <= allowed;
}
const hasWord = (words, w) => words.some((x) => sameWord(x, w));
const core = (words) => { const c = words.filter((w) => !FILLER.has(w)); return c.length ? c : words; };
/** Two terms match when their whole text matches, or every main word of one appears in the other. */
function sameTerm(a, b) {
  if (a.key === b.key || sameWord(a.key, b.key)) return true;
  const ca = core(a.words); const cb = core(b.words);
  return ca.every((w) => hasWord(b.words, w)) || cb.every((w) => hasWord(a.words, w));
}
function unmatched(list, other) {
  const seen = new Set();
  const out = [];
  for (const t of list) {
    if (t.group || other.some((o) => sameTerm(t, o)) || seen.has(t.key)) continue;
    seen.add(t.key);
    out.push(t);
  }
  return out;
}
const substantive = (t) => core(t.words).filter((w) => w.length >= 3 && !FILLER.has(w)).length;
/** { onlyOnPack: string[], onlyOnPage: string[] } (display strings, at most 12 each). */
function diffIngredients(pageText, packText) {
  const page = terms(pageText);
  const pack = terms(packText);
  return {
    onlyOnPack: unmatched(pack, page).slice(0, MAX_SHOWN).map((t) => t.shown),
    onlyOnPage: unmatched(page, pack).slice(0, MAX_SHOWN).map((t) => t.shown)
  };
}
/** Share of the page's own terms (group headings excluded) that the pack list also holds, 0 to 1. */
function coverage(page, pack) {
  const own = page.filter((t) => !t.group);
  if (!own.length) return 1;
  return own.filter((t) => pack.some((o) => sameTerm(t, o))).length / own.length;
}
const MIN_COVERAGE = 0.6;
/**
 * The 'Page and pack differ' decision. differs is true when at least two substantive words are unmatched on one side,
 * or one claim-relevant term (sugar or syrup alias, honey, jaggery, preservative, INS 200-299) is on one side only.
 * opts = { complete }: whether the pack read reached the end of the list (an end marker). A read is `partial` unless it is
 * complete and covers at least MIN_COVERAGE of the page terms. A partial read never lists page-only terms and never counts them
 * as differences; terms on the pack but not on the page still count. Without opts the read is treated as complete, whole.
 */
function assessDifference(pageText, packText, opts) {
  const page = terms(pageText);
  const pack = terms(packText);
  const cov = coverage(page, pack);
  const partial = Boolean(opts) && !(opts.complete && cov >= MIN_COVERAGE);
  const onlyPack = unmatched(pack, page);
  const onlyPage = partial ? [] : unmatched(page, pack);
  const words = (list) => list.reduce((n, t) => n + substantive(t), 0);
  const claimTerms = [...onlyPack, ...onlyPage].filter((t) => CLAIM_TERM_RE.test(t.shown)).map((t) => t.shown);
  const differs = words(onlyPack) >= MIN_WORDS_TO_ALERT || words(onlyPage) >= MIN_WORDS_TO_ALERT || claimTerms.length >= 1;
  return { differs, partial, coverage: cov, claimTerms, onlyOnPack: onlyPack.slice(0, MAX_SHOWN).map((t) => t.shown), onlyOnPage: onlyPage.slice(0, MAX_SHOWN).map((t) => t.shown) };
}
// ---- evaluate ----
// Turns page facts into results. This is the only place that maps rule tiers to user tiers.

const TIER_ORDER = { mismatch: 0, note: 1, info: 2, 'cannot-check': 3, none: 4 };
const CLAIM_ORDER = CLAIM_IDS;
// Claims judged from the ingredients text. The others are judged from nutrition values on the page (or read from the pack
// image), or cannot be checked from text.
const INGREDIENT_CLAIMS = new Set(['no-added-sugar', 'no-preservatives', 'no-added-salt']);
const NUTRITION_CLAIMS = new Set([...Object.keys(NUTRIENT_CLAIMS), 'high-protein', 'protein-source', 'cholesterol']);
// Claim families (0.3.0): judged from the ingredient and label text; their flags are shown as an "apparent inconsistency".
const FAMILY_CLAIMS = new Set(FAMILY_CLAIM_IDS);
const FAMILY_INGREDIENT_CLAIMS = new Set(['vegan', 'natural', 'pure', 'fresh']);
const FLAG_TIERS = new Set(['added-sugar', 'preservative', 'added-salt', 'salty-ingredient', 'salt-substitute', 'below-threshold', 'above-threshold',
  'animal-derived', 'composite-natural', 'synthetic-ingredient', 'barred-phrase', 'compound-pure']);
// Schedule I item 3. The shared rules hold cholesterol as a lab-only claim; on Amazon a declared value (page or pack) can be
// compared with the limit through the shared nutrient check. Only the cholesterol value is checked.
const CHOLESTEROL_SPECS = {
  low: { item: 3, title: 'Low cholesterol', noun: 'cholesterol', unit: 'mg', nutrient: 'cholesterol', cmp: 'max', limits: { per100g: 20, per100ml: 10 } },
  free: { item: 3, title: 'Cholesterol free', noun: 'cholesterol', unit: 'mg', nutrient: 'cholesterol', cmp: 'max', limits: { per100g: 5, per100ml: 5 } }
};
const cholesterolSpec = (phrase) => (/\blow\b/i.test(phrase || '') ? CHOLESTEROL_SPECS.low : CHOLESTEROL_SPECS.free);
const CHOLESTEROL_RULE = Object.freeze({
  ...RULES.cholesterol,
  text: 'A "cholesterol free" claim needs not more than 5 mg cholesterol per 100 g (solids) or 100 ml (liquids); a "low cholesterol" claim needs not more than 20 mg per 100 g (solids) or 10 mg per 100 ml (liquids). ClaimCheck compares the declared cholesterol value only, from the page or the pack image; no declared value means "Cannot check".'
});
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
/** The shared rules were written for another data source; their wording is adapted to an Amazon page (or a pack image read). */
function pageWording(term, fromPack = false) {
  return String(term || '')
    .replace(/ on OFF\b/g, fromPack ? ' on the pack image read' : ' on this page')
    .replace(/\bthe OFF ingredient list\b/g, 'the ingredient list')
    .replace(/\bin OFF text\b/g, 'in the page text');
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
/** The Reg 6(1)(b) note: page text only, found on a pack image, or looked for on every pack image and not found. */
function disclaimerDetail(term, facts) {
  const d = facts.packDisclaimer;
  if (d && d.found) return { text: term, kind: 'disclaimer-pack', imageIndex: d.imageIndex };
  if (d && d.found === false) return { text: term, kind: 'disclaimer-none' };
  return { text: term, kind: 'disclaimer' };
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
  if (groups.note.length || disclaimer) out.push({ ...base, tier: 'note', terms: groups.note, ...(disclaimer ? { detail: disclaimerDetail(pageWording(disclaimer), facts) } : {}) });
  if (groups.info.length) out.push({ ...base, tier: 'info', terms: groups.info });
  if (!out.length && cannot) out.push(cannotCheck(base, 'rule-note', { text: pageWording(cannot) }));
  if (!out.length) out.push({ ...base, tier: 'none', terms: [] });
  return out;
}
// Value keys the shared rules read for each nutrient claim (a fallback key is listed second).
function nutrientKeys(claim) {
  if (claim === 'high-protein' || claim === 'protein-source') return ['proteins'];
  if (claim === 'cholesterol') return ['cholesterol'];
  const n = NUTRIENT_CLAIMS[claim].nutrient;
  if (n === 'energy-kcal') return ['energy-kcal', 'energy-kj'];
  if (n === 'sodium') return ['sodium', 'salt'];
  return [n];
}
/** Per-100 values read from the pack image for these keys: { nutriments, rows } or null. */
function packValues(pack, keys) {
  if (!pack || !Array.isArray(pack.rows)) return null;
  const rows = keys.map((k) => pack.rows.find((r) => r.rule && r.rule.key === k)).filter(Boolean);
  if (!rows.length) return null;
  return { nutriments: Object.fromEntries(rows.map((r) => [`${r.rule.key}_100g`, r.rule.value])), rows };
}
const fmtNum = (x) => String(Math.round(x * 1000) / 1000);
// A number in the title next to the nutrient ("25g High Protein") is usually per serving or per pack, never a per-100 value.
// It is shown as context only and is not used to judge the claim.
const TITLE_NUTRIENT = { proteins: 'protein', fiber: 'fib(?:re|er)' };
function titleMention(title, key) {
  const n = TITLE_NUTRIENT[key];
  if (!n || !title) return '';
  const m = new RegExp(String.raw`\b(\d{1,3}(?:\.\d{1,2})?)\s*(g|gm|gms|grams?)\b[\s-]*(?:of\s+)?(?:high[\s-]+|rich[\s-]+in[\s-]+)?${n}`, 'i').exec(title.normalize('NFKC'));
  return m ? `${m[1]}${m[2].toLowerCase().startsWith('g') ? 'g' : m[2]}` : '';
}
function evaluateNutrition(c, facts, base) {
  const { found, nutriments } = parseNutrition(facts.nutritionTexts);
  const qty = parseQuantity(facts.meta && facts.meta.netQuantity);
  const keys = nutrientKeys(c.claim);
  const have = keys.filter((k) => found[k]);
  const comparable = keys.filter((k) => found[k] && found[k].basis === 'per-100');
  let nutr = { ...nutriments };
  // Without a per-100 value on the page, a clearly read pack-image row is used instead, marked as read from the pack.
  const pack = comparable.length ? null : packValues(facts.packNutrition, keys);
  if (pack) nutr = pack.nutriments;
  const usable = comparable.length > 0 || Boolean(pack);
  const at = pack ? { ...base, viaOcr: true, fromPack: { imageIndex: facts.packNutrition.imageIndex, basis: facts.packNutrition.basis, rows: pack.rows.map((r) => ({ name: r.name, value: r.per100.value, unit: r.per100.unit, text: r.text })) } } : base;
  // Schedule I Note 2: 1 kcal = 4.2 kJ. For energy claims the shared rule converts and says so.
  if (c.claim !== 'low-energy' && c.claim !== 'energy-free' && nutr['energy-kcal_100g'] == null && nutr['energy-kj_100g'] != null) nutr['energy-kcal_100g'] = nutr['energy-kj_100g'] / 4.2;
  const product = { code: facts.asin || '', claims: [c.claim], nutriments: nutr, ingredients_text: facts.ingredients.text || '', product_name: facts.titleText || '', ...(qty ? { quantity: qty.normalized } : {}) };
  // Without a usable per-100 value there is nothing comparable: the shared rule would only say "no value", so ask only for its sweetener notes.
  if (!usable) product.nutriments = {};
  const findings = c.claim === 'cholesterol'
    ? (usable ? checkNutrientClaim(cholesterolSpec(c.phrase), product).map((f) => ({ ...f, claim: c.claim })) : [])
    : checkProduct(product);
  const out = [];
  const infos = [];
  const seen = new Set();
  for (const f of findings) {
    if (f.tier === 'info') {
      if (!seen.has(f.term)) { seen.add(f.term); infos.push(infoTerm(facts.ingredients.text || '', f)); }
      continue;
    }
    if (!usable) continue;
    const tier = f.tier === 'cannot-check' ? 'cannot-check' : userTier(f.tier);
    if (tier === 'cannot-check') out.push(cannotCheck(at, 'rule-note', { text: pageWording(f.term, Boolean(pack)) }));
    else out.push({ ...at, tier, terms: [], detail: { text: pageWording(f.term, Boolean(pack)) } });
  }
  if (!usable) {
    const mention = titleMention(facts.titleText, keys[0]);
    out.push({ ...cannotCheck(base, c.claim === 'cholesterol' && !have.length ? 'needs-declared-value' : have.length ? 'nutrition-basis-unclear' : 'no-nutrition'), ...(mention ? { titleMention: mention } : {}) });
  }
  else if (!out.length) out.push({ ...at, tier: 'none', terms: [], ...(pack ? { detail: { text: pack.rows.map((r) => `${r.name.toLowerCase()} ${fmtNum(r.per100.value)} ${r.per100.unit} ${facts.packNutrition.basis}`).join('; ') } } : {}) });
  if (infos.length) out.push({ ...base, tier: 'info', terms: infos });
  return out;
}
/**
 * Vegan, natural, pure, fresh, traditional/original/authentic/genuine/real, and organic. The wording of these results is
 * "apparent inconsistency" (base.wording). Organic is never a mismatch, whatever the rules return.
 */
function evaluateFamily(c, facts, base) {
  if (c.claim === 'natural' && ['conditional', 'skip'].includes(naturalKind(c.phrase))) return [];
  const wb = { ...base, wording: 'apparent' };
  const claimSources = facts.claimSources || [];
  const product = {
    code: facts.asin || '', claims: [c.claim], ingredients_text: facts.ingredients.text || '', claim_phrase: c.phrase,
    brand: facts.brand || '',
    texts: claimSources.length ? claimSources.filter((s) => s.kind !== 'ocr').map((s) => s.text) : [facts.titleText || '', ...(facts.bulletTexts || [])], product_name: facts.titleText || '',
    ocr_text: claimSources.filter((s) => s.kind === 'ocr').map((s) => s.text).join('\n')
  };
  const findings = checkProduct(product);
  const out = [];
  if (c.claim === 'organic') {
    const f = findings[0];
    return [cannotCheck(wb, 'rule-note', { text: f.term, ...(f.mark ? { mark: f.mark } : {}) })];
  }
  const groups = { mismatch: [], note: [] };
  const cannot = [];
  const seen = new Set();
  for (const f of findings) {
    if (f.tier === 'cannot-check') { cannot.push(f); continue; }
    const tier = userTier(f.tier);
    if (tier === 'info') continue;
    const key = tier + '|' + f.term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    groups[tier].push({ text: f.term, kind: f.kind || f.tier });
  }
  // "plant-based" is not a term in the Vegan Foods Regulations, so it can never be more than a note
  if (c.claim === 'vegan' && /^plant/i.test(c.phrase || '') && groups.mismatch.length) {
    groups.note.unshift(...groups.mismatch.map((t) => ({ text: `ingredients list ${t.text}; "plant-based" is not a term the Vegan Foods Regulations define`, kind: 'plant-based' })));
    groups.mismatch = [];
  }
  const missing = cannot.find((f) => f.kind === 'no-ingredients');
  if (groups.mismatch.length) out.push({ ...wb, tier: 'mismatch', terms: groups.mismatch });
  if (groups.note.length) out.push({ ...wb, tier: 'note', terms: [], detail: { text: groups.note.map((t) => t.text).join('; '), items: groups.note } });
  if (missing && !groups.mismatch.length && !groups.note.length) out.push(cannotCheck(wb, 'no-ingredients'));
  else if (!missing && !groups.mismatch.length && !groups.note.length && !cannot.some((f) => f.kind === 'provenance')) out.push({ ...wb, tier: 'none', terms: [] });
  for (const f of cannot) if (f.kind !== 'no-ingredients') out.push(cannotCheck(wb, 'rule-note', { text: f.term }));
  return out;
}
function evaluateLab(c, base) {
  const [f] = checkProduct({ code: '', claims: [c.claim] });
  return [cannotCheck(base, 'needs-lab', { text: pageWording(f.term) })];
}
/** Returns Result[]. An empty array means: show nothing. */
function evaluate(facts) {
  const detected = facts.claimSources && facts.claimSources.length ? detectClaimsFromSources(facts.claimSources, { brand: facts.brand }) : detectPageClaims(facts.titleText, facts.bulletTexts).map((c) => ({ ...c, sources: [c.source === 'title' ? 'Title' : 'Bullets'], confidence: 'stated-on-page' }));
  const claims = detected.filter((c) => c.claim !== 'no-refined-sugar');
  const results = [];
  for (const c of claims) {
    const check = INGREDIENT_CLAIMS.has(c.claim) || FAMILY_INGREDIENT_CLAIMS.has(c.claim) ? 'ingredients' : NUTRITION_CLAIMS.has(c.claim) ? 'nutrition' : FAMILY_CLAIMS.has(c.claim) ? 'text' : 'lab';
    const viaOcr = c.confidence === 'from-image' || (check === 'ingredients' && facts.ingredients.source === 'ocr');
    const rule = c.claim === 'cholesterol' ? CHOLESTEROL_RULE : RULES[c.claim];
    const base = { claim: c.claim, claimPhrase: c.phrase, claimSources: c.sources, confidence: c.confidence, viaOcr, rule, check };
    try {
      let r;
      if (INGREDIENT_CLAIMS.has(c.claim)) r = evaluateTextClaim(c, facts, base);
      else if (NUTRITION_CLAIMS.has(c.claim)) r = evaluateNutrition(c, facts, base);
      else if (FAMILY_CLAIMS.has(c.claim)) r = evaluateFamily(c, facts, base);
      else if (CANNOT_CHECK_CLAIMS[c.claim]) r = evaluateLab(c, base);
      else continue;
      results.push(...r);
    } catch (e) {
      console.debug('[ClaimCheck] check failed', e && e.name);
      results.push(cannotCheck(base, 'read-error'));
    }
  }
  // Never report "no conflict" from OCR ingredients text that was read with low confidence. Pack nutrition rows have their own
  // confidence floor (each row's line), so they are not affected.
  const minConf = OCR_CONFIG.negativeClaimMinConfidence;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.viaOcr && !r.fromPack && r.tier === 'none' && !(facts.ocrConfidence >= minConf)) results[i] = cannotCheck(r, 'ocr-low-confidence');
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
  'gluten-free', 'lactose-free', 'probiotic', 'low-gi', 'omega-3', 'dha', 'cholesterol',
  'vegan', 'natural', 'pure', 'fresh', 'provenance-words', 'organic'];
const KNOWN_TIERS = ['mismatch', 'note', 'info', 'cannot-check', 'none'];
const NOTE_MAX = 280;
const MAX_SOURCES = 6;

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
    schema: 2,
    id: globalThis.crypto.randomUUID(),
    ts: new Date().toISOString(),
    asin: clean(state.asin, 10),
    pageUrl: originAndPath(state.pageUrl),
    claim: r.claim,
    claimPhrase: clean(r.claimPhrase, 60),
    claimSources: (r.claimSources || []).slice(0, MAX_SOURCES).map((s) => clean(s, 40)),
    viaOcr: Boolean(r.viaOcr),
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
  if (!obj || typeof obj !== 'object' || (obj.schema !== 1 && obj.schema !== 2)) return null;
  if (typeof obj.id !== 'string' || !obj.id) return null;
  if (typeof obj.ts !== 'string' || Number.isNaN(Date.parse(obj.ts))) return null;
  if (!KNOWN_CLAIMS.includes(obj.claim)) return null;
  if (!Object.prototype.hasOwnProperty.call(REASONS, obj.reason)) return null;
  return {
    schema: 2,
    id: clean(obj.id, 64),
    ts: obj.ts,
    asin: clean(obj.asin, 10),
    pageUrl: clean(obj.pageUrl, 200),
    claim: obj.claim,
    claimPhrase: clean(obj.claimPhrase, 60),
    claimSources: Array.isArray(obj.claimSources) ? obj.claimSources.slice(0, MAX_SOURCES).map((s) => clean(s, 40)) : [],
    viaOcr: obj.viaOcr === true,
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

// ---- ocr-client ----
// Content-script side of OCR: one port to the service worker per job. Messages carry text only.
const OCR_PORT = 'claimcheck-ocr';
const MAX_LINES = 300;
const cleanLines = (lines) => (Array.isArray(lines) ? lines.slice(0, MAX_LINES).filter((l) => l && typeof l.t === 'string').map((l) => ({ t: l.t.slice(0, 200), c: Number(l.c) || 0 })) : null);
/**
 * handlers: { onProgress({pass,index,total}), onText({pass,index,text,confidence,lines}), onFound({index,kinds}), onDone({found,kinds,scanned}), onError(code) }.
 * job: optional { want: {ingredients, nutrition, disclaimer}, skip: [1-based image indices already read] }.
 * Returns { cancel }. Cancel stops the job and calls no handler.
 */
function startOcr(urls, handlers, api = globalThis.chrome, job = null) {
  let finished = false;
  let port = null;
  const fail = (code) => { if (finished) return; finished = true; handlers.onError(code); };
  try {
    port = api.runtime.connect({ name: OCR_PORT });
  } catch (e) {
    Promise.resolve().then(() => fail('unavailable'));
    return { cancel() { finished = true; } };
  }
  port.onMessage.addListener((msg) => {
    if (finished || !msg || typeof msg !== 'object') return;
    if (msg.type === 'progress') handlers.onProgress({ pass: msg.pass, index: msg.index, total: msg.total });
    else if (msg.type === 'text' && typeof msg.text === 'string') {
      const lines = cleanLines(msg.lines);
      handlers.onText({ pass: msg.pass, index: msg.index, text: msg.text, confidence: Number(msg.confidence) || 0, ...(lines ? { lines } : {}) });
    } else if (msg.type === 'found') handlers.onFound({ index: msg.index, kinds: Array.isArray(msg.kinds) ? msg.kinds.map(String) : ['ingredients'] });
    else if (msg.type === 'done') { finished = true; handlers.onDone({ found: Boolean(msg.found), kinds: Array.isArray(msg.kinds) ? msg.kinds.map(String) : [], scanned: Number(msg.scanned) || 0 }); }
    else if (msg.type === 'error') fail(String(msg.error || 'failed').slice(0, 40));
  });
  port.onDisconnect.addListener(() => fail('disconnected'));
  port.postMessage({ type: 'start', urls, ...(job && job.want ? { want: job.want } : {}), ...(job && job.skip ? { skip: job.skip } : {}) });
  return { cancel() { if (finished) return; finished = true; try { port.disconnect(); } catch (e) { /* already closed */ } } };
}

// ---- ui ----
// Shadow DOM UI. Built with createElement and textContent only: page text is never parsed as markup.
// This module renders what evaluate() decided; it contains no tier logic.

const STRINGS = {
  title: 'ClaimCheck',
  subtitle: "Reads this page on your device. Nothing is sent anywhere.",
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
  footer: 'Text only. Not legal advice.',
  descriptionCaution: 'This claim appears only in the description, which sometimes covers other variants.',
  imageCaution: 'Read from the pack image by OCR; it may contain errors.',
  reading: 'Reading pack images',
  refining: 'Refining the read of the ingredients image',
  quickRead: 'Quick read (lower accuracy)',
  refinedRead: 'Refined read',
  ocrLabel: 'Read from pack image (OCR) \u2014 may contain errors',
  noneFound: 'Could not find an ingredients list in pack images — could not verify',
  failed: 'Pack images could not be read',
  autoOff: 'Auto-read pack images is off in options',
  cancelled: 'Reading pack images was cancelled',
  readImages: 'Read pack images',
  reread: 'Re-read',
  compare: 'Compare with pack',
  comparing: 'Checking pack',
  matchPack: 'Ingredients match pack (read by OCR \u2014 check the photo)',
  consistentPack: 'Consistent with claim (read from pack \u2014 check the photo)',
  packRead: 'Read on the pack:',
  packNutritionTitle: 'Nutrition from pack (read by OCR \u2014 check the photo)',
  packNutritionNote: 'Only rows read clearly are shown. Unclear rows are left out.',
  packNutritionNone: 'No nutrition table was read clearly from the pack images.',
  checkingPack: 'Checking pack images\u2026',
  partialRead: 'Pack ingredients read only in part; not compared',
  differsTag: 'differs',
  disclaimerPack: 'The pack image shows \'Contains naturally occurring sugars\' (read by OCR).',
  disclaimerNone: 'The statement "CONTAINS NATURALLY OCCURRING SUGARS" that Reg 6(1)(b) asks for when sugars are naturally present was not found on the page or the pack images read (OCR may miss small text).',
  rulesLabel: 'ClaimCheck rules',
  differs: 'Differs from pack text read by OCR. OCR may contain errors; check the photo.',
  sameAsPack: 'No differences found against the pack text read by OCR. OCR may contain errors; check the photo.',
  onPack: 'On the pack image, not in the page text:',
  onPage: 'In the page text, not on the pack image:',
  packDiffer: 'Page ingredients vs pack image: they differ (read by OCR; check the photo).',
  packDifferWhy: 'The page text and the pack should list the same ingredients; the claims above were checked against the page text.',
  openImage: 'Open the pack image',
  why: 'Why / rule used',
  notCheckable: 'Not checkable from page text',
  minorNotes: 'Minor notes',
  organicLogo: "FSSAI's organic logo (Jaivik Bharat) is optional on the pack and is not verified here."
};

const REASON_TEXT = {
  'no-ingredients': 'Cannot check: no ingredients text on this page. The label may be in images. Check the pack photo.',
  'no-nutrition': 'Cannot check: nutrition not on page',
  'nutrition-basis-unclear': 'Cannot check: the value is on the page but not stated per 100 g or per 100 ml',
  'needs-declared-value': 'Cannot check: cholesterol needs a declared value (at most 5 mg per 100 g for "free", 20 mg for "low"); none on this page',
  'read-error': 'Cannot check: ClaimCheck could not read this page',
  'ocr-low-confidence': 'Could not verify: the pack image text was read with low confidence. Check the pack photo.'
};
const KIND_TEXT = {
  sweetener: 'sweetener',
  'sugar-like': 'sugar-like',
  debatable: 'debatable (not counted as added sugar)',
  'acidity-regulator': 'acidity regulator in most products'
};
const SOURCE_TEXT = { 'important-information': 'Important information', 'product-description': 'Product description', 'aplus-text': 'A+ text', 'product-details': 'Product details', ocr: 'Pack image (OCR)' };
const DISCLAIMER_TEXT = { disclaimer: STRINGS.disclaimer, 'disclaimer-pack': STRINGS.disclaimerPack, 'disclaimer-none': STRINGS.disclaimerNone };
const SYMBOL = { mismatch: '!', note: 'i', info: 'i', 'cannot-check': '?', none: '\u2713' };
const MAX_TERMS_SHOWN = 3;
const MAX_DIFF_SHOWN = 3;
const ATTR_OK = /^(class|role|type|aria-[a-z-]+|data-cc-[a-z-]+|tabindex|open|for|id|name|value|maxlength|rows|checked)$/;
const ATTR_DENY = /^(on.*|href|src|srcdoc|style)$/i;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap { font: 13px/1.45 system-ui, sans-serif; color: #1a1a1a; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: min(380px, 92vw); }
button { font: inherit; cursor: pointer; }
button:focus-visible, summary:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid #0b57d0; outline-offset: 2px; }
.pill { background: #fff; color: #1a1a1a; border: 1px solid #5f6368; border-radius: 999px; padding: 5px 12px; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.pill[data-cc-top="mismatch"] { border-color: #9a3b00; border-width: 2px; background: #fde7d9; }
.pill[data-cc-top="note"] { border-color: #0b57d0; border-width: 2px; background: #e8f0fe; }
.pill[data-cc-top="pass"] { border-color: #1e6b35; background: #eaf6ee; }
.pill[data-cc-top="minor"], .pill[data-cc-top="nothing"] { border-color: #5f6368; color: #404040; }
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
.tag { margin: 0 0 2px; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .03em; color: #6b2800; }
.small { font-size: 12px; color: #404040; margin: 4px 0 0; }
mark { background: #ffe08a; color: #000; padding: 0 2px; border-radius: 2px; }
details { margin-top: 6px; font-size: 12px; }
summary { cursor: pointer; }
.rule p { margin: 4px 0; }
.form { margin-top: 6px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.form textarea { width: 100%; font: inherit; }
.actions { display: flex; gap: 6px; }
.group { border-top: 1px solid #c4c7c5; padding-top: 6px; margin-top: 6px; }
.group .block { border-top: 0; padding: 4px 0; }
.block.none .sym { display: none; }
.unverified { font-style: italic; }
details.notcheck, details.minor { border-top: 1px solid #c4c7c5; padding-top: 6px; margin-top: 6px; }
.claimhead { font-size: 13px; margin: 0 0 4px; }
.alert { border: 2px dashed #6a3fa0; background: #f3ecfb; border-radius: 6px; padding: 6px 8px; margin: 6px 0; }
.pill[data-cc-differ="1"] { border-style: dashed; border-color: #6a3fa0; }
.chip { display: inline-block; border: 1px solid #5f6368; border-radius: 999px; padding: 0 8px; margin: 0 4px 2px 0; font-size: 11px; background: #f1f3f4; }
pre.snip { white-space: pre-wrap; font: 12px/1.4 ui-monospace, monospace; background: #f6f6f6; padding: 4px; margin: 4px 0; }
.matchnote { border: 1px solid #1e6b35; background: #eaf6ee; border-radius: 6px; padding: 6px 8px; margin: 6px 0; }
table.nut { border-collapse: collapse; font-size: 12px; margin: 4px 0; }
table.nut th, table.nut td { border: 1px solid #c4c7c5; padding: 1px 6px; text-align: left; }
table.nut tr[data-cc-differs="1"] td { background: #fde7d9; }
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
  if (terms.length > shown.length) parts.push(` +${terms.length - shown.length} more`);
  return parts;
}

/** First 3 terms joined by "; ", then " +N more". */
const diffList = (terms) => terms.slice(0, MAX_DIFF_SHOWN).join('; ') + (terms.length > MAX_DIFF_SHOWN ? ` +${terms.length - MAX_DIFF_SHOWN} more` : '');
const flat = (parts) => parts.map((p) => (typeof p === 'string' ? p : p.mark)).join('');
const stripDot = (s) => String(s || '').replace(/\.\s*$/, '');
const srcLabel = (r) => { const s = [...new Set(r.claimSources || [])]; return s.length ? ` (${s.join(', ')})` : ''; };
const labelSays = (r) => `label says '${r.claimPhrase}'${srcLabel(r)}`;
const LabelSays = (r) => `Label says '${r.claimPhrase}'${srcLabel(r)}`;
/** The clause to cite in one line, taken from the rule's citation (for example "Schedule I item 2" or "Reg 6(3)"). */
function clauseOf(r) {
  const m = /(Schedule [IV]+ item \d+|Reg \d+(?:\([a-z0-9]+\))*)/.exec((r.rule && r.rule.citation) || '');
  return m ? m[1] : '';
}
const WHY = {
  'no-added-sugar': "FSSAI allows 'no added sugar' only if no sugars (sugar, jaggery, honey, syrups) and no sugar-containing ingredients (jam, sweetened chocolate) are added (Reg 6(1)(a)).",
  'no-preservatives': "FSSAI allows 'no preservatives' only if none was added and none comes in through an ingredient (Reg 6(3)).",
  'no-added-salt': "FSSAI allows 'no added salt' only if no sodium salts, and no ingredient that contains them, are added (Reg 6(2)).",
  vegan: 'A vegan food has nothing of animal origin in it or used at any stage of making it (Vegan Foods Regulations, Reg 2(1)(a)).',
  'natural:composite': "FSSAI allows 'natural' only for a single food with nothing added; a mixed food may say 'made from natural ingredients' only if every ingredient qualifies (Schedule V, item 1).",
  'natural:synthetic': "'Made from natural ingredients' needs every ingredient to come from a natural source; synthetic or artificial ones do not qualify (Schedule V, item 1(c)).",
  'natural:barred': 'Schedule V item 1 (second proviso) bars this kind of phrase on a label.',
  'pure:compound': "FSSAI allows 'pure' only for a single-ingredient food with nothing added; a compound food may say 'made with pure ingredients' only if every ingredient is pure (Schedule V, item 3).",
  fresh: "FSSAI allows 'fresh' only for food not processed beyond washing, peeling, chilling, trimming, cutting or irradiation up to 1 kGy; 'frozen from fresh' is allowed (Schedule V, item 2).",
  'high-protein': "FSSAI allows 'high protein' only at 20% of the RDA per 100 g (9.2 g with the 46 g reference), or on one of the other listed bases (Schedule I item 11).",
  'protein-source': "FSSAI allows 'source of protein' only at 10% of the RDA per 100 g (4.6 g with the 46 g reference), or on one of the other listed bases (Schedule I item 11)."
};
const NOTE_WHY = {
  'no-added-sugar': 'These ingredients are sugar-like or borderline, and the rule does not clearly count them as added sugar (Reg 6(1)(a)).',
  'no-preservatives': 'These ingredients act as preservatives in some products and not in others (Reg 6(3)).',
  'no-added-salt': 'These ingredients may contain sodium salts (Reg 6(2)).'
};
/** One line of rule text: the first sentence of the rule, plus its clause. */
function ruleLine(r) {
  if ((r.claim === 'high-protein' || r.claim === 'protein-source') && r.check === 'nutrition') return WHY[r.claim];
  const t = (r.rule && r.rule.text) || '';
  const first = /^(.+?\.)(?:\s|$)/.exec(t);
  const c = clauseOf(r);
  return first ? `${stripDot(first[1])}${c ? ` (${c})` : ''}.` : (WHY[r.claim] || '');
}
const OCR_CAVEAT = 'Read from the pack image by OCR; it may contain errors.';
const DESC_CAVEAT = 'This claim appears only in the description, which sometimes covers other variants.';
function actionLine(r) {
  const caveat = r.viaOcr || r.confidence === 'from-image' ? OCR_CAVEAT : r.confidence === 'stated-in-description' ? DESC_CAVEAT : '';
  return caveat ? `${STRINGS.checkPhoto} ${caveat}` : STRINGS.checkPhoto;
}
/** "fat 30 g per 100 g (needs at most 3 g)" becomes "fat is 30 g per 100 g (needs at most 3 g)". */
function valueClause(text) {
  return text.replace(/^([a-z][a-z ()/-]*?) (?=\d)/i, (m, n) => (/\bgives\b/.test(n) ? m : `${n} is `));
}
function sweetenerName(t) {
  const m = /^Contains (.+?) \(a sweetener/.exec(t.text);
  return m ? m[1] : t.text;
}
const FAMILY_NOTE = {
  advisory: (t) => { const m = /^Advisory "(.+?)":/.exec(t); return { y: [`ingredients carry the advisory "${m ? m[1] : t}"`], why: 'A cross-contact advisory is about unintended presence, which Reg 3(4) of the Vegan Foods Regulations treats separately; it may not make the food non-vegan.' }; },
  ambiguous: (t) => { const m = /^(.+?) could be animal-derived/.exec(t); return { y: ['ingredients list ', { mark: m ? m[1] : t }, ' (could be animal-derived)'], why: 'Some additives and flavours come from plants or animals, and the page does not say which (Reg 2(1)(a)).' }; },
  'plant-based': (t) => ({ y: [stripDot(t)], why: "The Vegan Foods Regulations define 'vegan', not 'plant-based', so this wording is not checked against them (Reg 2(1)(a))." }),
  qualifier: (t) => { const m = /^"(.+?)" describes/.exec(t); return { y: [`'${m ? m[1] : t}' describes one ingredient of a composite food, not the whole food`], why: 'Calling one ingredient natural is allowed; the food itself is not called natural (Schedule V, item 1(c)).' }; },
  'unknown-origin': (t) => { const m = /^(.+?): could not tell/.exec(t); return { y: ['ingredients list ', { mark: m ? m[1] : t }, ' (natural source unclear)'], why: "'Made from natural ingredients' needs every ingredient to come from a natural source (Schedule V, item 1(c))." }; },
  brand: () => ({ y: ['the word may be part of a brand name'], why: 'Where a brand name is likely to mislead, a front-of-pack disclaimer is required (Reg 4(7)); the page text cannot show whether there is one.' }),
  'pure-ingredient': (t) => { const m = /^"(.+?)" appears/.exec(t); return { y: [`'${m ? m[1] : t}' appears to describe one ingredient, not the whole food`], why: "'Pure' on a compound food is allowed only as 'made with pure ingredients' (Schedule V, item 3(b))." }; },
  'pure-ingredients': () => ({ y: ['the page cannot show that every ingredient is a single pure food'], why: "'Made with pure ingredients' needs every ingredient to be pure (Schedule V, item 3(b))." }),
  fresh: () => ({ y: ['the ingredient list suggests some processing'], why: WHY.fresh })
};
/**
 * The message for one result, in three lines:
 *   head: "Label says X (source) \u2014 but Y." (parts: strings and {mark} words)
 *   why: the rule in plain words
 *   action: what to do, with at most one caveat
 * tag is the small tier label ("Apparent inconsistency", "Possible mismatch"), shown apart from the sentence.
 */
function resultMessage(r) {
  const apparent = r.wording === 'apparent';
  const out = (head, why = '', action = '', tag = '') => ({ tag, head, why, action });
  const mismatchTag = apparent ? 'Apparent inconsistency' : `Possible mismatch${r.viaOcr ? ' (from image)' : ''}`;
  if (r.tier === 'mismatch') {
    if (r.detail) {
      const t = r.fromPack ? `the pack image shows ${r.detail.text}` : valueClause(r.detail.text);
      return out([`${LabelSays(r)} \u2014 but ${stripDot(t)}.`], ruleLine(r), actionLine(r), mismatchTag);
    }
    const found = r.terms.find((x) => x.kind === 'composite' || x.kind === 'compound');
    if (found) {
      const n = (/^(\d+) ingredients/.exec(found.text) || [])[1];
      return out([`${LabelSays(r)} \u2014 but this is a ${found.kind} food${n ? ` with ${n} ingredients` : ''}.`], WHY[`${r.claim}:${found.kind === 'composite' ? 'composite' : 'compound'}`], actionLine(r), mismatchTag);
    }
    if (r.terms.some((x) => x.kind === 'barred')) return out([`${LabelSays(r)} \u2014 but the regulation bars this phrase.`], WHY['natural:barred'], actionLine(r), mismatchTag);
    const why = r.claim === 'natural' ? WHY['natural:synthetic'] : WHY[r.claim] || ruleLine(r);
    return out([`${LabelSays(r)} \u2014 but ingredients list `, ...termParts(r.terms, false), '.'], why, actionLine(r), mismatchTag);
  }
  if (r.tier === 'note') {
    const k = r.detail && r.detail.kind;
    if (k === 'disclaimer' || k === 'disclaimer-pack' || k === 'disclaimer-none') {
      const stmt = "'Contains naturally occurring sugars'";
      const why = 'FSSAI asks for this statement when sugars are naturally present (Reg 6(1)(b)).';
      const tail = k === 'disclaimer' ? ' It may be on the pack.' : k === 'disclaimer-none' ? ' OCR may miss small text.' : '';
      if (r.terms.length) return out([`Note: ${labelSays(r)} \u2014 ingredients also list `, ...termParts(r.terms, true), '.'], `${NOTE_WHY[r.claim] || ''} ${why}${tail}`.trim(), actionLine(r));
      const y = k === 'disclaimer-pack' ? `the pack image shows ${stmt} (read by OCR)`
        : k === 'disclaimer-none' ? `${stmt} was not found on the page or the pack images read`
          : `the page text doesn't show ${stmt}`;
      return out([`Note: ${labelSays(r)} \u2014 ${y}.`], why + tail, k === 'disclaimer-pack' ? '' : actionLine(r));
    }
    if (r.terms.length) return out([`Note: ${labelSays(r)} \u2014 ingredients also list `, ...termParts(r.terms, true), '.'], NOTE_WHY[r.claim] || ruleLine(r), actionLine(r));
    const items = (r.detail && r.detail.items) || [];
    if (apparent && items.length) {
      const fm = items.map((i) => (FAMILY_NOTE[i.kind] ? FAMILY_NOTE[i.kind](i.text) : null));
      if (fm.every(Boolean)) {
        const y = [];
        fm.forEach((f, i) => { if (i) y.push('; '); y.push(...f.y); });
        return out([`Note: ${labelSays(r)} \u2014 `, ...y, '.'], fm[0].why, actionLine(r));
      }
    }
    const text = stripDot(r.detail.text).replace(/^Borderline: /, 'borderline: ');
    return out([`Note: ${labelSays(r)} \u2014 ${text}.`], r.check === 'nutrition' ? ruleLine(r) : '', actionLine(r));
  }
  if (r.tier === 'info') {
    return out([`Info: ${labelSays(r)} \u2014 ingredients contain `, ...r.terms.flatMap((t, i) => [...(i ? [', '] : []), "'", { mark: sweetenerName(t) }, "'"]), ' (a sweetener, not a sugar).'],
      'Sweeteners and polyols are not sugars (Reg 2(1)(o)), so they do not conflict with the claim.');
  }
  if (r.tier === 'cannot-check') {
    if (r.reason === 'rule-note' || r.reason === 'needs-lab') {
      const y = stripDot(r.detail.text).replace(/^Cannot check( from (?:label|page) text)?:\s*/i, '');
      return out([`Can't check '${r.claimPhrase}' from page text \u2014 ${y}.`]);
    }
    const Y = {
      'no-ingredients': 'no ingredients text on this page (the label may be in images)',
      'no-nutrition': 'no nutrition values on this page',
      'nutrition-basis-unclear': 'the value is on the page but not stated per 100 g or per 100 ml',
      'needs-declared-value': 'no declared cholesterol value on this page (needs at most 5 mg per 100 g for "free", 20 mg for "low")',
      'read-error': 'ClaimCheck could not read this page'
    };
    if (r.reason === 'ocr-low-confidence') return out([`Can't verify '${r.claimPhrase}' \u2014 the pack image text was read with low confidence.`], '', STRINGS.checkPhoto);
    return out([`Can't check '${r.claimPhrase}' from page text \u2014 ${Y[r.reason] || Y['read-error']}.`], '', r.reason === 'no-ingredients' ? STRINGS.checkPhoto : '');
  }
  if (r.fromPack) return out([`\u2713 ${LabelSays(r)} \u2014 pack image shows ${r.detail ? r.detail.text : 'a value within the limit'}, which meets the limit.`], '', `${OCR_CAVEAT} ${STRINGS.checkPhoto}`);
  return out([`\u2713 ${LabelSays(r)} \u2014 no conflict found in the ${r.check === 'nutrition' ? 'nutrition' : 'ingredients'} on this page.`]);
}
const resultSentence = (r) => resultMessage(r).head;
const HEAD_RANK = { mismatch: 0, note: 1, none: 2, info: 3, 'cannot-check': 4 };
const BUCKET_ORDER = ['mismatch', 'note', 'pass', 'pending', 'minor', 'nothing'];
const PENDING_REASONS = new Set(['no-nutrition', 'nutrition-basis-unclear', 'needs-declared-value']);
// A nutrient claim waits on the pack read while a job that looks for nutrition is running; once it settles the claim shows its final state.
const isPending = (head, job) => head.tier === 'cannot-check' && head.check === 'nutrition' && PENDING_REASONS.has(head.reason) && Boolean(job) && job.phase === 'running' && job.nutrition !== false;
const QUALIFIER_NOTE = /composite food; the food itself is not called natural/;
// Minor: an info-only claim (for example a compliant sweetener) or a natural-claim note that only says a word describes one ingredient of a composite food (e.g. "natural antioxidants").
const isMinorNote = (r) => r.tier === 'note' && r.claim === 'natural' && QUALIFIER_NOTE.test((r.detail && r.detail.text) || '');
/**
 * One card per claim. head is the strongest real result (mismatch, note, info, consistent) or, when the claim has no real
 * result, its cannot-check result. unverified holds the cannot-check results that sit under a real headline.
 * bucket: mismatch | note | pass | minor | nothing.
 */
function summarizeClaims(results, job) {
  const map = new Map();
  for (const r of results) {
    if (!map.has(r.claim)) map.set(r.claim, []);
    map.get(r.claim).push(r);
  }
  return [...map.values()].map((rs) => {
    const sorted = [...rs].sort((a, b) => HEAD_RANK[a.tier] - HEAD_RANK[b.tier]);
    const real = sorted.filter((r) => r.tier !== 'cannot-check');
    const head = sorted[0];
    const bucket = head.tier === 'mismatch' ? 'mismatch'
      : head.tier === 'info' ? 'minor'
        : head.tier === 'note' ? (real.every(isMinorNote) ? 'minor' : 'note')
        : head.tier === 'none' ? 'pass' : isPending(head, job) ? 'pending' : 'nothing';
    return { claim: head.claim, head, real, unverified: sorted.filter((r) => r.tier === 'cannot-check' && real.length), blocks: real.length ? real : sorted, bucket };
  });
}
/** Short badge text by the strongest tier present. Never "cannot check" while any claim has a real result. */
function badgeSummary(cards) {
  const n = (b) => cards.filter((c) => c.bucket === b).length;
  const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  if (n('mismatch')) return plural(n('mismatch'), 'possible mismatch', 'possible mismatches');
  if (n('note')) return plural(n('note'), 'note', 'notes');
  if (n('pass')) return '\u2713 ' + plural(n('pass'), 'check passed', 'checks passed') + (cards.filter((c) => c.bucket === 'pass').every((c) => c.head.fromPack) ? ' (pack read by OCR)' : '');
  if (n('pending')) return STRINGS.checkingPack;
  if (n('minor')) return plural(n('minor'), 'minor note', 'minor notes');
  return 'Nothing checkable';
}
const pillText = (cards) => 'ClaimCheck: ' + badgeSummary(cards);
// Short names for the parts of a claim that page text can never settle.
function unverifiedName(r) {
  if (r.claim === 'vegan') return 'vegan logo, animal testing';
  if (r.claim === 'organic') return 'organic certification';
  return {
    'needs-lab': 'a lab test',
    'no-nutrition': 'nutrition values (not on the page)',
    'nutrition-basis-unclear': 'nutrition values (basis not stated)',
    'needs-declared-value': 'a declared cholesterol value',
    'no-ingredients': 'ingredients (not on the page)',
    'ocr-low-confidence': 'pack image text (low confidence)'
  }[r.reason] || 'part of this claim (see Why / rule used)';
}
function unverifiedLine(rs) {
  return 'Not checkable from text: ' + [...new Set(rs.map(unverifiedName))].join(', ');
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

function ruleDetails(doc, rule, unverified = []) {
  const d = el(doc, 'details', { cls: 'rule' });
  d.appendChild(el(doc, 'summary', { text: STRINGS.why }));
  d.appendChild(el(doc, 'p', { text: 'Rule used: ' + rule.title }));
  d.appendChild(el(doc, 'p', { text: rule.text }));
  d.appendChild(el(doc, 'p', { text: rule.citation }));
  if (rule.id === 'R-PROTEIN' || rule.id === 'R-PROTEIN-SOURCE') d.appendChild(el(doc, 'p', { text: STRINGS.rdaNote }));
  for (const r of unverified) d.appendChild(el(doc, 'p', { text: flat(resultSentence(r)) }));
  return d;
}
const titleMentionText = (v) => `Title mentions "${v}"; basis not stated`;
function nutritionJobNote(doc, body, r, ctx, facts) {
  if (r.check !== 'nutrition' || !ctx.job) return;
  if (ctx.job.phase === 'running') body.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.reading}\u2026`, attrs: { role: 'status' } }));
  else if (ctx.job.phase === 'failed' && !(facts.packNutrition && facts.packNutrition.rows && facts.packNutrition.rows.length)) body.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.failed }));
  else if (ctx.job.phase === 'done' && !(facts.packNutrition && facts.packNutrition.rows && facts.packNutrition.rows.length)) body.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.packNutritionNone }));
}

function buildBlock(doc, r, ctx, facts, uid) {
  const block = el(doc, 'div', { cls: 'block ' + r.tier });
  const row = el(doc, 'div', { cls: 'row' });
  row.appendChild(el(doc, 'span', { cls: 'sym', text: SYMBOL[r.tier], attrs: { 'aria-hidden': 'true' } }));
  const body = el(doc, 'div');
  const msg = resultMessage(r);
  if (msg.tag) body.appendChild(el(doc, 'p', { cls: 'tag', text: msg.tag }));
  body.appendChild(sentence(doc, msg.head));
  if (msg.why) body.appendChild(el(doc, 'p', { cls: 'small why', text: msg.why }));
  if (msg.action) body.appendChild(el(doc, 'p', { cls: 'small act', text: msg.action }));
  if (r.tier === 'cannot-check') body.appendChild(el(doc, 'p', { cls: 'small', text: `Claim: '${r.claimPhrase}'` }));
  const act = ctx.actions || {};
  if (r.fromPack) {
    for (const x of r.fromPack.rows || []) body.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.packRead} "${x.text}" (gallery image ${r.fromPack.imageIndex})` }));
    if (act.openImage) body.appendChild(button(doc, STRINGS.openImage, () => act.openImage(r.fromPack.imageIndex)));
  }
  if (r.claim === 'organic') {
    body.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.organicLogo }));
    if (r.detail && r.detail.mark) body.appendChild(el(doc, 'p', { cls: 'small', text: `Pack image shows "${r.detail.mark}" (read by OCR; logo itself not verified).` }));
  }
  if (r.detail && r.detail.kind === 'disclaimer-pack' && r.detail.imageIndex) {
    body.appendChild(el(doc, 'p', { cls: 'small', text: `Read from gallery image ${r.detail.imageIndex}.` }));
    if (act.openImage) body.appendChild(button(doc, STRINGS.openImage, () => act.openImage(r.detail.imageIndex)));
  }
  if (r.titleMention) body.appendChild(el(doc, 'p', { cls: 'small', text: titleMentionText(r.titleMention) }));
  if (r.tier === 'cannot-check') nutritionJobNote(doc, body, r, ctx, facts);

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
  return block;
}

function button(doc, text, onClick) {
  const b = el(doc, 'button', { cls: 'btn', text, attrs: { type: 'button' } });
  b.addEventListener('click', onClick);
  return b;
}
function highlighted(doc, text, terms) {
  const p = el(doc, 'p', { cls: 'small' });
  for (const part of highlightParts(text, terms)) {
    p.appendChild(part.mark ? el(doc, 'mark', { text: part.text }) : doc.createTextNode(part.text));
  }
  return p;
}
function ocrStatus(doc, d, facts, ctx) {
  const ocr = ctx.ocr || { phase: 'idle' };
  const act = ctx.actions || {};
  if (ocr.phase === 'running') {
    const where = ocr.index ? ` (image ${ocr.index} of ${ocr.total})` : '';
    d.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.reading}\u2026${where}`, attrs: { role: 'status' } }));
    d.appendChild(button(doc, STRINGS.cancel, () => act.cancel && act.cancel()));
  } else if (ocr.phase === 'none') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.noneFound }));
    d.appendChild(button(doc, STRINGS.reread, () => act.reread && act.reread()));
  } else if (ocr.phase === 'failed') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.failed }));
    d.appendChild(button(doc, STRINGS.reread, () => act.reread && act.reread()));
  } else if (ocr.phase === 'off' || ocr.phase === 'cancelled') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: ocr.phase === 'off' ? STRINGS.autoOff : STRINGS.cancelled }));
    d.appendChild(button(doc, STRINGS.readImages, () => act.read && act.read()));
  }
}
function compareView(doc, d, facts, ctx) {
  const cmp = ctx.compare || { phase: 'idle' };
  const act = ctx.actions || {};
  if (cmp.phase === 'idle') {
    d.appendChild(button(doc, STRINGS.compare, () => act.compare && act.compare()));
  } else if (cmp.phase === 'running') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.comparing + '\u2026', attrs: { role: 'status' } }));
    d.appendChild(button(doc, STRINGS.cancel, () => act.cancel && act.cancel()));
  } else if (cmp.phase === 'done') {
    const diff = cmp.diff || { onlyOnPack: [], onlyOnPage: [] };
    const none = !diff.onlyOnPack.length && !diff.onlyOnPage.length;
    d.appendChild(el(doc, 'p', { cls: 'small', text: none ? (cmp.partial ? STRINGS.partialRead : STRINGS.sameAsPack) : STRINGS.differs }));
    if (cmp.imageIndex && act.openImage) d.appendChild(button(doc, STRINGS.openImage, () => act.openImage(cmp.imageIndex)));
    if (diff.onlyOnPack.length) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPack + ' ' + diffList(diff.onlyOnPack) }));
    if (diff.onlyOnPage.length) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPage + ' ' + diffList(diff.onlyOnPage) }));
    if (cmp.imageIndex) d.appendChild(el(doc, 'p', { cls: 'small', text: `Pack text read from gallery image ${cmp.imageIndex}.` }));
    if (cmp.snippet) d.appendChild(el(doc, 'pre', { cls: 'snip', text: cmp.snippet }));
  } else {
    d.appendChild(el(doc, 'p', { cls: 'small', text: cmp.phase === 'none' ? STRINGS.noneFound : STRINGS.failed }));
    d.appendChild(button(doc, STRINGS.compare, () => act.compare && act.compare()));
  }
}
function buildIngredients(doc, facts, results, ctx) {
  const src = facts.ingredients.source;
  const ocr = ctx.ocr || { phase: 'idle' };
  const d = el(doc, 'details', { attrs: !src || src === 'ocr' || (ctx.compare && ctx.compare.phase !== 'idle') ? { open: '' } : {} });
  const terms = [];
  for (const r of results) for (const t of r.terms || []) { const w = t.mark || (r.tier === 'info' ? '' : t.text); if (w) terms.push(w); }
  if (!src) {
    d.appendChild(el(doc, 'summary', { text: 'Ingredients text read from this page' }));
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.noIngredients }));
    ocrStatus(doc, d, facts, ctx);
  } else if (src === 'ocr') {
    d.appendChild(el(doc, 'summary', { text: 'Ingredients read from the pack image' }));
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.ocrLabel + (ocr.imageIndex ? ` (gallery image ${ocr.imageIndex})` : '') }));
    const tag = ocr.refined ? STRINGS.refinedRead : STRINGS.quickRead;
    d.appendChild(el(doc, 'p', { cls: 'small', text: tag + (ocr.phase === 'running' && !ocr.refined ? '. ' + STRINGS.refining + '\u2026' : ''), attrs: { role: 'status' } }));
    d.appendChild(highlighted(doc, facts.ingredients.text, terms));
    if (facts.ingredients.snippet) d.appendChild(el(doc, 'pre', { cls: 'snip', text: facts.ingredients.snippet }));
    if (ocr.phase === 'running') d.appendChild(button(doc, STRINGS.cancel, () => ctx.actions && ctx.actions.cancel && ctx.actions.cancel()));
    else d.appendChild(button(doc, STRINGS.reread, () => ctx.actions && ctx.actions.reread && ctx.actions.reread()));
  } else {
    d.appendChild(el(doc, 'summary', { text: `Ingredients text read from this page (source: ${SOURCE_TEXT[src]})` }));
    d.appendChild(highlighted(doc, facts.ingredients.text, terms));
    if (facts.ingredients.truncated) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.shortened }));
    if (facts.imageUrls && facts.imageUrls.length && ctx.actions && ctx.actions.compare) compareView(doc, d, facts, ctx);
  }
  const m = facts.meta || {};
  const bits = [];
  if (m.manufacturer) bits.push('Manufacturer: ' + m.manufacturer);
  if (m.genericName) bits.push('Generic name: ' + m.genericName);
  if (bits.length) d.appendChild(el(doc, 'p', { cls: 'small', text: bits.join(', ') }));
  return d;
}
/** Footer: the public name of the rules and the first 7 characters of the rules file's sha256. */
function footerText(info) {
  const sha = String((info && info.rulesSha256) || '').slice(0, 7);
  return `${STRINGS.footer} Rules: ${STRINGS.rulesLabel} ${sha}.`;
}
const fmtValue = (x) => String(Math.round(x * 1000) / 1000);
// Page values come in rule units (g, energy kcal or kJ, cholesterol mg); they are shown in the unit the pack row used.
function inUnit(ruleValue, key, unit) {
  if (key === 'energy-kcal' || key === 'energy-kj' || key === 'cholesterol') return key === 'cholesterol' && unit === 'g' ? ruleValue / 1000 : ruleValue;
  return unit === 'mg' ? ruleValue * 1000 : unit === 'mcg' ? ruleValue * 1e6 : ruleValue;
}
const TOLERANCE = { 'energy-kcal': 5, 'energy-kj': 20, cholesterol: 1, sodium: 0.005 };
/** True when a page value and a pack value (both in rule units) differ by more than a small tolerance. */
function valuesDiffer(key, a, b) {
  const abs = TOLERANCE[key] != null ? TOLERANCE[key] : 0.1;
  return Math.abs(a - b) > Math.max(abs, 0.05 * Math.max(Math.abs(a), Math.abs(b)));
}
/** Rows for the pack nutrition table: [{ name, pack, serve, page, differs }] with display strings. Pure. */
function packNutritionRows(pack, nutritionTexts) {
  if (!pack || !Array.isArray(pack.rows)) return [];
  const page = parseNutrition(nutritionTexts || []).found;
  return pack.rows.map((r) => {
    const p = page[r.rule.key];
    const pageVal = p && p.basis === 'per-100' ? p.value : null;
    return {
      key: r.rule.key, name: r.name,
      pack: `${fmtValue(r.per100.value)} ${r.per100.unit}`,
      serve: r.perServe ? `${fmtValue(r.perServe.value)} ${r.perServe.unit}` : '',
      page: pageVal == null ? '' : `${fmtValue(inUnit(pageVal, r.rule.key, r.per100.unit))} ${r.per100.unit}`,
      differs: pageVal != null && valuesDiffer(r.rule.key, pageVal, r.rule.value)
    };
  });
}
function buildPackNutrition(doc, facts, ctx) {
  const pack = facts.packNutrition;
  const rows = packNutritionRows(pack, facts.nutritionTexts);
  if (!rows.length) return null;
  const d = el(doc, 'details', { cls: 'packnut', attrs: { open: '' } });
  d.appendChild(el(doc, 'summary', { text: STRINGS.packNutritionTitle }));
  const withServe = rows.some((r) => r.serve);
  const withPage = rows.some((r) => r.page);
  const head = ['Nutrient', `Pack ${pack.basis}`, ...(withServe ? ['Pack per serve'] : []), ...(withPage ? [`Page ${pack.basis}`, ''] : [])];
  const table = el(doc, 'table', { cls: 'nut' });
  table.appendChild(el(doc, 'tr', { children: head.map((h) => el(doc, 'th', { text: h })) }));
  for (const r of rows) {
    const cells = [r.name, r.pack, ...(withServe ? [r.serve] : []), ...(withPage ? [r.page, r.differs ? STRINGS.differsTag : ''] : [])];
    table.appendChild(el(doc, 'tr', { attrs: r.differs ? { 'data-cc-differs': '1' } : {}, children: cells.map((c) => el(doc, 'td', { text: c })) }));
  }
  d.appendChild(table);
  d.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.packNutritionNote} Read from gallery image ${pack.imageIndex}.` }));
  if (ctx.actions && ctx.actions.openImage) d.appendChild(button(doc, STRINGS.openImage, () => ctx.actions.openImage(pack.imageIndex)));
  return d;
}
function buildCard(doc, card, ctx, facts, uidBase) {
  const first = card.head;
  const g = el(doc, 'div', { cls: 'group', attrs: { 'data-cc-bucket': card.bucket } });
  g.appendChild(el(doc, 'h3', { cls: 'claimhead', text: `Claim: '${first.claimPhrase}'` }));
  const chips = el(doc, 'div');
  [...new Set(first.claimSources || [])].forEach((label, i) => {
    if (i) chips.appendChild(doc.createTextNode(' \u00b7 '));
    chips.appendChild(el(doc, 'span', { cls: 'chip', text: label }));
  });
  g.appendChild(chips);
  const flagged = card.blocks.some((b) => b.tier === 'mismatch' || b.tier === 'note');
  if (!flagged && first.confidence === 'stated-in-description') g.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.descriptionCaution }));
  if (!flagged && first.confidence === 'from-image') g.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.imageCaution }));
  if (card.bucket === 'pending') {
    g.appendChild(el(doc, 'p', { cls: 'msg', text: STRINGS.checkingPack, attrs: { role: 'status' } }));
    if (first.titleMention) g.appendChild(el(doc, 'p', { cls: 'small', text: titleMentionText(first.titleMention) }));
    g.appendChild(ruleDetails(doc, first.rule, []));
    return g;
  }
  card.blocks.forEach((r, i) => g.appendChild(buildBlock(doc, r, ctx, facts, uidBase + i)));
  if (card.unverified.length) {
    g.appendChild(el(doc, 'p', { cls: 'small unverified', text: unverifiedLine(card.unverified) }));
    for (const r of card.unverified) {
      const slot = el(doc, 'div');
      nutritionJobNote(doc, slot, r, ctx, facts);
      if (slot.firstChild) g.appendChild(slot);
    }
  }
  g.appendChild(ruleDetails(doc, first.rule, card.unverified));
  return g;
}
// The "Not checkable from page text" section remembers whether it was open (chrome.storage.local, key uiState).
const UI_KEY = 'uiState';
const uiState = { open: false, loaded: false, live: null };
const uiArea = () => { const c = globalThis.chrome; return c && c.storage && c.storage.local ? c.storage.local : null; };
function loadOpenState() {
  if (uiState.loaded) return;
  uiState.loaded = true;
  const area = uiArea();
  if (!area) return;
  try {
    Promise.resolve(area.get(UI_KEY)).then((v) => {
      if (v && v[UI_KEY] && v[UI_KEY].notCheckableOpen === true) { uiState.open = true; if (uiState.live) uiState.live.open = true; }
    }).catch(() => {});
  } catch (e) { /* storage unavailable: the section starts collapsed */ }
}
function saveOpenState(open) {
  const area = uiArea();
  if (!area) return;
  try { Promise.resolve(area.set({ [UI_KEY]: { notCheckableOpen: open } })).catch(() => {}); } catch (e) { /* not saved */ }
}
function collapsedGroup(doc, cls, title, cards, ctx, facts, uidStart, persist) {
  const d = el(doc, 'details', { cls, attrs: persist && uiState.open ? { open: '' } : {} });
  d.appendChild(el(doc, 'summary', { text: `${title} (${cards.length})` }));
  let uid = uidStart;
  for (const card of cards) { d.appendChild(buildCard(doc, card, ctx, facts, uid)); uid += card.blocks.length; }
  if (persist) {
    uiState.live = d;
    d.addEventListener('toggle', () => { if (d.open !== uiState.open) { uiState.open = d.open; saveOpenState(d.open); } });
    loadOpenState();
  }
  return d;
}function applyStyles(doc, shadow) {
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

const differAlert = (ctx) => Boolean(ctx.compare && ctx.compare.alert);
function buildWrap(doc, results, facts, ctx, host, shadow, open) {
  const cards = summarizeClaims(results, ctx.job);
  const wrap = el(doc, 'div', { cls: 'wrap' });
  const panel = el(doc, 'div', { cls: 'panel', attrs: { role: 'region', 'aria-label': 'ClaimCheck results' } });
  panel.hidden = !open;
  const top = BUCKET_ORDER.find((b) => cards.some((c) => c.bucket === b)) || 'nothing';
  const pill = el(doc, 'button', { cls: 'pill', text: pillText(cards) + (differAlert(ctx) ? ' · page and pack differ' : ''), attrs: { type: 'button', 'aria-expanded': String(Boolean(open)), 'data-cc-top': top, ...(differAlert(ctx) ? { 'data-cc-differ': '1' } : {}) } });
  pill.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    pill.setAttribute('aria-expanded', String(!panel.hidden));
  });
  const dismiss = el(doc, 'button', { cls: 'btn', text: STRINGS.dismiss, attrs: { type: 'button' } });
  dismiss.addEventListener('click', () => host.remove());
  panel.appendChild(el(doc, 'div', { cls: 'head', children: [el(doc, 'h2', { text: STRINGS.title }), dismiss] }));
  panel.appendChild(el(doc, 'p', { cls: 'sub', text: STRINGS.subtitle }));
  if (differAlert(ctx)) {
    const diff = ctx.compare.diff;
    const alert = el(doc, 'div', { cls: 'alert', attrs: { role: 'status' } });
    alert.appendChild(el(doc, 'p', { cls: 'msg', text: STRINGS.packDiffer }));
    alert.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.packDifferWhy }));
    if (diff.onlyOnPack.length) alert.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPack + ' ' + diffList(diff.onlyOnPack) }));
    if (diff.onlyOnPage.length) alert.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPage + ' ' + diffList(diff.onlyOnPage) }));
    if (ctx.compare.imageIndex) {
      alert.appendChild(el(doc, 'p', { cls: 'small', text: `Pack text read from gallery image ${ctx.compare.imageIndex}.` }));
      if (ctx.actions && ctx.actions.openImage) alert.appendChild(button(doc, STRINGS.openImage, () => ctx.actions.openImage(ctx.compare.imageIndex)));
    }
    panel.appendChild(alert);
  } else if (ctx.compare && ctx.compare.match) {
    const note = el(doc, 'div', { cls: 'matchnote', attrs: { role: 'status' } });
    note.appendChild(el(doc, 'p', { cls: 'msg', text: STRINGS.matchPack }));
    if (ctx.compare.imageIndex) {
      note.appendChild(el(doc, 'p', { cls: 'small', text: `Pack text read from gallery image ${ctx.compare.imageIndex}.` }));
      if (ctx.actions && ctx.actions.openImage) note.appendChild(button(doc, STRINGS.openImage, () => ctx.actions.openImage(ctx.compare.imageIndex)));
    }
    panel.appendChild(note);
  } else if (ctx.compare && ctx.compare.partial && ctx.compare.phase === 'done') {
    panel.appendChild(el(doc, 'p', { cls: 'small partialnote', text: STRINGS.partialRead, attrs: { role: 'status' } }));
  }
  let uid = 0;
  for (const bucket of BUCKET_ORDER) {
    const inBucket = cards.filter((c) => c.bucket === bucket);
    if (!inBucket.length) continue;
    if (bucket === 'minor') panel.appendChild(collapsedGroup(doc, 'minor', STRINGS.minorNotes, inBucket, ctx, facts, uid, false));
    else if (bucket === 'nothing') panel.appendChild(collapsedGroup(doc, 'notcheck', STRINGS.notCheckable, inBucket, ctx, facts, uid, true));
    else { let u = uid; for (const card of inBucket) { panel.appendChild(buildCard(doc, card, ctx, facts, u)); u += card.blocks.length; } }
    uid += inBucket.reduce((n, c) => n + c.blocks.length, 0);
  }
  panel.appendChild(buildIngredients(doc, facts, results, ctx));
  const packTable = buildPackNutrition(doc, facts, ctx);
  if (packTable) panel.appendChild(packTable);
  panel.appendChild(el(doc, 'p', { cls: 'foot', text: footerText(ctx.info) }));
  wrap.appendChild(panel);
  wrap.appendChild(pill);
  return wrap;
}
/**
 * ctx = { info: {version, rulesCommit}, pageUrl, save?, ocr?, compare?, actions? }.
 * When a host already exists its contents are replaced in place (no new node, no flicker, panel state kept).
 * Returns the host element (attached).
 */
function renderBadge(doc, results, facts, ctx) {
  const hosts = [...doc.querySelectorAll('[data-claimcheck="host"]')];
  const existing = hosts.find((h) => h.shadowRoot && h.shadowRoot.querySelector('.wrap'));
  for (const h of hosts) if (h !== existing) h.remove();
  if (existing) {
    const shadow = existing.shadowRoot;
    const old = shadow.querySelector('.wrap');
    const open = !shadow.querySelector('.panel').hidden;
    old.replaceWith(buildWrap(doc, results, facts, ctx, existing, shadow, open));
    return existing;
  }
  const host = doc.createElement('div');
  host.setAttribute('data-claimcheck', 'host');
  // `all: initial` must come first so it does not reset the position properties after it.
  for (const [k, v] of [['all', 'initial'], ['position', 'fixed'], ['right', '16px'], ['bottom', '16px'], ['z-index', '2147483000']]) {
    host.style.setProperty(k, v);
  }
  const shadow = host.attachShadow({ mode: 'open' });
  applyStyles(doc, shadow);
  shadow.addEventListener('keydown', (e) => {
    const panel = shadow.querySelector('.panel');
    if (e.key === 'Escape' && panel && !panel.hidden) {
      panel.hidden = true;
      const pill = shadow.querySelector('.pill');
      pill.setAttribute('aria-expanded', 'false');
      pill.focus();
    }
  });
  shadow.appendChild(buildWrap(doc, results, facts, ctx, host, shadow, false));
  doc.body.appendChild(host);
  return host;
}

// ---- content ----
// Entry point of the content script. Runs on Amazon.in product pages and again when the ASIN changes without a reload.
const RETRY_DELAYS_MS = [1000, 2500, 5000];
const NAV_DEBOUNCE_MS = 400;
const SETTLE_GRACE_MS = 4000;
const NAV_POLL_MS = 1000;
const MAX_CACHE_ENTRIES = 200;
const DAY_MS = 86400000;
const CACHE_PREFIX = 'ocr:';
const IMG_CACHE_PREFIX = 'ocr:img:';
const MAX_CACHED_TEXT = 4000;
const OCR_SOURCE_LABEL = 'Pack image (OCR)';
const PASSES = ['p2', 'p1', 'p3'];
const run = { info: null, asin: null, gen: 0, timers: [], job: null, facts: null, page: null, results: [], pageResults: [], watching: false, navTimer: null, view: null, reads: {}, want: null };
function freshView() { return { job: { phase: 'idle' }, ocr: { phase: 'idle' }, compare: { phase: 'idle' } }; }
const localArea = () => { const c = globalThis.chrome; return c && c.storage && c.storage.local ? c.storage.local : null; };
const currentAsin = () => asinFromUrl(location.hostname, location.pathname, location.search);
const imgId = (u) => (String(u).split('/').pop() || '').split('.')[0];
function later(fn, ms) { run.timers.push(setTimeout(fn, ms)); }
function stopJob() {
  if (run.job) { run.job.cancel(); run.job = null; }
}
function removeHosts() {
  for (const h of document.querySelectorAll('[data-claimcheck="host"]')) h.remove();
}
function draw() {
  if (!run.facts) return;
  try {
    renderBadge(document, run.results, run.facts, { info: run.info, pageUrl: location.href, ocr: run.view.ocr, compare: run.view.compare, job: run.view.job, actions: run.actions });
  } catch (e) {
    console.debug('[ClaimCheck] render failed', e && e.name);
  }
}
async function setting(key, dflt) {
  const a = localArea();
  if (!a) return dflt;
  try { const v = ((await a.get('settings')).settings || {})[key]; return dflt ? v !== false : v === true; } catch (e) { return dflt; }
}
/** Per-image cache: the OCR reads of one gallery image, by image id, for cacheTtlDays. */
async function readImageCache(urls) {
  const a = localArea();
  const reads = {};
  if (!a) return reads;
  try {
    const keys = urls.map((u) => IMG_CACHE_PREFIX + imgId(u));
    const got = await a.get(keys);
    const ttl = OCR_CONFIG.cacheTtlDays * DAY_MS;
    keys.forEach((k, i) => {
      const e = got && got[k];
      if (e && typeof e.ts === 'number' && Date.now() - e.ts <= ttl && e.reads && typeof e.reads === 'object') reads[i + 1] = e.reads;
    });
  } catch (e) { /* no cache */ }
  return reads;
}
async function writeImageCache(url, reads) {
  const a = localArea();
  if (!a || !url) return;
  try {
    await a.set({ [IMG_CACHE_PREFIX + imgId(url)]: { ts: Date.now(), reads } });
    const all = await a.get(null);
    const keys = Object.keys(all || {}).filter((k) => k.startsWith(CACHE_PREFIX)).sort((x, y) => (all[y].ts || 0) - (all[x].ts || 0));
    if (keys.length > MAX_CACHE_ENTRIES) await a.remove(keys.slice(MAX_CACHE_ENTRIES));
  } catch (e) { console.debug('[ClaimCheck] cache not written'); }
}
async function dropImageCache(urls) {
  const a = localArea();
  if (!a) return;
  try { await a.remove(urls.map((u) => IMG_CACHE_PREFIX + imgId(u))); } catch (e) { /* nothing to drop */ }
}
/** What the pack read has found so far, from every read of every image. */
function analyse(reads, total, running) {
  const out = { ing: null, nutrition: null, disclaimer: null, covered: false };
  const indices = Object.keys(reads).map(Number).sort((a, b) => a - b);
  for (const i of indices) {
    const r = reads[i];
    if (!out.ing) {
      for (const p of PASSES) {
        const best = r[p] && ocrIngredients(r[p].text);
        if (!best) continue;
        const refined = p === 'p2' || (!running && r[p].confidence >= OCR_CONFIG.pass2.onlyBelowConfidence);
        out.ing = { index: i, best, raw: r[p].text, refined, confidence: r[p].confidence };
        break;
      }
    }
    for (const p of PASSES) {
      if (!r[p]) continue;
      const t = parsePackNutrition(r[p].lines || r[p].text, { minConf: OCR_CONFIG.nutritionMinConfidence, conf: r[p].lines ? 100 : r[p].confidence });
      if (t && t.rows.length && (!out.nutrition || t.rows.length > out.nutrition.rows.length)) out.nutrition = { imageIndex: i, rows: t.rows, basis: t.basis };
      if (!out.disclaimer && findDisclaimer(r[p].text)) out.disclaimer = { found: true, imageIndex: i };
    }
  }
  out.covered = total > 0 && Array.from({ length: total }, (_, k) => k + 1).every((i) => reads[i]);
  return out;
}
/** Applies the pack reads to the facts, re-runs the rules and redraws in place. */
function present() {
  const f = run.facts;
  const job = run.view.job;
  const running = job.phase === 'running';
  const a = analyse(run.reads, f.imageUrls.length, running);
  const ended = job.phase === 'done' || (job.phase === 'idle' && a.covered);
  f.packNutrition = a.nutrition;
  f.packDisclaimer = a.disclaimer || (a.covered && !running ? { found: false } : null);
  if (!run.page.ingredients.source) {
    f.claimSources = run.page.claimSources.filter((s) => s.kind !== 'ocr');
    if (a.ing) {
      f.ingredients = { text: a.ing.best.text, source: 'ocr', truncated: a.ing.best.truncated, snippet: a.ing.best.snippet };
      f.viaOcr = true;
      f.ocrConfidence = a.ing.confidence;
      const claimText = stripNonClaimText(cleanOcrText(a.ing.raw || ''));
      if (claimText.trim()) f.claimSources = [...f.claimSources, { label: OCR_SOURCE_LABEL, kind: 'ocr', text: claimText }];
      run.view.ocr = { phase: running ? 'running' : 'done', refined: a.ing.refined, imageIndex: a.ing.index, index: job.index, total: job.total };
    } else if (running) run.view.ocr = { phase: 'running', index: job.index, total: job.total };
    else run.view.ocr = { phase: ended ? 'none' : job.phase === 'failed' ? 'failed' : job.phase };
  } else if (a.ing) {
    const diff = assessDifference(f.ingredients.text, a.ing.best.text, { complete: a.ing.best.complete });
    // The alert needs a refined read, or a quick read that was confident enough.
    const reliable = a.ing.refined || a.ing.confidence >= OCR_CONFIG.negativeClaimMinConfidence;
    // A partial read (no list end reached, or little of the page list covered) is never compared; the panel says so.
    run.view.compare = { phase: running ? 'running' : 'done', diff, partial: diff.partial, alert: diff.differs && reliable, match: !diff.differs && !diff.partial && reliable && !running, snippet: a.ing.best.snippet, refined: a.ing.refined, imageIndex: a.ing.index };
  } else if (running) run.view.compare = { phase: 'running' };
  else run.view.compare = { phase: ended ? 'none' : job.phase === 'failed' ? 'failed' : 'idle' };
  run.results = evaluate(f);
  draw();
}
/** What the page itself leaves open, so the pack read should look for it. */
function needs(results, page) {
  return {
    ingredients: !page.ingredients.source,
    nutrition: results.some((r) => r.check === 'nutrition' && r.tier === 'cannot-check' && ['no-nutrition', 'nutrition-basis-unclear', 'needs-declared-value'].includes(r.reason)),
    disclaimer: results.some((r) => r.detail && r.detail.kind === 'disclaimer')
  };
}
function stillWanted(want) {
  const a = analyse(run.reads, run.facts.imageUrls.length, false);
  return { ingredients: want.ingredients && !a.ing, nutrition: want.nutrition && !a.nutrition, disclaimer: want.disclaimer && !a.disclaimer };
}
/** One OCR job for this tab: reads the images not in the cache, for everything still wanted. */
function runOcr(gen, want) {
  stopJob();
  const f = run.facts;
  const left = stillWanted(want);
  const skip = Object.keys(run.reads).map(Number);
  if (!(left.ingredients || left.nutrition || left.disclaimer) || skip.length >= f.imageUrls.length) {
    run.view.job = { phase: 'done' };
    present();
    return;
  }
  run.view.job = { phase: 'running', index: 0, total: f.imageUrls.length, nutrition: left.nutrition };
  present();
  const live = () => gen === run.gen;
  run.job = startOcr(f.imageUrls, {
    onProgress: (p) => {
      if (!live()) return;
      run.view.job = { phase: 'running', pass: p.pass, index: p.index, total: p.total, nutrition: left.nutrition };
      present();
    },
    onText: (t) => {
      if (!live() || !(t.index >= 1 && t.index <= f.imageUrls.length)) return;
      const r = run.reads[t.index] = { ...(run.reads[t.index] || {}) };
      r['p' + t.pass] = { text: t.text.slice(0, MAX_CACHED_TEXT), confidence: t.confidence, ...(t.lines ? { lines: t.lines } : {}) };
      writeImageCache(f.imageUrls[t.index - 1], r);
      present();
    },
    onFound: () => {},
    onDone: () => {
      if (!live()) return;
      run.job = null;
      run.view.job = { phase: 'done' };
      present();
    },
    onError: () => {
      if (!live()) return;
      run.job = null;
      run.view.job = { phase: 'failed' };
      present();
    }
  }, globalThis.chrome, { want: left, skip });
  // Safety net: the job has its own caps; if it is still open shortly after them, settle it so no claim stays on 'Reading...'.
  const mine = run.job;
  later(() => {
    if (!live() || run.job !== mine || run.view.job.phase !== 'running') return;
    stopJob();
    run.view.job = { phase: 'done' };
    present();
  }, OCR_CONFIG.totalMs + SETTLE_GRACE_MS);
}
function wantFor(ingredientsOnly = false) {
  const n = needs(run.pageResults, run.page);
  if (ingredientsOnly) return { ingredients: true, nutrition: false, disclaimer: false };
  return { ingredients: true, nutrition: n.nutrition, disclaimer: n.disclaimer };
}
// A claim exists whenever this runs. Auto-read (default on) reads the pack when the page leaves something open: no ingredients
// text, a nutrient claim it cannot check, or the Reg 6(1)(b) statement. Auto-compare (default on) reads it to compare page and
// pack ingredients. Auto-read governs validation reads (nutrition, ingredients fallback, disclaimer); Auto-compare governs the
// page-vs-pack comparison only, so with Auto-read off the compare job wants ingredients only. One job serves all of these; images already read come from the cache.
async function maybeAutoOcr(gen) {
  const f = run.facts;
  if (!f.imageUrls.length) return;
  const reads = await readImageCache(f.imageUrls);
  const autoRead = await setting('autoRead', true);
  const autoCompare = await setting('autoCompare', true);
  if (gen !== run.gen) return;
  run.reads = reads;
  const n = needs(run.pageResults, run.page);
  const primary = autoRead && (n.ingredients || n.nutrition || n.disclaimer);
  const compareOnly = autoCompare && !n.ingredients;
  if (primary || compareOnly) { runOcr(gen, wantFor(!autoRead)); return; }
  if (Object.keys(reads).length) { run.view.job = { phase: 'idle' }; present(); }
  if (n.ingredients && !autoRead && !(run.facts.ingredients.source === 'ocr')) { run.view.ocr = { phase: 'off' }; draw(); }
}
run.actions = {
  openImage(index) {
    const u = run.facts && run.facts.imageUrls[index - 1];
    if (isAllowedImageUrl(u)) window.open(u, '_blank', 'noopener,noreferrer');
  },
  read() { runOcr(run.gen, wantFor()); },
  async reread() {
    const gen = run.gen;
    stopJob();
    await dropImageCache(run.facts.imageUrls);
    if (gen !== run.gen) return;
    run.reads = {};
    runOcr(gen, wantFor());
  },
  cancel() {
    stopJob();
    run.view.job = { phase: 'cancelled' };
    present();
  },
  compare() { runOcr(run.gen, wantFor()); }
};
function runOnce(gen, attemptNo) {
  if (gen !== run.gen) return;
  let facts;
  let results;
  try {
    facts = readPage(document, location.pathname, location.search);
    results = evaluate(facts);
  } catch (e) {
    console.debug('[ClaimCheck] read failed', e && e.name);
    return;
  }
  if (results.length) {
    run.facts = facts;
    run.page = { ingredients: { ...facts.ingredients }, claimSources: [...facts.claimSources] };
    run.results = results;
    run.pageResults = results;
    run.reads = {};
    run.view = freshView();
    draw();
    maybeAutoOcr(gen);
    return;
  }
  const incomplete = !facts.hasTitle || !facts.ingredients.source;
  if (incomplete && attemptNo < RETRY_DELAYS_MS.length) later(() => runOnce(gen, attemptNo + 1), RETRY_DELAYS_MS[attemptNo]);
}
/** Starts a fresh run for an ASIN (or clears everything when the page is no longer a product page). */
function begin(asin) {
  run.gen += 1;
  for (const t of run.timers) clearTimeout(t);
  run.timers = [];
  stopJob();
  run.asin = asin;
  run.facts = null;
  run.results = [];
  run.reads = {};
  run.view = freshView();
  if (!asin) { removeHosts(); return; }
  const gen = run.gen;
  if (!document.body) { later(() => runOnce(gen, 0), 500); return; }
  runOnce(gen, 0);
}
function onUrlChange() {
  const asin = currentAsin();
  if (asin === run.asin) return;
  removeHosts();
  begin(asin);
}
function watchNavigation() {
  if (run.watching) return;
  run.watching = true;
  const kick = () => { clearTimeout(run.navTimer); run.navTimer = setTimeout(onUrlChange, NAV_DEBOUNCE_MS); };
  window.addEventListener('popstate', kick);
  window.addEventListener('hashchange', kick);
  if (window.navigation && typeof window.navigation.addEventListener === 'function') window.navigation.addEventListener('currententrychange', kick);
  setInterval(() => { if (currentAsin() !== run.asin) kick(); }, NAV_POLL_MS);
}
function main(info) {
  run.info = info;
  const asin = currentAsin();
  if (!asin) return;
  watchNavigation();
  begin(asin);
}

main(BUILD_INFO);
})();
