// Cleans raw OCR text so that the normal ingredients reader can use it. Pure functions.
import { normalizeText, clip } from './text.mjs';
import { extractIngredients } from './parser.mjs';
import { findIngredientsHeading, listAfterHeading } from './ocr-hits.mjs';
const NOT_JOINED = new Set(['and', 'the', 'for', 'with', 'from', 'per', 'may', 'not', 'are', 'but', 'can', 'all', 'use', 'rich', 'complex', 'source', 'vitamin', 'contains']);
const DIGIT_FIX = { l: '1', I: '1', '|': '1', O: '0', o: '0', S: '5' };
const SNIPPET_MAX = 400;
export function cleanOcrText(raw) {
  let t = normalizeText(typeof raw === 'string' ? raw : '');
  t = t.replace(/(\w)-\n(\w)/g, '$1$2');
  t = t.replace(/\b([B-HJ-Z]) ([a-z]{3,})\b/g, (m, a, b) => (NOT_JOINED.has(b) ? m : a + b));
  t = t.replace(/\bINS\s?(\d[\dlIOoS|]{2})\b/g, (m, code) => 'INS' + code.replace(/[lIOoS|]/g, (c) => DIGIT_FIX[c]));
  const lineLabel = /(^|\n)[ \t]*[lI1|]ngred[il1]ents?[ \t]*[:;.\-\u2013\u2014]?[ \t]*/i;
  if (lineLabel.test(t)) t = t.replace(lineLabel, '$1Ingredients: ');
  else t = t.replace(/\b[lI1|]ngred[il1]ents?(?=\s*[:\-\u2013\u2014])/i, 'Ingredients');
  return t;
}
/** { text, truncated, snippet } of the ingredients block in OCR text, or null. */
export function ocrIngredients(raw) {
  const t = cleanOcrText(raw);
  const h = findIngredientsHeading(t);
  if (!h) return null;
  // The list ends at a sentence end, a line break that does not continue the list, or the next label heading.
  const found = extractIngredients('Ingredients: ' + listAfterHeading(t, h.end));
  return found ? { text: found.text, truncated: found.truncated, snippet: clip(found.text, SNIPPET_MAX) } : null;
}
