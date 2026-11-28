// Text helpers. Pure functions; page text is untrusted and only ever handled as strings.

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'TABLE', 'SECTION', 'BR', 'DL', 'DT', 'DD', 'ARTICLE', 'HEADER', 'FOOTER']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Strip bidi marks and control characters, turn no-break spaces into spaces, collapse whitespace. */
export function normalizeText(s) {
  if (typeof s !== 'string') return '';
  return s.replace(INVISIBLE_RE, '').replace(CONTROL_RE, '').replace(/\u00A0/g, ' ')
    .replace(/[ \t\r\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function clip(str, n) {
  const s = typeof str === 'string' ? str : '';
  return s.length > n ? s.slice(0, n) : s;
}

/** Text of an element. Block elements are separated by newlines; script/style/svg subtrees are skipped. */
export function textOf(el, maxChars = 40000) {
  if (!el) return '';
  const parts = [];
  let size = 0;
  const walk = (node) => {
    if (size > maxChars) return;
    if (node.nodeType === 3) { parts.push(node.nodeValue); size += node.nodeValue.length; return; }
    if (node.nodeType !== 1) return;
    const tag = String(node.tagName).toUpperCase();
    if (SKIP_TAGS.has(tag)) return;
    const block = BLOCK_TAGS.has(tag);
    const cell = tag === 'TD' || tag === 'TH';
    if (block) parts.push('\n');
    else if (cell) parts.push(' ');
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
    if (block) parts.push('\n');
    else if (cell) parts.push(' ');
  };
  walk(el);
  return normalizeText(parts.join(''));
}
