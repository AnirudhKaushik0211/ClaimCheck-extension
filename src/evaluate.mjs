// Turns page facts into results. This is the only place that maps rule tiers to user tiers.
import { RULES, NUTRIENT_CLAIMS, CANNOT_CHECK_CLAIMS, checkProduct, checkNutrientClaim, naturalKind } from './vendor/rules.mjs';
import { detectPageClaims, detectClaimsFromSources, CLAIM_IDS, FAMILY_CLAIM_IDS } from './claims.mjs';
import { parseNutrition, parseQuantity } from './nutrition.mjs';
import { findRanges } from './highlight.mjs';
import { OCR_CONFIG } from './ocr-config.mjs';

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
export const CHOLESTEROL_RULE = Object.freeze({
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
export function pageWording(term, fromPack = false) {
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
export function evaluate(facts) {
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
