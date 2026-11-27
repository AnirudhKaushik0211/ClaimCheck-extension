// Shadow DOM UI. Built with createElement and textContent only: page text is never parsed as markup.
// This module renders what evaluate() decided; it contains no tier logic.
import { highlightParts } from './highlight.mjs';
import { makeRecord, REASONS } from './feedback-schema.mjs';
import { saveFeedback } from './feedback.mjs';

export const STRINGS = {
  title: 'ClaimCheck',
  subtitle: "Reads this page's text on your device. Nothing is sent anywhere.",
  dismiss: 'Dismiss',
  wrongFlag: 'Wrong flag?',
  save: 'Save',
  cancel: 'Cancel',
  saved: 'Saved on this device.',
  saveFailed: 'Could not save. Nothing was stored.',
  saveFull: 'Feedback store is full (500). Export and clear it in the ClaimCheck options page.',
  notePlaceholder: 'Optional note (280 characters)',
  noIngredients: 'No ingredients text on this page',
  shortened: 'Ingredients text was shortened',
  checkPhoto: 'Check the pack photo.',
  rdaNote: 'Protein reference: the regulation names no reference person. ICMR-NIN 2020 (0.83 g per kg per day) gives about 46 g for an adult woman and about 54 g for an adult man. ClaimCheck uses 46 g to decide a possible mismatch, which gives the claim the benefit of the doubt, and shows a Borderline note when a product passes at 46 g but fails at 54 g.',
  disclaimer: 'The page text does not show the statement "CONTAINS NATURALLY OCCURRING SUGARS" that Reg 6(1)(b) asks for when sugars are naturally present. It may be on the pack.',
  footer: 'Text only. Not legal advice.'
};

