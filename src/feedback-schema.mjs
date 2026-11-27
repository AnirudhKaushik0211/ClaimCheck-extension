// Feedback record schema. Records are built from in-memory state, never read back from the page DOM.

export const KEY_PREFIX = 'fb:';
export const MAX_RECORDS = 500;
export const REASONS = {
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
export function makeRecord(state, form, info) {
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
export function validateRecord(obj) {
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

