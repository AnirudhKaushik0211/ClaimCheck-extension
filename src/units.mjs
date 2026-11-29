// Whole-unit reading of page text. Pure functions, no DOM.
// A claim word can sit inside a larger unit ("palm sugar free", "sugar crash", "Pack of 100g"). These helpers find those units
// so claim detection and nutrition parsing read the whole unit, not the part. Ported from ListingCheck 0.3.2 (same idea, ClaimCheck's own term lists).
const NAMED_SUGAR_RE = /(?<![a-z])(?:palm|palmyra|coconut|cane|jaggery|date|brown|raw|beet|maple|icing|castor|coco|khandsari)\s+sugars?(?![a-z])/gi;
const SUGAR_COMPOUND_RE = /(?<![a-z])sugar[\s-]?(?:cane|alcohols?|crash|rush|spike|cravings?|cubes?|beet|apple|bowl|coat(?:ed|ing)|infused|syrup)(?![a-z])/gi;
const QTY = String.raw`\d+(?:\.\d+)?\s*(?:gms?|g|kg|ml|l)(?![a-z0-9])`;
const PACK_BEFORE_RE = new RegExp(String.raw`(?<![a-z])(?:pack\s+of|net\s+(?:wt|weight|qty|quantity|content)|weight|wt|(?<!serving\s)size|qty|quantity)\s*[:\-]?\s*(?:\d+\s*[x\u00d7]\s*)?${QTY}`, 'gi');
const PACK_AFTER_RE = new RegExp(String.raw`(?<![a-z0-9.])${QTY}\s*(?:pack|pouch|packet|jar|box|bottle|each|sachets?|tub|bag)(?![a-z])`, 'gi');
const PACK_MULTI_RE = /(?<![a-z0-9.])\d+\s*[x\u00d7]\s*\d+(?:\.\d+)?\s*(?:gms?|g|kg|ml|l)(?![a-z0-9])/gi;
const KIND_RES = [['named-sugar', NAMED_SUGAR_RE], ['sugar-compound', SUGAR_COMPOUND_RE], ['pack-size', PACK_BEFORE_RE], ['pack-size', PACK_AFTER_RE], ['pack-size', PACK_MULTI_RE]];
/** Whole units found in text: [{kind, start, end, text}] sorted by start. Kinds: named-sugar, sugar-compound, pack-size. */
export function unitsIn(text) {
  const s = String(text || '');
  const out = [];
  for (const [kind, rx] of KIND_RES) {
    for (const m of s.matchAll(rx)) out.push({ kind, start: m.index, end: m.index + m[0].length, text: m[0] });
  }
  return out.sort((a, b) => a.start - b.start);
}
/** True when [start, end) overlaps (partly or wholly) a unit of one of the kinds. */
export function overlapsUnit(text, start, end, kinds) {
  return unitsIn(text).some((u) => kinds.includes(u.kind) && u.start < end && u.end > start);
}
/** True when the characters just before start and just after end are not letters or digits. */
export function isWholeWord(text, start, end) {
  const s = String(text || '');
  const alnum = /[\p{L}\p{N}]/u;
  return !(start > 0 && alnum.test(s[start - 1])) && !(end < s.length && alnum.test(s[end]));
}
/** The text with every pack-size unit replaced by spaces of the same length (offsets stay the same). */
export function withoutPackSizes(text) {
  let s = String(text || '');
  for (const u of unitsIn(s)) if (u.kind === 'pack-size') s = s.slice(0, u.start) + ' '.repeat(u.end - u.start) + s.slice(u.end);
  return s;
}