const REASON_TEXT = {
  'no-ingredients': 'Cannot check: no ingredients text on this page. The label may be in images. Check the pack photo.',
  'no-nutrition': 'Cannot check: nutrition not on page',
  'nutrition-basis-unclear': 'Cannot check: the value is on the page but not stated per 100 g or per 100 ml',
  'read-error': 'Cannot check: ClaimCheck could not read this page'
};
const KIND_TEXT = {
  sweetener: 'sweetener',
  'sugar-like': 'sugar-like',
  debatable: 'debatable (not counted as added sugar)',
  'acidity-regulator': 'acidity regulator in most products'
};
const SOURCE_TEXT = { 'important-information': 'Important information', 'product-description': 'Product description', 'aplus-text': 'A+ text' };
const SYMBOL = { mismatch: '!', note: 'i', info: 'i', 'cannot-check': '?', none: '\u2713' };
const MAX_TERMS_SHOWN = 6;
const ATTR_OK = /^(class|role|type|aria-[a-z-]+|data-cc-[a-z-]+|tabindex|open|for|id|name|value|maxlength|rows|checked)$/;
const ATTR_DENY = /^(on.*|href|src|srcdoc|style)$/i;

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.wrap { font: 13px/1.45 system-ui, sans-serif; color: #1a1a1a; display: flex; flex-direction: column; align-items: flex-end; gap: 8px; max-width: min(380px, 92vw); }
button { font: inherit; cursor: pointer; }
button:focus-visible, summary:focus-visible, input:focus-visible, textarea:focus-visible { outline: 2px solid #0b57d0; outline-offset: 2px; }
.pill { background: #fff; color: #1a1a1a; border: 1px solid #5f6368; border-radius: 999px; padding: 5px 12px; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.pill[data-cc-top="mismatch"] { border-color: #9a3b00; border-width: 2px; }
.panel { background: #fff; border: 1px solid #5f6368; border-radius: 8px; padding: 10px 12px; box-shadow: 0 2px 10px rgba(0,0,0,.3); max-height: 70vh; overflow: auto; width: 100%; }
.panel[hidden] { display: none; }
.head { display: flex; justify-content: space-between; gap: 8px; align-items: flex-start; }
.head h2 { font-size: 14px; margin: 0; }
.sub { margin: 2px 0 8px; color: #404040; font-size: 12px; }
.btn { background: #f1f3f4; color: #1a1a1a; border: 1px solid #5f6368; border-radius: 4px; padding: 2px 8px; }
.btn[disabled] { opacity: .6; cursor: default; }
.block { border-top: 1px solid #c4c7c5; padding: 8px 0; }
.row { display: flex; gap: 8px; }
.sym { flex: none; width: 20px; height: 20px; border-radius: 50%; border: 1.5px solid #1a1a1a; text-align: center; font-weight: 700; line-height: 17px; font-size: 12px; }
.mismatch .sym { background: #fde7d9; border-color: #9a3b00; color: #6b2800; }
.note .sym, .info .sym { background: #e8f0fe; border-color: #0b57d0; color: #0b3d91; }
.msg { margin: 0; }
.small { font-size: 12px; color: #404040; margin: 4px 0 0; }
mark { background: #ffe08a; color: #000; padding: 0 2px; border-radius: 2px; }
details { margin-top: 6px; font-size: 12px; }
summary { cursor: pointer; }
.rule p { margin: 4px 0; }
.form { margin-top: 6px; display: flex; flex-direction: column; gap: 4px; font-size: 12px; }
.form textarea { width: 100%; font: inherit; }
.actions { display: flex; gap: 6px; }
.foot { border-top: 1px solid #c4c7c5; padding-top: 6px; margin-top: 6px; font-size: 12px; color: #404040; }
`;

function el(doc, tag, opts = {}) {
  const node = doc.createElement(tag);
  if (opts.cls) node.setAttribute('class', opts.cls);
  if (opts.text != null) node.textContent = String(opts.text);
  for (const [k, v] of Object.entries(opts.attrs || {})) {
    if (ATTR_DENY.test(k) || !ATTR_OK.test(k)) throw new Error('attribute not allowed: ' + k);
    node.setAttribute(k, String(v));
  }
  for (const c of opts.children || []) node.appendChild(c);
  return node;
}

/** parts: strings and {mark: string}. Builds a paragraph of text nodes and mark elements. */
function sentence(doc, parts, cls = 'msg') {
  const p = el(doc, 'p', { cls });
  for (const part of parts) {
    if (typeof part === 'string') p.appendChild(doc.createTextNode(part));
    else p.appendChild(el(doc, 'mark', { text: part.mark }));
  }
  return p;
}

function termParts(terms, withKind) {
  const shown = terms.slice(0, MAX_TERMS_SHOWN);
  const parts = [];
  shown.forEach((t, i) => {
    if (i) parts.push(', ');
    parts.push("'", { mark: t.text }, "'");
    if (withKind) parts.push(' (' + (KIND_TEXT[t.kind] || t.kind) + ')');
  });
  if (terms.length > shown.length) parts.push(` and ${terms.length - shown.length} more`);
  return parts;
}

export function resultSentence(r) {
  const q = `label says '${r.claimPhrase}'`;
  const disclaimer = r.detail && r.detail.kind === 'disclaimer' ? ' ' + STRINGS.disclaimer : '';
  if (r.tier === 'mismatch' && r.detail) return [`Possible mismatch: ${q}, page shows ${r.detail.text}. ${STRINGS.checkPhoto}`];
  if (r.tier === 'mismatch') return [`Possible mismatch: ${q}, ingredients list `, ...termParts(r.terms, false), `. ${STRINGS.checkPhoto}`];
  if (r.tier === 'note' && r.terms.length) return [`Note: ${q}; ingredients also list `, ...termParts(r.terms, true), `.${disclaimer} ${STRINGS.checkPhoto}`];
  if (r.tier === 'note') return [`Note: ${q}.${disclaimer || ' ' + r.detail.text + '.'} ${STRINGS.checkPhoto}`];
  if (r.tier === 'info') return [`Info: ${q}. ${r.terms.map((t) => t.text).join('. ')}.`];
  if (r.tier === 'cannot-check') {
    if (r.reason === 'rule-note' || r.reason === 'needs-lab') return [r.detail.text + '.'];
    return [REASON_TEXT[r.reason] || REASON_TEXT['read-error']];
  }
  if (r.check === 'nutrition') return [`No conflict found: ${q}. The nutrition values on the page meet the limit. Text only; the pack photo is the reference.`];
  return [`No conflict found: ${q}. No matching ingredient in the page text. Text only; the pack photo is the reference.`];
}
function pillText(results) {
  const n = (t) => results.filter((r) => r.tier === t).length;
  if (n('mismatch')) return `ClaimCheck: possible mismatch (${n('mismatch')})`;
  if (n('note')) return `ClaimCheck: note (${n('note')})`;
  if (n('info')) return `ClaimCheck: info (${n('info')})`;
  if (n('cannot-check')) return 'ClaimCheck: cannot check';
  return 'ClaimCheck: no conflict found in text';
}
function buildForm(doc, ctx, state, onDone, uid) {
  let chosen = null;
  const form = el(doc, 'div', { cls: 'form', attrs: { role: 'group', 'aria-label': 'Wrong flag feedback' } });
  const status = el(doc, 'p', { cls: 'small', attrs: { role: 'status' } });
  const save = el(doc, 'button', { cls: 'btn', text: STRINGS.save, attrs: { type: 'button' } });
  save.disabled = true;
  for (const [key, label] of Object.entries(REASONS)) {
    const id = `cc-r-${uid}-${key}`;
    const input = el(doc, 'input', { attrs: { type: 'radio', name: 'reason-' + uid, id, value: key } });
    input.addEventListener('change', () => { chosen = key; save.disabled = false; });
    form.appendChild(el(doc, 'label', { attrs: { for: id }, children: [input, doc.createTextNode(' ' + label)] }));
  }
  const note = el(doc, 'textarea', { attrs: { maxlength: 280, rows: 2, 'aria-label': STRINGS.notePlaceholder } });
  note.setAttribute('placeholder', STRINGS.notePlaceholder);
  const cancel = el(doc, 'button', { cls: 'btn', text: STRINGS.cancel, attrs: { type: 'button' } });
  cancel.addEventListener('click', () => onDone(null));
  save.addEventListener('click', async () => {
    if (!chosen) return;
    save.disabled = true;
    const record = makeRecord(state, { reason: chosen, note: note.value }, ctx.info);
    const res = await (ctx.save || saveFeedback)(record);
    if (res && res.ok) { onDone(STRINGS.saved); return; }
    status.textContent = res && res.error === 'full' ? STRINGS.saveFull : STRINGS.saveFailed;
    save.disabled = false;
  });
  form.appendChild(note);
  form.appendChild(el(doc, 'div', { cls: 'actions', children: [save, cancel] }));
  form.appendChild(status);
  return form;
}

function ruleDetails(doc, rule) {
  const d = el(doc, 'details', { cls: 'rule' });
  d.appendChild(el(doc, 'summary', { text: 'Rule used: ' + rule.title }));
  d.appendChild(el(doc, 'p', { text: rule.text }));
  d.appendChild(el(doc, 'p', { text: rule.citation }));
  if (rule.id === 'R-PROTEIN' || rule.id === 'R-PROTEIN-SOURCE') d.appendChild(el(doc, 'p', { text: STRINGS.rdaNote }));
  return d;
}

function buildBlock(doc, r, ctx, facts, uid, withRule) {
  const block = el(doc, 'div', { cls: 'block ' + r.tier });
  const row = el(doc, 'div', { cls: 'row' });
  row.appendChild(el(doc, 'span', { cls: 'sym', text: SYMBOL[r.tier], attrs: { 'aria-hidden': 'true' } }));
  const body = el(doc, 'div');
  body.appendChild(sentence(doc, resultSentence(r)));
  if (r.tier === 'cannot-check') body.appendChild(el(doc, 'p', { cls: 'small', text: `Claim: '${r.claimPhrase}'` }));
  row.appendChild(body);
  block.appendChild(row);
  if (r.tier === 'mismatch' || r.tier === 'note') {
    const slot = el(doc, 'div');
    const btn = el(doc, 'button', { cls: 'btn', text: STRINGS.wrongFlag, attrs: { type: 'button' } });
    btn.addEventListener('click', () => {
      btn.hidden = true;
      const state = { asin: facts.asin, pageUrl: ctx.pageUrl, result: r, facts };
      slot.appendChild(buildForm(doc, ctx, state, (msg) => {
        slot.replaceChildren();
        if (msg) slot.appendChild(el(doc, 'p', { cls: 'small', text: msg, attrs: { role: 'status' } }));
        else { btn.hidden = false; slot.appendChild(btn); }
      }, uid));
    });
    slot.appendChild(btn);
    body.appendChild(slot);
  }
  if (withRule) body.appendChild(ruleDetails(doc, r.rule));
  return block;
}

function buildIngredients(doc, facts, results) {
  const d = el(doc, 'details');
  const src = facts.ingredients.source;
  if (!src) {
    d.appendChild(el(doc, 'summary', { text: 'Ingredients text read from this page' }));
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.noIngredients }));
  } else {
    d.appendChild(el(doc, 'summary', { text: `Ingredients text read from this page (source: ${SOURCE_TEXT[src]})` }));
    const terms = [];
    for (const r of results) for (const t of r.terms || []) { const w = t.mark || (r.tier === 'info' ? '' : t.text); if (w) terms.push(w); }
    const p = el(doc, 'p', { cls: 'small' });
    for (const part of highlightParts(facts.ingredients.text, terms)) {
      p.appendChild(part.mark ? el(doc, 'mark', { text: part.text }) : doc.createTextNode(part.text));
    }
    d.appendChild(p);
    if (facts.ingredients.truncated) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.shortened }));
  }
  const m = facts.meta || {};
  const bits = [];
  if (m.manufacturer) bits.push('Manufacturer: ' + m.manufacturer);
  if (m.genericName) bits.push('Generic name: ' + m.genericName);
  if (bits.length) d.appendChild(el(doc, 'p', { cls: 'small', text: bits.join(', ') }));
  return d;
}

function applyStyles(doc, shadow) {
  const win = doc.defaultView || globalThis;
  try {
    if (typeof win.CSSStyleSheet === 'function' && 'replaceSync' in win.CSSStyleSheet.prototype && 'adoptedStyleSheets' in shadow) {
      const sheet = new win.CSSStyleSheet();
      sheet.replaceSync(CSS);
      shadow.adoptedStyleSheets = [sheet];
      return;
    }
  } catch (e) { /* fall through to a style element */ }
  shadow.appendChild(el(doc, 'style', { text: CSS }));
}

/** ctx = { info: {version, rulesCommit}, pageUrl, save? }. Returns the host element (already attached). */
export function renderBadge(doc, results, facts, ctx) {
  for (const old of doc.querySelectorAll('[data-claimcheck="host"]')) old.remove();
  const host = doc.createElement('div');
  host.setAttribute('data-claimcheck', 'host');
  // `all: initial` must come first so it does not reset the position properties after it.
  for (const [k, v] of [['all', 'initial'], ['position', 'fixed'], ['right', '16px'], ['bottom', '16px'], ['z-index', '2147483000']]) {
    host.style.setProperty(k, v);
  }
  const shadow = host.attachShadow({ mode: 'open' });
  applyStyles(doc, shadow);

  const wrap = el(doc, 'div', { cls: 'wrap' });
  const panel = el(doc, 'div', { cls: 'panel', attrs: { role: 'region', 'aria-label': 'ClaimCheck results' } });
  panel.hidden = true;
  const top = ['mismatch', 'note', 'info', 'cannot-check', 'none'].find((t) => results.some((r) => r.tier === t));
  const pill = el(doc, 'button', { cls: 'pill', text: pillText(results), attrs: { type: 'button', 'aria-expanded': 'false', 'data-cc-top': top } });
  const setOpen = (open) => { panel.hidden = !open; pill.setAttribute('aria-expanded', String(open)); };
  pill.addEventListener('click', () => setOpen(panel.hidden));
  shadow.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !panel.hidden) { setOpen(false); pill.focus(); } });

  const dismiss = el(doc, 'button', { cls: 'btn', text: STRINGS.dismiss, attrs: { type: 'button' } });
  dismiss.addEventListener('click', () => host.remove());
  panel.appendChild(el(doc, 'div', { cls: 'head', children: [el(doc, 'h2', { text: STRINGS.title }), dismiss] }));
  panel.appendChild(el(doc, 'p', { cls: 'sub', text: STRINGS.subtitle }));
  const ruled = new Set();
  results.forEach((r, i) => {
    const withRule = !ruled.has(r.claim);
    ruled.add(r.claim);
    panel.appendChild(buildBlock(doc, r, ctx, facts, i, withRule));
  });
  panel.appendChild(buildIngredients(doc, facts, results));
  const commit = String((ctx.info && ctx.info.rulesCommit) || '').slice(0, 7);
  panel.appendChild(el(doc, 'p', { cls: 'foot', text: `${STRINGS.footer} Rules: off-claims ${commit}.` }));

  wrap.appendChild(panel);
  wrap.appendChild(pill);
  shadow.appendChild(wrap);
  doc.body.appendChild(host);
  return host;
}
