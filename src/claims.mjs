import { isWholeWord, overlapsUnit } from './units.mjs';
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
export const FAMILY_CLAIM_IDS = ['vegan', 'natural', 'pure', 'fresh', 'provenance-words', 'organic'];
export const CLAIM_IDS = PATTERNS.map(([id]) => id);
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
export function detectClaimsFromSources(sources, opts = {}) {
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
export function detectPageClaims(titleText, bulletTexts) {
  const sources = [{ label: 'title', kind: 'title', text: titleText }];
  (bulletTexts || []).forEach((b, i) => sources.push({ label: 'bullet ' + (i + 1), kind: 'bullets', text: b }));
  return detectClaimsFromSources(sources).map((c) => ({ claim: c.claim, phrase: c.phrase, source: c.sources[0] }));
}
