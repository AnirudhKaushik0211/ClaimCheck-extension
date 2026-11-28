// Shadow DOM UI. Built with createElement and textContent only: page text is never parsed as markup.
// This module renders what evaluate() decided; it contains no tier logic.
import { highlightParts } from './highlight.mjs';
import { makeRecord, REASONS } from './feedback-schema.mjs';
import { saveFeedback } from './feedback.mjs';
import { parseNutrition } from './nutrition.mjs';

export const STRINGS = {
  title: 'ClaimCheck',
  subtitle: "Reads this page on your device. Nothing is sent anywhere.",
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
  footer: 'Text only. Not legal advice.',
  descriptionCaution: 'Descriptions sometimes cover other variants; check the pack.',
  imageCaution: 'Read from a pack image (OCR); it may contain errors.',
  reading: 'Reading pack images',
  refining: 'Refining the read of the ingredients image',
  quickRead: 'Quick read (lower accuracy)',
  refinedRead: 'Refined read',
  ocrLabel: 'Read from pack image (OCR) \u2014 may contain errors',
  noneFound: 'Could not find an ingredients list in pack images — could not verify',
  failed: 'Pack images could not be read',
  autoOff: 'Auto-read pack images is off in options',
  cancelled: 'Reading pack images was cancelled',
  readImages: 'Read pack images',
  reread: 'Re-read',
  compare: 'Compare with pack',
  comparing: 'Checking pack',
  matchPack: 'Ingredients match pack (read by OCR \u2014 check the photo)',
  consistentPack: 'Consistent with claim (read from pack \u2014 check the photo)',
  packRead: 'Read on the pack:',
  packNutritionTitle: 'Nutrition from pack (read by OCR \u2014 check the photo)',
  packNutritionNote: 'Only rows read clearly are shown. Unclear rows are left out.',
  packNutritionNone: 'No nutrition table was read clearly from the pack images.',
  checkingPack: 'Checking pack images\u2026',
  partialRead: 'Pack ingredients read only in part; not compared',
  differsTag: 'differs',
  disclaimerPack: 'Pack shows "Contains naturally occurring sugars" (read by OCR; check the image).',
  disclaimerNone: 'The statement "CONTAINS NATURALLY OCCURRING SUGARS" that Reg 6(1)(b) asks for when sugars are naturally present was not found on the page or the pack images read (OCR may miss small text).',
  rulesLabel: 'ClaimCheck rules',
  differs: 'Differs from pack text read by OCR. OCR may contain errors; check the photo.',
  sameAsPack: 'No differences found against the pack text read by OCR. OCR may contain errors; check the photo.',
  onPack: 'On the pack image, not in the page text:',
  onPage: 'In the page text, not on the pack image:',
  packDiffer: 'Page and pack ingredients differ (read by OCR — check the photo)',
  openImage: 'Open the pack image',
  why: 'Why / rule used',
  notCheckable: 'Not checkable from page text',
  minorNotes: 'Minor notes',
  organicLogo: "FSSAI's organic logo (Jaivik Bharat) is optional on the pack and is not verified here."
};

