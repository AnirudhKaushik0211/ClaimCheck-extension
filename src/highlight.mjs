// Matched-word ranges for highlighting. Pure functions.

const MAX_RANGES = 50;

function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function patternFor(term) {
  const t = String(term).normalize('NFKC').trim();
  if (!t) return null;
  const ins = /^ins\s*(\d{3,4}[a-z]?)$/i.exec(t);
  if (ins) {
    const n = esc(ins[1]);
    return new RegExp(String.raw`(?<![a-z\d])(?:(?:ins|e)\s*-?\s*)?${n}(?![a-z\d])`, 'gi');
  }
  return new RegExp(String.raw`(?<![a-z])${esc(t).replace(/\s+/g, String.raw`\s+`)}(?![a-z])`, 'gi');
}

/** Sorted, non-overlapping [start, end, termIndex] ranges over text.normalize('NFKC'). Longest match wins. */
export function findRanges(text, terms) {
  const src = String(text || '').normalize('NFKC');
  const all = [];
  (terms || []).forEach((term, idx) => {
    const re = patternFor(term);
    if (!re) return;
    for (const m of src.matchAll(re)) {
      if (m[0].length === 0) continue;
      all.push([m.index, m.index + m[0].length, idx]);
      if (all.length > 500) break;
    }
  });
  all.sort((a, b) => (b[1] - b[0]) - (a[1] - a[0]) || a[0] - b[0]);
  const kept = [];
  for (const r of all) {
    if (kept.some((k) => r[0] < k[1] && k[0] < r[1])) continue;
    kept.push(r);
    if (kept.length >= MAX_RANGES) break;
  }
  return kept.sort((a, b) => a[0] - b[0]);
}

/** Normalised text plus ranges, ready for the UI. */
export function highlightParts(text, terms) {
  const src = String(text || '').normalize('NFKC');
  const parts = [];
  let pos = 0;
  for (const [s, e] of findRanges(src, terms)) {
    if (s > pos) parts.push({ text: src.slice(pos, s) });
    parts.push({ text: src.slice(s, e), mark: true });
    pos = e;
  }
  if (pos < src.length) parts.push({ text: src.slice(pos) });
  return parts;
}
