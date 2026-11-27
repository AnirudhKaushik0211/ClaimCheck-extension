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
export const CLAIM_IDS = PATTERNS.map(([id]) => id);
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
export function detectPageClaims(titleText, bulletTexts) {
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
