// What counts as "found" in OCR text of a pack image: an ingredients list, a nutrition table, the Reg 6(1)(b) statement.
// Pure functions, shared by the offscreen page (to know when to stop scanning) and the content script (to use the text).
import { isNutritionTable } from './pack-nutrition.mjs';
/** Levenshtein distance, capped: returns max + 1 as soon as the distance is known to exceed max. */
export function editDistance(a, b, max = 3) {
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
export function findIngredientsHeading(text) {
  const t = String(text || '');
  HEAD_WORD_RE.lastIndex = 0;
  let m;
  while ((m = HEAD_WORD_RE.exec(t))) {
    if (headingWord(m[2])) return { start: m.index + m[1].length, end: m.index + m[0].length };
  }
  return null;
}
// The ingredients list ends at a sentence end, at a line break (unless the line ends mid-list), or at the next label heading.
export const NEXT_HEADING_RE = /\b(?:store|storage|stored|mfd|mkt|manufactured|marketed|net\s*(?:qty|quantity|wt|weight|content)?|nutri\w*|allergen\w*|best\s+before|use\s+by|customer\s+care|consumer\s+care|fssai|lic(?:ence|ense)?\.?\s*no|lic)\b/i;
/** The text of the list after a heading, cut at its end. Returns '' when nothing usable follows. */
const HEADING_START_RE = new RegExp('^' + NEXT_HEADING_RE.source, 'i');
export function listAfterHeading(text, end) {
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
export function isIngredientsHit(text) {
  const h = findIngredientsHeading(text);
  if (!h) return false;
  const list = listAfterHeading(text, h.end);
  return list.split(/[,;]/).some((tok) => (tok.match(/[A-Za-z]/g) || []).length >= 3);
}
/** A hit is a nutrition table with at least one clearly read per-100 row. lines: Tesseract lines [{t, c}] (or text). */
export function isNutritionHit(lines, minConf) {
  return isNutritionTable(lines, minConf == null ? undefined : { minConf });
}
const DISCLAIMER_WORDS = ['naturally', 'occurring', 'sugars'];
/** True when OCR text holds "(contains) naturally occurring sugar(s)", allowing up to 2 OCR errors per word. */
export function findDisclaimer(text) {
  const words = String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i + 2 < words.length; i++) {
    if (DISCLAIMER_WORDS.every((w, k) => editDistance(words[i + k], w, 2) <= 2)) return true;
  }
  return false;
}
