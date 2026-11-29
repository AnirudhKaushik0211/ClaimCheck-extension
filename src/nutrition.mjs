import { unitsIn, withoutPackSizes } from './units.mjs';
// Quantity and nutrition parsing from page text. Never guesses: only a per-100 value is returned as comparable.

const UNIT_MAP = {
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
  kg: 'kg', kilogram: 'kg', kilograms: 'kg',
  ml: 'ml', millilitre: 'ml', millilitres: 'ml', milliliter: 'ml', milliliters: 'ml',
  l: 'l', ltr: 'l', litre: 'l', litres: 'l', liter: 'l', liters: 'l'
};

export function parseQuantity(str) {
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
export function parseProtein(texts) {
  return scan(texts, NUTRIENT_RES.proteins, (m) => (m[2].toLowerCase() === 'mg' ? NaN : Number(m[1])), 100);
}
/**
 * Every nutrient value that can be read from the page text, in the key names the shared rules use.
 * Returns { found: {key: {value, basis}}, nutriments: {key_100g | key_serving: number} }.
 * Only values stated per 100 g/ml or per serving go into `nutriments`; a value with no clear basis is left out.
 * Energy is kcal (or kJ under energy-kj). Nothing is guessed: no value means no key.
 */
export function parseNutrition(texts) {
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