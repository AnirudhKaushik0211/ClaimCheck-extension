// Word-level comparison of the ingredients text on the page with the ingredients read from the pack image. Pure functions.
// Matching ignores case, punctuation, percentages, plurals and a few simple synonyms, and allows small spelling errors (OCR noise).
const MAX_SHOWN = 12;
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
export function diffIngredients(pageText, packText) {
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
export const MIN_COVERAGE = 0.6;
/**
 * The 'Page and pack differ' decision. differs is true when at least two substantive words are unmatched on one side,
 * or one claim-relevant term (sugar or syrup alias, honey, jaggery, preservative, INS 200-299) is on one side only.
 * opts = { complete }: whether the pack read reached the end of the list (an end marker). A read is `partial` unless it is
 * complete and covers at least MIN_COVERAGE of the page terms. A partial read never lists page-only terms and never counts them
 * as differences; terms on the pack but not on the page still count. Without opts the read is treated as complete, whole.
 */
export function assessDifference(pageText, packText, opts) {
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