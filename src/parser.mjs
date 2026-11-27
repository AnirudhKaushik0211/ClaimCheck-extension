// Reads the product sections of an Amazon.in page. Pure function over a Document.
// Text only. Nothing outside the sections listed here is read.
import { textOf, clip } from './text.mjs';

const SOURCES = [
  ['important-information', ['#important-information']],
  ['product-description', ['#productDescription', '#productDescription_feature_div']],
  ['aplus-text', ['#aplus', '#aplus_feature_div', '#aplusBatch', '[data-feature-name="aplus"]']]
];
const LABEL_RE = /\bingredients?(?:\s+list)?\s*[:\-\u2013\u2014]\s*/i;
const STOP_RE = /\b(?:legal\s+disclaimer|product\s+description|safety\s+information|nutrition(?:al)?\s+(?:information|facts|value)|allergen\s+information|manufacturer\s+details?|from\s+the\s+manufacturer)\b|\b(?:directions?(?:\s+for\s+use)?|indications?)\s*:/i;
const MAX_SECTION_READ = 20000;
const MAX_INGREDIENTS = 2500;
const MAX_TITLE = 300;
const MAX_BULLET = 600;
const MAX_BULLETS = 15;

export function extractIngredients(sectionText) {
  const m = LABEL_RE.exec(sectionText || '');
  if (!m) return null;
  let rest = sectionText.slice(m.index + m[0].length);
  const stop = STOP_RE.exec(rest);
  if (stop) rest = rest.slice(0, stop.index);
  let text = rest.replace(/\s+/g, ' ').trim();
  if (text.length < 3) return null;
  let truncated = false;
  if (text.length > MAX_INGREDIENTS) { text = text.slice(0, MAX_INGREDIENTS); truncated = true; }
  return { text, truncated };
}

function safe(name, fn, fallback) {
  try { return fn(); } catch (e) {
    console.debug('[ClaimCheck] source skipped', name);
    return fallback;
  }
}

function firstElement(doc, selectors) {
  for (const s of selectors) {
    const el = doc.querySelector(s);
    if (el) return el;
  }
  return null;
}

function readMeta(doc) {
  const meta = {};
  const rows = [];
  for (const li of doc.querySelectorAll('#detailBullets_feature_div li')) rows.push(textOf(li, 2000));
  if (!rows.length) {
    for (const tr of doc.querySelectorAll('#productDetails_techSpec_section_1 tr, #productDetails_detailBullets_sections1 tr')) {
      const th = tr.querySelector('th'); const td = tr.querySelector('td');
      if (th && td) rows.push(textOf(th, 200) + ' : ' + textOf(td, 2000));
    }
  }
  for (const row of rows) {
    const i = row.indexOf(':');
    if (i < 0) continue;
    const label = row.slice(0, i).replace(/\s+/g, ' ').trim().toLowerCase();
    const value = clip(row.slice(i + 1).replace(/\s+/g, ' ').trim(), 120);
    if (!value) continue;
    if (label === 'manufacturer' && !meta.manufacturer) meta.manufacturer = value;
    else if (label === 'generic name' && !meta.genericName) meta.genericName = value;
    else if (label === 'net quantity' && !meta.netQuantity) meta.netQuantity = value;
  }
  return meta;
}

export function asinFromPath(pathname) {
  const m = /^\/(?:[^/]+\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/.exec(pathname || '');
  return m ? m[1] : null;
}

/** Never throws for missing nodes. Returns PageFacts. */
export function readPage(doc, pathname) {
  const facts = {
    asin: asinFromPath(pathname),
    titleText: '',
    bulletTexts: [],
    ingredients: { text: '', source: null, truncated: false },
    nutritionTexts: [],
    meta: {},
    hasTitle: false
  };
  facts.hasTitle = safe('title', () => {
    const t = doc.querySelector('#productTitle');
    if (t) facts.titleText = clip(textOf(t, 2000), MAX_TITLE);
    return Boolean(t);
  }, false);
  safe('bullets', () => {
    let items = doc.querySelectorAll('#feature-bullets li');
    if (!items.length) items = doc.querySelectorAll('#featurebullets_feature_div li');
    facts.bulletTexts = [...items].slice(0, MAX_BULLETS).map((li) => clip(textOf(li, 3000), MAX_BULLET)).filter(Boolean);
  }, null);
  const sectionTexts = [];
  for (const [name, selectors] of SOURCES) {
    const text = safe(name, () => {
      const el = firstElement(doc, selectors);
      return el ? clip(textOf(el, MAX_SECTION_READ * 2), MAX_SECTION_READ) : '';
    }, '');
    if (text) sectionTexts.push(text);
    if (facts.ingredients.source) continue;
    const found = safe(name, () => extractIngredients(text), null);
    if (found) facts.ingredients = { text: found.text, source: name, truncated: found.truncated };
  }
  facts.nutritionTexts = [...sectionTexts, ...facts.bulletTexts];
  facts.meta = safe('meta', () => readMeta(doc), {});
  return facts;
}
