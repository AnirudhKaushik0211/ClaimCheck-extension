// Reads the product sections of an Amazon.in page. Pure function over a Document.
// Text only. Nothing outside the sections listed here is read. Questions, answers and reviews are never read.
import { textOf, clip } from './text.mjs';
import { asinFromUrl } from './urls.mjs';
import { IMAGE_URL_RE, largestImageUrl } from './image-allow.mjs';
import { OCR_CONFIG } from './ocr-config.mjs';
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
const MAX_BRAND = 80;
const MAX_BULLET = 600;
const MAX_BULLETS = 15;
const MAX_DETAIL_ROWS = 60;
const MAX_SCRIPT_READ = 400000;
const CLAIM_LABELS = [[/^specialty$/i, 'Specialty'], [/^special features?$/i, 'Special feature'], [/^diet type$/i, 'Diet type'], [/^allergen information$/i, 'Allergen information']];
const DROP_HEADING_RE = /^(?:ingredients?|directions?(?:\s+for\s+use)?|legal\s+disclaimer|safety\s+information|indications?|nutrition(?:al)?\s+(?:information|facts|value))\s*:?/i;
const ANY_HEADING_RE = /^[A-Z][A-Za-z &/,'-]{2,40}:/;
/** Where the ingredients block sits in a text: { start, end } (end is exclusive), or null. */
export function ingredientsSpan(sectionText) {
  const text = sectionText || '';
  const m = LABEL_RE.exec(text);
  if (!m) return null;
  const from = m.index + m[0].length;
  const stop = STOP_RE.exec(text.slice(from));
  return { start: m.index, labelEnd: from, end: stop ? from + stop.index : text.length };
}
export function extractIngredients(sectionText) {
  const span = ingredientsSpan(sectionText);
  if (!span) return null;
  let text = sectionText.slice(span.labelEnd, span.end).replace(/\s+/g, ' ').trim();
  if (text.length < 3) return null;
  let truncated = false;
  if (text.length > MAX_INGREDIENTS) { text = text.slice(0, MAX_INGREDIENTS); truncated = true; }
  return { text, truncated };
}
/** Removes the ingredients block and the legal disclaimer tail, so that claim words inside them are not read as claims. */
export function stripNonClaimText(text) {
  let t = text || '';
  const span = ingredientsSpan(t);
  if (span) t = t.slice(0, span.start) + '\n' + t.slice(span.end);
  const legal = /\blegal\s+disclaimer\s*:?/i.exec(t);
  if (legal) t = t.slice(0, legal.index);
  return t;
}
/** Keeps the unlabelled lead and unknown headings of #important-information; drops Ingredients, Directions, Legal disclaimer, Safety, Indications, Nutrition. */
export function importantClaimText(text) {
  const keep = [];
  let dropping = false;
  for (const line of (text || '').split('\n')) {
    const t = line.trim();
    if (DROP_HEADING_RE.test(t)) { dropping = true; continue; }
    if (ANY_HEADING_RE.test(t)) dropping = false;
    if (!dropping) keep.push(line);
  }
  return keep.join('\n');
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
const tidy = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s:\-]+|[\s:]+$/g, '').trim();
/** Rows of the product-details areas as [{label, value}]. */
export function readDetailRows(doc) {
  const rows = [];
  const add = (label, value) => {
    const l = tidy(label); const v = tidy(value);
    if (l && v && rows.length < MAX_DETAIL_ROWS) rows.push({ label: l, value: v });
  };
  for (const li of doc.querySelectorAll('#detailBullets_feature_div li, #detailBulletsWrapper_feature_div li, #productFactsDesktopExpander li')) {
    const t = textOf(li, 2000).replace(/\s+/g, ' ');
    const i = t.indexOf(':');
    if (i > 0) add(t.slice(0, i), t.slice(i + 1));
  }
  const tableSelectors = ['#productDetails_techSpec_section_1', '#productDetails_techSpec_section_2', '#productDetails_detailBullets_sections1', '#productDetails_db_sections',
    '#technicalSpecifications_section_1', '#item_details', '#prodDetails', '#productOverview_feature_div', '#productFactsDesktopExpander', '#poExpander'].map((s) => s + ' tr').join(', ') + ', tr[class*="po-"], table.voyager-ns-desktop-table tr, table.prodDetTable tr';
  for (const tr of doc.querySelectorAll(tableSelectors)) {
    const cells = tr.querySelectorAll('th, td');
    if (cells.length >= 2) add(textOf(cells[0], 200), textOf(cells[1], 2000));
  }
  for (const f of doc.querySelectorAll('.product-facts-detail')) {
    const l = f.querySelector('.a-col-left'); const r = f.querySelector('.a-col-right');
    if (l && r) add(textOf(l, 200), textOf(r, 2000));
  }
  const seen = new Set();
  return rows.filter((r) => { const k = r.label.toLowerCase() + '|' + r.value.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
}
// Low-trust A+ content (0.3.5): brand-story modules, carousels and sibling-comparison tables describe the brand or other products, not this one.
const LOW_TRUST_SELECTOR = '#aplusBrandStory_feature_div, [id*="brandStory" i], [class*="brand-story" i], [class*="brandStory" i], [class*="carousel" i], [id*="compar" i], [class*="compar" i]';
const LOW_TRUST_HEADING_RE = /^(?:from the brand|brand story|our story|explore more.*|shop the collection|shop (?:by|other) categor(?:y|ies)|our categories|more from.*|visit the store|compare.*|comparison.*|our (?:range|products|variants|flavou?rs|collection)|other (?:products|variants|flavou?rs))$/i;
const MODULE_SELECTOR = '.aplus-module, [class*="aplus-module"], [class*="apm-"], [data-module-id], section';
const COMPARISON_HEADER_RE = /\bper\b|serving|100|rda|%|nutri|amount|value|daily|\bqty\b/i;
/** A table with 3 or more product columns and no nutrition-style header: a sibling-comparison table. A nutrition table ("Per 100 g", "Per serving", "%RDA") is never one. */
export function isComparisonTable(table) {
  const rows = [...table.querySelectorAll('tr')];
  if (!rows.length) return false;
  const widest = Math.max(...rows.map((r) => r.querySelectorAll('th, td').length));
  const header = [...rows[0].querySelectorAll('th, td')].map((c) => textOf(c, 200));
  return widest - 1 >= 3 && !header.some((h) => COMPARISON_HEADER_RE.test(h));
}
/** Text of an A+ element without brand-story modules, carousels and sibling-comparison tables. */
export function aplusText(el, maxChars = MAX_SECTION_READ * 2) {
  if (!el) return '';
  const root = el.cloneNode(true);
  const drop = (n) => { if (n && n !== root && root.contains(n) && n.parentNode) n.parentNode.removeChild(n); };
  for (const n of root.querySelectorAll(LOW_TRUST_SELECTOR)) drop(n);
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6, .a-text-bold, strong')) {
    if (!root.contains(h)) continue;
    const t = textOf(h, 100).replace(/[:\s]+$/, '');
    if (!t || t.length > 60 || !LOW_TRUST_HEADING_RE.test(t)) continue;
    const mod = h.closest(MODULE_SELECTOR);
    drop(mod && mod !== root && root.contains(mod) ? mod : h.parentNode !== root ? h.parentNode : h);
  }
  for (const tb of root.querySelectorAll('table')) if (root.contains(tb) && isComparisonTable(tb)) drop(tb);
  return textOf(root, maxChars);
}
const NUTRITION_TABLE_SELECTOR = '#aplus table, #aplus_feature_div table, #aplusBatch table, .aplus-v2 table, [data-feature-name="aplus"] table, #productDescription table, #productDescription_feature_div table, table.a-keyvalue';
const NUTRIENT_WORD_RE = /\b(?:protein|energy|calories?|fat|sugars?|sodium|fib(?:re|er)|cholesterol)\b/i;
const MAX_NUTRITION_TABLES = 6;
/** Text of the tables in A+ content, the description and key-value tables that name nutrients, one row per line. Page text only. */
export function readNutritionTables(doc) {
  const out = [];
  for (const table of doc.querySelectorAll(NUTRITION_TABLE_SELECTOR)) {
    if (out.length >= MAX_NUTRITION_TABLES) break;
    if (table.closest(LOW_TRUST_SELECTOR) || isComparisonTable(table)) continue;
    const text = textOf(table, 6000);
    if (NUTRIENT_WORD_RE.test(text)) out.push(clip(text, 4000));
  }
  return out;
}
function metaFromRows(rows) {
  const meta = {};
  for (const { label, value } of rows) {
    const l = label.toLowerCase();
    const v = clip(value, 120);
    if (l === 'manufacturer' && !meta.manufacturer) meta.manufacturer = v;
    else if (l === 'generic name' && !meta.genericName) meta.genericName = v;
    else if (l === 'net quantity' && !meta.netQuantity) meta.netQuantity = v;
  }
  return meta;
}
export function asinFromPath(pathname) {
  return asinFromUrl('www.amazon.in', pathname || '', '');
}
const imageId = (u) => (u.split('/').pop() || '').split('.')[0];
/** Product gallery image URLs on Amazon's image server, main image first. Never evaluates page script. */
export function readImageUrls(doc) {
  const found = [];
  safe('image-main', () => {
    const img = doc.querySelector('#landingImage') || doc.querySelector('#imgTagWrapperId img');
    if (!img) return;
    const raw = img.getAttribute('data-a-dynamic-image');
    if (raw && raw.length < 20000) {
      const best = Object.entries(JSON.parse(raw)).filter(([, d]) => Array.isArray(d)).sort((a, b) => b[1][0] * b[1][1] - a[1][0] * a[1][1])[0];
      if (best) found.push(best[0]);
    }
    const hi = img.getAttribute('data-old-hires');
    if (hi) found.push(hi);
  }, null);
  safe('image-scripts', () => {
    for (const s of doc.querySelectorAll('script:not([src])')) {
      const t = clip(s.textContent || '', MAX_SCRIPT_READ);
      if (!t.includes('colorImages')) continue;
      for (const m of t.matchAll(/"(?:hiRes|large)"\s*:\s*"(https:\/\/m\.media-amazon\.com\/images\/I\/[^"\\]+)"/g)) found.push(m[1]);
    }
  }, null);
  safe('image-thumbs', () => {
    for (const img of doc.querySelectorAll('#altImages img')) {
      const src = img.getAttribute('src');
      if (src) found.push(src);
    }
  }, null);
  const seen = new Set();
  const out = [];
  for (const raw of found) {
    // Every source (dynamic-image, old-hires, hiRes/large, thumbnails) is read at its largest variant.
    const u = largestImageUrl(raw);
    if (!IMAGE_URL_RE.test(u)) continue;
    const id = imageId(u);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(u);
    if (out.length >= OCR_CONFIG.maxImages) break;
  }
  return out;
}
/** The brand name: the "Brand" details row, else the byline ("Visit the X Store", "Brand: X"). Empty when neither is found. */
export function readBrand(doc, rows) {
  const row = (rows || []).find((r) => /^brand(?:\s+name)?$/i.test(r.label));
  const byline = doc.querySelector('#bylineInfo');
  const raw = row ? row.value : byline ? textOf(byline, 300) : '';
  return clip(String(raw || '').replace(/^\s*(?:visit\s+the\s+|brand\s*:\s*)/i, '').replace(/\s+store\s*$/i, '').replace(/\s+/g, ' ').trim(), MAX_BRAND);
}
/** Never throws for missing nodes. Returns PageFacts. */
export function readPage(doc, pathname, search) {
  const facts = {
    asin: asinFromUrl('www.amazon.in', pathname || '', search || ''),
    titleText: '',
    brand: '',
    bulletTexts: [],
    claimSources: [],
    imageUrls: [],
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
    if (!items.length) items = doc.querySelectorAll('[data-feature-name="featurebullets"] li');
    facts.bulletTexts = [...items].slice(0, MAX_BULLETS).map((li) => clip(textOf(li, 3000), MAX_BULLET)).filter(Boolean);
  }, null);
  const sectionTexts = [];
  const sectionByName = {};
  let aplusClaimText = '';
  for (const [name, selectors] of SOURCES) {
    const text = safe(name, () => {
      const el = firstElement(doc, selectors);
      return el ? clip(textOf(el, MAX_SECTION_READ * 2), MAX_SECTION_READ) : '';
    }, '');
    sectionByName[name] = text;
    if (name === 'aplus-text') {
      // ingredients are read from the raw A+ text below; claims and nutrition read only the trusted part
      aplusClaimText = text ? safe('aplus-filter', () => clip(aplusText(firstElement(doc, selectors)), MAX_SECTION_READ), text) : '';
      if (aplusClaimText) sectionTexts.push(aplusClaimText);
    } else if (text) sectionTexts.push(text);
    if (facts.ingredients.source) continue;
    const found = safe(name, () => extractIngredients(text), null);
    if (found) facts.ingredients = { text: found.text, source: name, truncated: found.truncated };
  }
  const rows = safe('details', () => readDetailRows(doc), []);
  if (!facts.ingredients.source) {
    const row = rows.find((r) => /^ingredients?$/i.test(r.label));
    if (row) {
      const text = clip(row.value, MAX_INGREDIENTS);
      if (text.length >= 3) facts.ingredients = { text, source: 'product-details', truncated: row.value.length > MAX_INGREDIENTS };
    }
  }
  facts.nutritionTexts = [...sectionTexts, ...facts.bulletTexts, ...safe('nutrition-tables', () => readNutritionTables(doc), [])];
  facts.meta = metaFromRows(rows);
  facts.brand = safe('brand', () => readBrand(doc, rows), '');
  const cs = facts.claimSources;
  if (facts.titleText) cs.push({ label: 'Title', kind: 'title', text: facts.titleText });
  if (facts.bulletTexts.length) cs.push({ label: 'Bullets', kind: 'bullets', text: facts.bulletTexts.join('\n') });
  for (const r of rows) {
    const hit = CLAIM_LABELS.find(([rx]) => rx.test(r.label));
    if (hit) cs.push({ label: 'Product details: ' + hit[1], kind: 'details', text: r.value });
  }
  const desc = stripNonClaimText(sectionByName['product-description']);
  if (desc.trim()) cs.push({ label: 'Description', kind: 'description', text: desc });
  const aplus = stripNonClaimText(aplusClaimText);
  if (aplus.trim()) cs.push({ label: 'A+ content', kind: 'aplus', text: aplus });
  const imp = importantClaimText(sectionByName['important-information']);
  if (imp.trim()) cs.push({ label: 'Important information', kind: 'important', text: imp });
  facts.imageUrls = safe('images', () => readImageUrls(doc), []);
  return facts;
}
