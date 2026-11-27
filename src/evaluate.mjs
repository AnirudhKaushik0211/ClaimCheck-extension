// Turns page facts into results. This is the only place that maps rule tiers to user tiers.
import { RULES, NUTRIENT_CLAIMS, CANNOT_CHECK_CLAIMS, checkProduct } from './vendor/rules.mjs';
import { detectPageClaims, detectClaimsFromSources, CLAIM_IDS } from './claims.mjs';
import { parseNutrition, parseQuantity } from './nutrition.mjs';
import { findRanges } from './highlight.mjs';
import { OCR_CONFIG } from './ocr-config.mjs';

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
export function evaluate(facts) {
  const detected = facts.claimSources && facts.claimSources.length ? detectClaimsFromSources(facts.claimSources) : detectPageClaims(facts.titleText, facts.bulletTexts).map((c) => ({ ...c, sources: [c.source === 'title' ? 'Title' : 'Bullets'], confidence: 'stated-on-page' }));
  const claims = detected.filter((c) => c.claim !== 'no-refined-sugar');
  const results = [];
  for (const c of claims) {
    const check = INGREDIENT_CLAIMS.has(c.claim) ? 'ingredients' : NUTRITION_CLAIMS.has(c.claim) ? 'nutrition' : 'lab';
    const viaOcr = c.confidence === 'from-image' || (check === 'ingredients' && facts.ingredients.source === 'ocr');
    const base = { claim: c.claim, claimPhrase: c.phrase, claimSources: c.sources, confidence: c.confidence, viaOcr, rule: RULES[c.claim], check };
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
  // Never report "no conflict" from OCR text that was read with low confidence.
  const minConf = OCR_CONFIG.negativeClaimMinConfidence;
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.viaOcr && r.tier === 'none' && !(facts.ocrConfidence >= minConf)) results[i] = cannotCheck(r, 'ocr-low-confidence');
  }
  const claimRank = (r) => CLAIM_ORDER.indexOf(r.claim);
  return results.sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || claimRank(a) - claimRank(b));
}