const REASON_TEXT = {
  'no-ingredients': 'Cannot check: no ingredients text on this page. The label may be in images. Check the pack photo.',
  'no-nutrition': 'Cannot check: nutrition not on page',
  'nutrition-basis-unclear': 'Cannot check: the value is on the page but not stated per 100 g or per 100 ml',
  'needs-declared-value': 'Cannot check: cholesterol needs a declared value (at most 5 mg per 100 g for "free", 20 mg for "low"); none on this page',
  'read-error': 'Cannot check: ClaimCheck could not read this page',
  'ocr-low-confidence': 'Could not verify: the pack image text was read with low confidence. Check the pack photo.'
};
const KIND_TEXT = {
  sweetener: 'sweetener',
  'sugar-like': 'sugar-like',
  debatable: 'debatable (not counted as added sugar)',
  'acidity-regulator': 'acidity regulator in most products'
};
const SOURCE_TEXT = { 'important-information': 'Important information', 'product-description': 'Product description', 'aplus-text': 'A+ text', 'product-details': 'Product details', ocr: 'Pack image (OCR)' };
const DISCLAIMER_TEXT = { disclaimer: STRINGS.disclaimer, 'disclaimer-pack': STRINGS.disclaimerPack, 'disclaimer-none': STRINGS.disclaimerNone };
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
.pill[data-cc-top="mismatch"] { border-color: #9a3b00; border-width: 2px; background: #fde7d9; }
.pill[data-cc-top="note"] { border-color: #0b57d0; border-width: 2px; background: #e8f0fe; }
.pill[data-cc-top="pass"] { border-color: #1e6b35; background: #eaf6ee; }
.pill[data-cc-top="minor"], .pill[data-cc-top="nothing"] { border-color: #5f6368; color: #404040; }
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
.group { border-top: 1px solid #c4c7c5; padding-top: 6px; margin-top: 6px; }
.group .block { border-top: 0; padding: 4px 0; }
.block.none .sym { background: #eaf6ee; border-color: #1e6b35; color: #14532d; }
.unverified { font-style: italic; }
details.notcheck, details.minor { border-top: 1px solid #c4c7c5; padding-top: 6px; margin-top: 6px; }
.claimhead { font-size: 13px; margin: 0 0 4px; }
.alert { border: 2px dashed #6a3fa0; background: #f3ecfb; border-radius: 6px; padding: 6px 8px; margin: 6px 0; }
.pill[data-cc-differ="1"] { border-style: dashed; border-color: #6a3fa0; }
.chip { display: inline-block; border: 1px solid #5f6368; border-radius: 999px; padding: 0 8px; margin: 0 4px 2px 0; font-size: 11px; background: #f1f3f4; }
pre.snip { white-space: pre-wrap; font: 12px/1.4 ui-monospace, monospace; background: #f6f6f6; padding: 4px; margin: 4px 0; }
.matchnote { border: 1px solid #1e6b35; background: #eaf6ee; border-radius: 6px; padding: 6px 8px; margin: 6px 0; }
table.nut { border-collapse: collapse; font-size: 12px; margin: 4px 0; }
table.nut th, table.nut td { border: 1px solid #c4c7c5; padding: 1px 6px; text-align: left; }
table.nut tr[data-cc-differs="1"] td { background: #fde7d9; }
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

const APPARENT_NONE = {
  vegan: 'No animal-derived ingredient found in the page text.',
  natural: 'The ingredient list is consistent with this wording.',
  pure: 'The ingredient list is consistent with this wording.',
  fresh: 'The ingredient list does not suggest processing.'
};
const APPARENT_EXPLAIN = 'This may have an explanation, such as a different variant or a vegan or natural version of the product.';
/** Wording for the claim families (vegan, natural, pure, fresh): an apparent inconsistency, never an accusation. */
function apparentSentence(r, q) {
  if (r.tier === 'mismatch') {
    if (r.terms.every((t) => t.kind === 'animal')) return [`Apparent inconsistency: ${q}, ingredients list `, ...termParts(r.terms, false), `. ${APPARENT_EXPLAIN} ${STRINGS.checkPhoto}`];
    return [`Apparent inconsistency: ${q}; ${r.terms.map((t) => t.text).join('; ')}. ${APPARENT_EXPLAIN} ${STRINGS.checkPhoto}`];
  }
  if (r.tier === 'none') return [`No conflict found: ${q}. ${APPARENT_NONE[r.claim] || 'Nothing in the page text conflicts with it.'} Text only; the pack photo is the reference.`];
  return null;
}
export function resultSentence(r) {
  const q = `label says '${r.claimPhrase}'`;
  if (r.wording === 'apparent') { const s = apparentSentence(r, q); if (s) return s; }
  const mm = r.viaOcr ? 'Possible mismatch (from image)' : 'Possible mismatch';
  const kind = r.detail && r.detail.kind;
  const disclaimer = DISCLAIMER_TEXT[kind] ? ' ' + DISCLAIMER_TEXT[kind] : '';
  if (r.tier === 'mismatch' && r.detail) return [`${mm}: ${q}, ${r.fromPack ? 'pack image shows' : 'page shows'} ${r.detail.text}. ${STRINGS.checkPhoto}`];
  if (r.tier === 'none' && r.fromPack) return [`${STRINGS.consistentPack}: ${q}; pack image shows ${r.detail ? r.detail.text : 'a value within the limit'}.`];
  if (r.tier === 'mismatch') return [`${mm}: ${q}, ingredients list `, ...termParts(r.terms, false), `. ${STRINGS.checkPhoto}`];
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
const HEAD_RANK = { mismatch: 0, note: 1, none: 2, info: 3, 'cannot-check': 4 };
const BUCKET_ORDER = ['mismatch', 'note', 'pass', 'pending', 'minor', 'nothing'];
const PENDING_REASONS = new Set(['no-nutrition', 'nutrition-basis-unclear', 'needs-declared-value']);
// A nutrient claim waits on the pack read while a job that looks for nutrition is running; once it settles the claim shows its final state.
const isPending = (head, job) => head.tier === 'cannot-check' && head.check === 'nutrition' && PENDING_REASONS.has(head.reason) && Boolean(job) && job.phase === 'running' && job.nutrition !== false;
const QUALIFIER_NOTE = /composite food; the food itself is not called natural/;
// Minor: an info-only claim (for example a compliant sweetener) or a natural-claim note that only says a word describes one ingredient of a composite food (e.g. "natural antioxidants").
const isMinorNote = (r) => r.tier === 'note' && r.claim === 'natural' && QUALIFIER_NOTE.test((r.detail && r.detail.text) || '');
/**
 * One card per claim. head is the strongest real result (mismatch, note, info, consistent) or, when the claim has no real
 * result, its cannot-check result. unverified holds the cannot-check results that sit under a real headline.
 * bucket: mismatch | note | pass | minor | nothing.
 */
export function summarizeClaims(results, job) {
  const map = new Map();
  for (const r of results) {
    if (!map.has(r.claim)) map.set(r.claim, []);
    map.get(r.claim).push(r);
  }
  return [...map.values()].map((rs) => {
    const sorted = [...rs].sort((a, b) => HEAD_RANK[a.tier] - HEAD_RANK[b.tier]);
    const real = sorted.filter((r) => r.tier !== 'cannot-check');
    const head = sorted[0];
    const bucket = head.tier === 'mismatch' ? 'mismatch'
      : head.tier === 'info' ? 'minor'
        : head.tier === 'note' ? (real.every(isMinorNote) ? 'minor' : 'note')
        : head.tier === 'none' ? 'pass' : isPending(head, job) ? 'pending' : 'nothing';
    return { claim: head.claim, head, real, unverified: sorted.filter((r) => r.tier === 'cannot-check' && real.length), blocks: real.length ? real : sorted, bucket };
  });
}
/** Short badge text by the strongest tier present. Never "cannot check" while any claim has a real result. */
export function badgeSummary(cards) {
  const n = (b) => cards.filter((c) => c.bucket === b).length;
  const plural = (k, one, many) => `${k} ${k === 1 ? one : many}`;
  if (n('mismatch')) return plural(n('mismatch'), 'possible mismatch', 'possible mismatches');
  if (n('note')) return plural(n('note'), 'note', 'notes');
  if (n('pass')) return '\u2713 ' + plural(n('pass'), 'check passed', 'checks passed') + (cards.filter((c) => c.bucket === 'pass').every((c) => c.head.fromPack) ? ' (pack read by OCR)' : '');
  if (n('pending')) return STRINGS.checkingPack;
  if (n('minor')) return plural(n('minor'), 'minor note', 'minor notes');
  return 'Nothing checkable';
}
const pillText = (cards) => 'ClaimCheck: ' + badgeSummary(cards);
// Short names for the parts of a claim that page text can never settle.
function unverifiedName(r) {
  if (r.claim === 'vegan') return 'vegan logo, animal testing';
  if (r.claim === 'organic') return 'organic certification';
  return {
    'needs-lab': 'a lab test',
    'no-nutrition': 'nutrition values (not on the page)',
    'nutrition-basis-unclear': 'nutrition values (basis not stated)',
    'needs-declared-value': 'a declared cholesterol value',
    'no-ingredients': 'ingredients (not on the page)',
    'ocr-low-confidence': 'pack image text (low confidence)'
  }[r.reason] || 'part of this claim (see Why / rule used)';
}
export function unverifiedLine(rs) {
  return 'Not checkable from text: ' + [...new Set(rs.map(unverifiedName))].join(', ');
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

function ruleDetails(doc, rule, unverified = []) {
  const d = el(doc, 'details', { cls: 'rule' });
  d.appendChild(el(doc, 'summary', { text: STRINGS.why }));
  d.appendChild(el(doc, 'p', { text: 'Rule used: ' + rule.title }));
  d.appendChild(el(doc, 'p', { text: rule.text }));
  d.appendChild(el(doc, 'p', { text: rule.citation }));
  if (rule.id === 'R-PROTEIN' || rule.id === 'R-PROTEIN-SOURCE') d.appendChild(el(doc, 'p', { text: STRINGS.rdaNote }));
  for (const r of unverified) d.appendChild(el(doc, 'p', { text: resultSentence(r).join('') }));
  return d;
}
const titleMentionText = (v) => `Title mentions "${v}"; basis not stated`;
function nutritionJobNote(doc, body, r, ctx, facts) {
  if (r.check !== 'nutrition' || !ctx.job) return;
  if (ctx.job.phase === 'running') body.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.reading}\u2026`, attrs: { role: 'status' } }));
  else if (ctx.job.phase === 'failed' && !(facts.packNutrition && facts.packNutrition.rows && facts.packNutrition.rows.length)) body.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.failed }));
  else if (ctx.job.phase === 'done' && !(facts.packNutrition && facts.packNutrition.rows && facts.packNutrition.rows.length)) body.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.packNutritionNone }));
}

function buildBlock(doc, r, ctx, facts, uid) {
  const block = el(doc, 'div', { cls: 'block ' + r.tier });
  const row = el(doc, 'div', { cls: 'row' });
  row.appendChild(el(doc, 'span', { cls: 'sym', text: SYMBOL[r.tier], attrs: { 'aria-hidden': 'true' } }));
  const body = el(doc, 'div');
  body.appendChild(sentence(doc, resultSentence(r)));
  if (r.tier === 'cannot-check') body.appendChild(el(doc, 'p', { cls: 'small', text: `Claim: '${r.claimPhrase}'` }));
  const act = ctx.actions || {};
  if (r.fromPack) {
    for (const x of r.fromPack.rows || []) body.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.packRead} "${x.text}" (gallery image ${r.fromPack.imageIndex})` }));
    if (act.openImage) body.appendChild(button(doc, STRINGS.openImage, () => act.openImage(r.fromPack.imageIndex)));
  }
  if (r.claim === 'organic') {
    body.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.organicLogo }));
    if (r.detail && r.detail.mark) body.appendChild(el(doc, 'p', { cls: 'small', text: `Pack image shows "${r.detail.mark}" (read by OCR; logo itself not verified).` }));
  }
  if (r.detail && r.detail.kind === 'disclaimer-pack' && r.detail.imageIndex) {
    body.appendChild(el(doc, 'p', { cls: 'small', text: `Read from gallery image ${r.detail.imageIndex}.` }));
    if (act.openImage) body.appendChild(button(doc, STRINGS.openImage, () => act.openImage(r.detail.imageIndex)));
  }
  if (r.titleMention) body.appendChild(el(doc, 'p', { cls: 'small', text: titleMentionText(r.titleMention) }));
  if (r.tier === 'cannot-check') nutritionJobNote(doc, body, r, ctx, facts);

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
  return block;
}

function button(doc, text, onClick) {
  const b = el(doc, 'button', { cls: 'btn', text, attrs: { type: 'button' } });
  b.addEventListener('click', onClick);
  return b;
}
function highlighted(doc, text, terms) {
  const p = el(doc, 'p', { cls: 'small' });
  for (const part of highlightParts(text, terms)) {
    p.appendChild(part.mark ? el(doc, 'mark', { text: part.text }) : doc.createTextNode(part.text));
  }
  return p;
}
function ocrStatus(doc, d, facts, ctx) {
  const ocr = ctx.ocr || { phase: 'idle' };
  const act = ctx.actions || {};
  if (ocr.phase === 'running') {
    const where = ocr.index ? ` (image ${ocr.index} of ${ocr.total})` : '';
    d.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.reading}\u2026${where}`, attrs: { role: 'status' } }));
    d.appendChild(button(doc, STRINGS.cancel, () => act.cancel && act.cancel()));
  } else if (ocr.phase === 'none') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.noneFound }));
    d.appendChild(button(doc, STRINGS.reread, () => act.reread && act.reread()));
  } else if (ocr.phase === 'failed') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.failed }));
    d.appendChild(button(doc, STRINGS.reread, () => act.reread && act.reread()));
  } else if (ocr.phase === 'off' || ocr.phase === 'cancelled') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: ocr.phase === 'off' ? STRINGS.autoOff : STRINGS.cancelled }));
    d.appendChild(button(doc, STRINGS.readImages, () => act.read && act.read()));
  }
}
function compareView(doc, d, facts, ctx) {
  const cmp = ctx.compare || { phase: 'idle' };
  const act = ctx.actions || {};
  if (cmp.phase === 'idle') {
    d.appendChild(button(doc, STRINGS.compare, () => act.compare && act.compare()));
  } else if (cmp.phase === 'running') {
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.comparing + '\u2026', attrs: { role: 'status' } }));
    d.appendChild(button(doc, STRINGS.cancel, () => act.cancel && act.cancel()));
  } else if (cmp.phase === 'done') {
    const diff = cmp.diff || { onlyOnPack: [], onlyOnPage: [] };
    const none = !diff.onlyOnPack.length && !diff.onlyOnPage.length;
    d.appendChild(el(doc, 'p', { cls: 'small', text: none ? (cmp.partial ? STRINGS.partialRead : STRINGS.sameAsPack) : STRINGS.differs }));
    if (cmp.imageIndex && act.openImage) d.appendChild(button(doc, STRINGS.openImage, () => act.openImage(cmp.imageIndex)));
    if (diff.onlyOnPack.length) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPack + ' ' + diff.onlyOnPack.join('; ') }));
    if (diff.onlyOnPage.length) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPage + ' ' + diff.onlyOnPage.join('; ') }));
    if (cmp.imageIndex) d.appendChild(el(doc, 'p', { cls: 'small', text: `Pack text read from gallery image ${cmp.imageIndex}.` }));
    if (cmp.snippet) d.appendChild(el(doc, 'pre', { cls: 'snip', text: cmp.snippet }));
  } else {
    d.appendChild(el(doc, 'p', { cls: 'small', text: cmp.phase === 'none' ? STRINGS.noneFound : STRINGS.failed }));
    d.appendChild(button(doc, STRINGS.compare, () => act.compare && act.compare()));
  }
}
function buildIngredients(doc, facts, results, ctx) {
  const src = facts.ingredients.source;
  const ocr = ctx.ocr || { phase: 'idle' };
  const d = el(doc, 'details', { attrs: !src || src === 'ocr' || (ctx.compare && ctx.compare.phase !== 'idle') ? { open: '' } : {} });
  const terms = [];
  for (const r of results) for (const t of r.terms || []) { const w = t.mark || (r.tier === 'info' ? '' : t.text); if (w) terms.push(w); }
  if (!src) {
    d.appendChild(el(doc, 'summary', { text: 'Ingredients text read from this page' }));
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.noIngredients }));
    ocrStatus(doc, d, facts, ctx);
  } else if (src === 'ocr') {
    d.appendChild(el(doc, 'summary', { text: 'Ingredients read from the pack image' }));
    d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.ocrLabel + (ocr.imageIndex ? ` (gallery image ${ocr.imageIndex})` : '') }));
    const tag = ocr.refined ? STRINGS.refinedRead : STRINGS.quickRead;
    d.appendChild(el(doc, 'p', { cls: 'small', text: tag + (ocr.phase === 'running' && !ocr.refined ? '. ' + STRINGS.refining + '\u2026' : ''), attrs: { role: 'status' } }));
    d.appendChild(highlighted(doc, facts.ingredients.text, terms));
    if (facts.ingredients.snippet) d.appendChild(el(doc, 'pre', { cls: 'snip', text: facts.ingredients.snippet }));
    if (ocr.phase === 'running') d.appendChild(button(doc, STRINGS.cancel, () => ctx.actions && ctx.actions.cancel && ctx.actions.cancel()));
    else d.appendChild(button(doc, STRINGS.reread, () => ctx.actions && ctx.actions.reread && ctx.actions.reread()));
  } else {
    d.appendChild(el(doc, 'summary', { text: `Ingredients text read from this page (source: ${SOURCE_TEXT[src]})` }));
    d.appendChild(highlighted(doc, facts.ingredients.text, terms));
    if (facts.ingredients.truncated) d.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.shortened }));
    if (facts.imageUrls && facts.imageUrls.length && ctx.actions && ctx.actions.compare) compareView(doc, d, facts, ctx);
  }
  const m = facts.meta || {};
  const bits = [];
  if (m.manufacturer) bits.push('Manufacturer: ' + m.manufacturer);
  if (m.genericName) bits.push('Generic name: ' + m.genericName);
  if (bits.length) d.appendChild(el(doc, 'p', { cls: 'small', text: bits.join(', ') }));
  return d;
}
/** Footer: the public name of the rules and the first 7 characters of the rules file's sha256. */
export function footerText(info) {
  const sha = String((info && info.rulesSha256) || '').slice(0, 7);
  return `${STRINGS.footer} Rules: ${STRINGS.rulesLabel} ${sha}.`;
}
const fmtValue = (x) => String(Math.round(x * 1000) / 1000);
// Page values come in rule units (g, energy kcal or kJ, cholesterol mg); they are shown in the unit the pack row used.
function inUnit(ruleValue, key, unit) {
  if (key === 'energy-kcal' || key === 'energy-kj' || key === 'cholesterol') return key === 'cholesterol' && unit === 'g' ? ruleValue / 1000 : ruleValue;
  return unit === 'mg' ? ruleValue * 1000 : unit === 'mcg' ? ruleValue * 1e6 : ruleValue;
}
const TOLERANCE = { 'energy-kcal': 5, 'energy-kj': 20, cholesterol: 1, sodium: 0.005 };
/** True when a page value and a pack value (both in rule units) differ by more than a small tolerance. */
export function valuesDiffer(key, a, b) {
  const abs = TOLERANCE[key] != null ? TOLERANCE[key] : 0.1;
  return Math.abs(a - b) > Math.max(abs, 0.05 * Math.max(Math.abs(a), Math.abs(b)));
}
/** Rows for the pack nutrition table: [{ name, pack, serve, page, differs }] with display strings. Pure. */
export function packNutritionRows(pack, nutritionTexts) {
  if (!pack || !Array.isArray(pack.rows)) return [];
  const page = parseNutrition(nutritionTexts || []).found;
  return pack.rows.map((r) => {
    const p = page[r.rule.key];
    const pageVal = p && p.basis === 'per-100' ? p.value : null;
    return {
      key: r.rule.key, name: r.name,
      pack: `${fmtValue(r.per100.value)} ${r.per100.unit}`,
      serve: r.perServe ? `${fmtValue(r.perServe.value)} ${r.perServe.unit}` : '',
      page: pageVal == null ? '' : `${fmtValue(inUnit(pageVal, r.rule.key, r.per100.unit))} ${r.per100.unit}`,
      differs: pageVal != null && valuesDiffer(r.rule.key, pageVal, r.rule.value)
    };
  });
}
function buildPackNutrition(doc, facts, ctx) {
  const pack = facts.packNutrition;
  const rows = packNutritionRows(pack, facts.nutritionTexts);
  if (!rows.length) return null;
  const d = el(doc, 'details', { cls: 'packnut', attrs: { open: '' } });
  d.appendChild(el(doc, 'summary', { text: STRINGS.packNutritionTitle }));
  const withServe = rows.some((r) => r.serve);
  const withPage = rows.some((r) => r.page);
  const head = ['Nutrient', `Pack ${pack.basis}`, ...(withServe ? ['Pack per serve'] : []), ...(withPage ? [`Page ${pack.basis}`, ''] : [])];
  const table = el(doc, 'table', { cls: 'nut' });
  table.appendChild(el(doc, 'tr', { children: head.map((h) => el(doc, 'th', { text: h })) }));
  for (const r of rows) {
    const cells = [r.name, r.pack, ...(withServe ? [r.serve] : []), ...(withPage ? [r.page, r.differs ? STRINGS.differsTag : ''] : [])];
    table.appendChild(el(doc, 'tr', { attrs: r.differs ? { 'data-cc-differs': '1' } : {}, children: cells.map((c) => el(doc, 'td', { text: c })) }));
  }
  d.appendChild(table);
  d.appendChild(el(doc, 'p', { cls: 'small', text: `${STRINGS.packNutritionNote} Read from gallery image ${pack.imageIndex}.` }));
  if (ctx.actions && ctx.actions.openImage) d.appendChild(button(doc, STRINGS.openImage, () => ctx.actions.openImage(pack.imageIndex)));
  return d;
}
function buildCard(doc, card, ctx, facts, uidBase) {
  const first = card.head;
  const g = el(doc, 'div', { cls: 'group', attrs: { 'data-cc-bucket': card.bucket } });
  g.appendChild(el(doc, 'h3', { cls: 'claimhead', text: `Claim: '${first.claimPhrase}'` }));
  const chips = el(doc, 'div');
  [...new Set(first.claimSources || [])].forEach((label, i) => {
    if (i) chips.appendChild(doc.createTextNode(' \u00b7 '));
    chips.appendChild(el(doc, 'span', { cls: 'chip', text: label }));
  });
  g.appendChild(chips);
  if (first.confidence === 'stated-in-description') g.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.descriptionCaution }));
  if (first.confidence === 'from-image') g.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.imageCaution }));
  if (card.bucket === 'pending') {
    g.appendChild(el(doc, 'p', { cls: 'msg', text: STRINGS.checkingPack, attrs: { role: 'status' } }));
    if (first.titleMention) g.appendChild(el(doc, 'p', { cls: 'small', text: titleMentionText(first.titleMention) }));
    g.appendChild(ruleDetails(doc, first.rule, []));
    return g;
  }
  card.blocks.forEach((r, i) => g.appendChild(buildBlock(doc, r, ctx, facts, uidBase + i)));
  if (card.unverified.length) {
    g.appendChild(el(doc, 'p', { cls: 'small unverified', text: unverifiedLine(card.unverified) }));
    for (const r of card.unverified) {
      const slot = el(doc, 'div');
      nutritionJobNote(doc, slot, r, ctx, facts);
      if (slot.firstChild) g.appendChild(slot);
    }
  }
  g.appendChild(ruleDetails(doc, first.rule, card.unverified));
  return g;
}
// The "Not checkable from page text" section remembers whether it was open (chrome.storage.local, key uiState).
const UI_KEY = 'uiState';
const uiState = { open: false, loaded: false, live: null };
const uiArea = () => { const c = globalThis.chrome; return c && c.storage && c.storage.local ? c.storage.local : null; };
function loadOpenState() {
  if (uiState.loaded) return;
  uiState.loaded = true;
  const area = uiArea();
  if (!area) return;
  try {
    Promise.resolve(area.get(UI_KEY)).then((v) => {
      if (v && v[UI_KEY] && v[UI_KEY].notCheckableOpen === true) { uiState.open = true; if (uiState.live) uiState.live.open = true; }
    }).catch(() => {});
  } catch (e) { /* storage unavailable: the section starts collapsed */ }
}
function saveOpenState(open) {
  const area = uiArea();
  if (!area) return;
  try { Promise.resolve(area.set({ [UI_KEY]: { notCheckableOpen: open } })).catch(() => {}); } catch (e) { /* not saved */ }
}
function collapsedGroup(doc, cls, title, cards, ctx, facts, uidStart, persist) {
  const d = el(doc, 'details', { cls, attrs: persist && uiState.open ? { open: '' } : {} });
  d.appendChild(el(doc, 'summary', { text: `${title} (${cards.length})` }));
  let uid = uidStart;
  for (const card of cards) { d.appendChild(buildCard(doc, card, ctx, facts, uid)); uid += card.blocks.length; }
  if (persist) {
    uiState.live = d;
    d.addEventListener('toggle', () => { if (d.open !== uiState.open) { uiState.open = d.open; saveOpenState(d.open); } });
    loadOpenState();
  }
  return d;
}function applyStyles(doc, shadow) {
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

const differAlert = (ctx) => Boolean(ctx.compare && ctx.compare.alert);
function buildWrap(doc, results, facts, ctx, host, shadow, open) {
  const cards = summarizeClaims(results, ctx.job);
  const wrap = el(doc, 'div', { cls: 'wrap' });
  const panel = el(doc, 'div', { cls: 'panel', attrs: { role: 'region', 'aria-label': 'ClaimCheck results' } });
  panel.hidden = !open;
  const top = BUCKET_ORDER.find((b) => cards.some((c) => c.bucket === b)) || 'nothing';
  const pill = el(doc, 'button', { cls: 'pill', text: pillText(cards) + (differAlert(ctx) ? ' · page and pack differ' : ''), attrs: { type: 'button', 'aria-expanded': String(Boolean(open)), 'data-cc-top': top, ...(differAlert(ctx) ? { 'data-cc-differ': '1' } : {}) } });
  pill.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    pill.setAttribute('aria-expanded', String(!panel.hidden));
  });
  const dismiss = el(doc, 'button', { cls: 'btn', text: STRINGS.dismiss, attrs: { type: 'button' } });
  dismiss.addEventListener('click', () => host.remove());
  panel.appendChild(el(doc, 'div', { cls: 'head', children: [el(doc, 'h2', { text: STRINGS.title }), dismiss] }));
  panel.appendChild(el(doc, 'p', { cls: 'sub', text: STRINGS.subtitle }));
  if (differAlert(ctx)) {
    const diff = ctx.compare.diff;
    const alert = el(doc, 'div', { cls: 'alert', attrs: { role: 'status' } });
    alert.appendChild(el(doc, 'p', { cls: 'msg', text: STRINGS.packDiffer }));
    if (diff.onlyOnPack.length) alert.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPack + ' ' + diff.onlyOnPack.join('; ') }));
    if (diff.onlyOnPage.length) alert.appendChild(el(doc, 'p', { cls: 'small', text: STRINGS.onPage + ' ' + diff.onlyOnPage.join('; ') }));
    if (ctx.compare.imageIndex) {
      alert.appendChild(el(doc, 'p', { cls: 'small', text: `Pack text read from gallery image ${ctx.compare.imageIndex}.` }));
      if (ctx.actions && ctx.actions.openImage) alert.appendChild(button(doc, STRINGS.openImage, () => ctx.actions.openImage(ctx.compare.imageIndex)));
    }
    panel.appendChild(alert);
  } else if (ctx.compare && ctx.compare.match) {
    const note = el(doc, 'div', { cls: 'matchnote', attrs: { role: 'status' } });
    note.appendChild(el(doc, 'p', { cls: 'msg', text: STRINGS.matchPack }));
    if (ctx.compare.imageIndex) {
      note.appendChild(el(doc, 'p', { cls: 'small', text: `Pack text read from gallery image ${ctx.compare.imageIndex}.` }));
      if (ctx.actions && ctx.actions.openImage) note.appendChild(button(doc, STRINGS.openImage, () => ctx.actions.openImage(ctx.compare.imageIndex)));
    }
    panel.appendChild(note);
  } else if (ctx.compare && ctx.compare.partial && ctx.compare.phase === 'done') {
    panel.appendChild(el(doc, 'p', { cls: 'small partialnote', text: STRINGS.partialRead, attrs: { role: 'status' } }));
  }
  let uid = 0;
  for (const bucket of BUCKET_ORDER) {
    const inBucket = cards.filter((c) => c.bucket === bucket);
    if (!inBucket.length) continue;
    if (bucket === 'minor') panel.appendChild(collapsedGroup(doc, 'minor', STRINGS.minorNotes, inBucket, ctx, facts, uid, false));
    else if (bucket === 'nothing') panel.appendChild(collapsedGroup(doc, 'notcheck', STRINGS.notCheckable, inBucket, ctx, facts, uid, true));
    else { let u = uid; for (const card of inBucket) { panel.appendChild(buildCard(doc, card, ctx, facts, u)); u += card.blocks.length; } }
    uid += inBucket.reduce((n, c) => n + c.blocks.length, 0);
  }
  panel.appendChild(buildIngredients(doc, facts, results, ctx));
  const packTable = buildPackNutrition(doc, facts, ctx);
  if (packTable) panel.appendChild(packTable);
  panel.appendChild(el(doc, 'p', { cls: 'foot', text: footerText(ctx.info) }));
  wrap.appendChild(panel);
  wrap.appendChild(pill);
  return wrap;
}
/**
 * ctx = { info: {version, rulesCommit}, pageUrl, save?, ocr?, compare?, actions? }.
 * When a host already exists its contents are replaced in place (no new node, no flicker, panel state kept).
 * Returns the host element (attached).
 */
export function renderBadge(doc, results, facts, ctx) {
  const hosts = [...doc.querySelectorAll('[data-claimcheck="host"]')];
  const existing = hosts.find((h) => h.shadowRoot && h.shadowRoot.querySelector('.wrap'));
  for (const h of hosts) if (h !== existing) h.remove();
  if (existing) {
    const shadow = existing.shadowRoot;
    const old = shadow.querySelector('.wrap');
    const open = !shadow.querySelector('.panel').hidden;
    old.replaceWith(buildWrap(doc, results, facts, ctx, existing, shadow, open));
    return existing;
  }
  const host = doc.createElement('div');
  host.setAttribute('data-claimcheck', 'host');
  // `all: initial` must come first so it does not reset the position properties after it.
  for (const [k, v] of [['all', 'initial'], ['position', 'fixed'], ['right', '16px'], ['bottom', '16px'], ['z-index', '2147483000']]) {
    host.style.setProperty(k, v);
  }
  const shadow = host.attachShadow({ mode: 'open' });
  applyStyles(doc, shadow);
  shadow.addEventListener('keydown', (e) => {
    const panel = shadow.querySelector('.panel');
    if (e.key === 'Escape' && panel && !panel.hidden) {
      panel.hidden = true;
      const pill = shadow.querySelector('.pill');
      pill.setAttribute('aria-expanded', 'false');
      pill.focus();
    }
  });
  shadow.appendChild(buildWrap(doc, results, facts, ctx, host, shadow, false));
  doc.body.appendChild(host);
  return host;
}
