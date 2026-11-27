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
export const PACK_ROWS = [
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
export const PACK_ROW_NAMES = Object.fromEntries(PACK_ROWS.map(([k, n]) => [k, n]));
// Highest plausible value per 100 g or 100 ml, in rule units.
const MAX = { 'energy-kcal': 900, 'energy-kj': 3800, cholesterol: 3000, sodium: 40 };
const PARTS = [['saturated-fat', 'fat'], ['trans-fat', 'fat'], ['sugars', 'carbohydrates'], ['added-sugars', 'sugars']];
const toLines = (input, conf) => (typeof input === 'string' ? input.split(/\r?\n/).map((t) => ({ t, c: conf })) : (Array.isArray(input) ? input : []))
  .filter((l) => l && typeof l.t === 'string').map((l) => ({ t: l.t.normalize('NFKC'), c: Number(l.c) || 0 }));
/** True when the text has a nutrition table heading ('Nutrition(al) Information', 'Nutrition Facts', ...). */
export function hasNutritionHeading(text) { return HEADING_RE.test(String(text || '')); }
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
export function parsePackNutrition(input, { minConf = 70, conf = 100 } = {}) {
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
export function isNutritionTable(input, opts) {
  const t = parsePackNutrition(input, opts);
  return Boolean(t && t.rows.length >= (t.heading ? 1 : 2));
}
