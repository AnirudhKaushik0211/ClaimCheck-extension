(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.3.4","rulesCommit":"5eadd263ff581034a6392aa655d5a4e1b9baa108","rulesSha256":"c2c05b103f714fbc5087ffb41587c733335f0fb845e43849c9bb71c93cdc5931"});
// ---- ocr-config ----
// Tunable OCR parameters (set from the 0.2.0 benchmark). Every OCR cap, size and model choice lives here; no literals elsewhere.
// Pass 1 scans gallery images with the fast model. One job looks for the ingredients list, the nutrition table and the
// Reg 6(1)(b) statement together, and stops when everything it was asked for is found or the caps are hit.
// Retry (pass 3): when an image still lacks something wanted and its text is small or read with low confidence, it is read once
// more, cropped to Tesseract's largest text block and enlarged. Pass 2 re-reads the ingredients image at a larger size,
// only when pass 1 was not confident.
const OCR_CONFIG = Object.freeze({
  maxImages: 6,
  scanOrder: Object.freeze([1, 2, 3, 4, 5, 0]),
  totalMs: 20000,
  perImageMs: 10000,
  maxImageBytes: 6000000,
  pass1: Object.freeze({ model: 'fast', maxLongSidePx: 1500, upscale: false }),
  pass2: Object.freeze({ model: 'fast', maxLongSidePx: 2000, upscale: true, onlyBelowConfidence: 60 }),
  retry: Object.freeze({ belowWordHeightPx: 14, belowConfidence: 60, targetWordHeightPx: 28, minScale: 2, maxScale: 3, maxLongSidePx: 3000, padPx: 12 }),
  refine: true,
  idleTerminateMs: 60000,
  idleCloseMs: 65000,
  negativeClaimMinConfidence: 70,
  nutritionMinConfidence: 70,
  cacheTtlDays: 30
});

// ---- image-allow ----
// Allowlist for image URLs the extension may download. Used by the page reader, the service worker and the offscreen page.
const IMAGE_URL_RE = /^https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9%._+,\-]+\.(?:jpg|jpeg|png|webp)$/;
function isAllowedImageUrl(u) {
  return typeof u === 'string' && u.length <= 300 && IMAGE_URL_RE.test(u);
}
const SIZE_TOKEN_RE = /\._([A-Za-z0-9_,]+)_\.(jpg|jpeg|png|webp)$/;
/**
 * The largest useful variant of a gallery image URL: any size token (._SL1000_., ._SX679_., ._AC_SY300_SX300_.) becomes ._SL1500_.
 * An ._SL1500_. or ._AC_SL1500_. token is kept as it is. The server never enlarges past the original, so this is the original
 * size for images up to 1500 px, and the OCR pass works at 1500 px at most anyway. A URL with no size token is left unchanged.
 */
function largestImageUrl(u) {
  if (typeof u !== 'string') return u;
  const m = SIZE_TOKEN_RE.exec(u);
  if (!m || /^(?:AC_)?SL1500$/.test(m[1])) return u;
  return u.slice(0, m.index) + '._SL1500_.' + m[2];
}

// ---- ocr-image-loader ----
// Downloads one product image. This is the only module in the extension that may make a network request.
// The URL is checked against the image allowlist here, at run time, before anything is requested.
/** Resolves to a Blob. Rejects with Error('<code>') where code is one of: url-not-allowed, http-error, not-image, too-large. */
async function loadImage(url, signal) {
  if (!isAllowedImageUrl(url)) throw new Error('url-not-allowed');
  const res = await fetch(url, { credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer', signal });
  if (!res.ok) throw new Error('http-error');
  const type = String(res.headers.get('content-type') || '');
  if (!/^image\//i.test(type)) throw new Error('not-image');
  const declared = Number(res.headers.get('content-length'));
  if (declared > OCR_CONFIG.maxImageBytes) throw new Error('too-large');
  const blob = await res.blob();
  if (blob.size > OCR_CONFIG.maxImageBytes) throw new Error('too-large');
  return blob;
}

// ---- ocr-engine ----
// Wraps the bundled Tesseract.js worker (loaded by offscreen.html as a classic script). English, LSTM only, all files local.
// corePath is a folder: Tesseract picks the relaxed-SIMD core when the browser supports it, else the SIMD core. Both are bundled.
const BASE = 'vendor/ocr/';
const LSTM_ONLY = 1;
const MAX_LINES = 300;
const MAX_LINE_CHARS = 200;
/**
 * opts = { maxLongSidePx, upscale, crop: {x, y, w, h} in source pixels, scale }. Returns { img, scale, ox, oy } where scale and the
 * offset map OCR coordinates back to the source image.
 */
async function prepare(blob, opts) {
  if (!opts || (!opts.maxLongSidePx && !opts.crop)) return { img: blob, scale: 1, ox: 0, oy: 0 };
  const bmp = await createImageBitmap(blob);
  try {
    const c = { x: 0, y: 0, w: bmp.width, h: bmp.height };
    if (opts.crop) {
      c.x = Math.max(0, Math.floor(opts.crop.x)); c.y = Math.max(0, Math.floor(opts.crop.y));
      c.w = Math.max(1, Math.min(bmp.width - c.x, Math.ceil(opts.crop.w))); c.h = Math.max(1, Math.min(bmp.height - c.y, Math.ceil(opts.crop.h)));
    }
    const fit = opts.maxLongSidePx ? opts.maxLongSidePx / Math.max(c.w, c.h) : Infinity;
    const scale = opts.scale ? Math.min(opts.scale, fit) : (opts.upscale ? fit : Math.min(1, fit));
    if (!opts.crop && Math.abs(scale - 1) < 0.02) return { img: blob, scale: 1, ox: 0, oy: 0 };
    const w = Math.max(1, Math.round(c.w * scale));
    const h = Math.max(1, Math.round(c.h * scale));
    const canvas = new OffscreenCanvas(w, h);
    const g = canvas.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(bmp, c.x, c.y, c.w, c.h, 0, 0, w, h);
    return { img: await canvas.convertToBlob({ type: 'image/png' }), scale, ox: c.x, oy: c.y };
  } finally { bmp.close(); }
}
/** Lines [{t, c}], the median word height in source pixels, and the largest text block (source pixels) of a Tesseract result. */
function layoutOf(data, prep = { scale: 1, ox: 0, oy: 0 }) {
  const lines = [];
  const heights = [];
  let box = null;
  for (const b of (data && data.blocks) || []) {
    let words = 0;
    for (const p of b.paragraphs || []) {
      for (const l of p.lines || []) {
        if (lines.length < MAX_LINES) lines.push({ t: String(l.text || '').replace(/\s+$/, '').slice(0, MAX_LINE_CHARS), c: Math.round(Number(l.confidence) || 0) });
        for (const w of l.words || []) { words++; if (w.bbox && w.confidence > 30) heights.push((w.bbox.y1 - w.bbox.y0) / prep.scale); }
      }
    }
    const bb = b.bbox;
    if (bb && words >= 3) {
      const area = (bb.x1 - bb.x0) * (bb.y1 - bb.y0);
      if (!box || area > box.area) box = { area, x: bb.x0 / prep.scale + prep.ox, y: bb.y0 / prep.scale + prep.oy, w: (bb.x1 - bb.x0) / prep.scale, h: (bb.y1 - bb.y0) / prep.scale };
    }
  }
  heights.sort((a, b) => a - b);
  return { lines, wordHeight: heights.length ? Math.round(heights[heights.length >> 1]) : 0, box: box ? { x: box.x, y: box.y, w: box.w, h: box.h } : null };
}
/** pass = { model, maxLongSidePx, upscale }. Resolves to { recognize(blob, opts) -> {text, confidence, lines, wordHeight, box}, terminate() }. */
async function createEngine(pass, api = globalThis) {
  const base = api.chrome.runtime.getURL(BASE);
  const worker = await api.Tesseract.createWorker('eng', LSTM_ONLY, {
    workerPath: base + 'worker.min.js',
    corePath: base.replace(/\/$/, ''),
    langPath: base + pass.model,
    workerBlobURL: false,
    gzip: false,
    cacheMethod: 'none',
    logger: () => {}
  });
  return {
    async recognize(blob, opts) {
      const prep = await prepare(blob, opts || pass);
      const res = await worker.recognize(prep.img, {}, { text: true, blocks: true });
      const data = (res && res.data) || {};
      return { text: String(data.text || ''), confidence: Number.isFinite(data.confidence) ? data.confidence : 0, ...layoutOf(data, prep) };
    },
    async terminate() { await worker.terminate(); }
  };
}

// ---- pack-nutrition ----
// Reads a nutrition table from OCR lines of a pack image. Pure functions. Conservative: a row is kept only when its label,
// number and unit are read clearly on a confident line, from the per-100 g / per-100 ml column, and the value is plausible.
const HEADING_RE = /\bnutri\w{0,6}\s*(?:info\w*|facts?|values?|declaration)\b/i;
const PER100_RE = /\bper\s*100\s*(g|gm|gms|ml)\b/i;
const PER_SERVE_RE = /\bper\s*(?:serv\w*|portion)\b|\bserving\b/i;
const NUMBER = String.raw`(nil|\d{1,4}(?:[.,]\d{1,3})?)`;
const UNIT = String.raw`(kcal|kj|mcg|\u00b5g|\u03bcg|ug|mg|gm|g)`;
const VALUE_RE = new RegExp(String.raw`^[\s|:;\-\u2013\u2014\[\]]*${NUMBER}\s*${UNIT}?(?![a-z0-9])`, 'i');
const HINT_RE = new RegExp(String.raw`^\s*\(\s*${UNIT}\s*\)`, 'i');
/** Row keys in the names the shared rules use. Rule units: g, except energy (kcal or kJ) and cholesterol (mg). */
const PACK_ROWS = [
  ['energy-kcal', 'Energy', /\b(?:energy|calories)\b/i],
  ['proteins', 'Protein', /\bproteins?\b/i],
  ['carbohydrates', 'Carbohydrate', /\b(?:total\s+)?carbohydrates?\b/i],
  ['sugars', 'Total sugars', /(?<!added\s)(?<!added\s\s)\b(?:total\s+)?sugars?\b/i],
  ['added-sugars', 'Added sugars', /\badded\s+sugars?\b/i],
  ['fat', 'Total fat', /(?<!trans\s)(?<!trans-)(?<!saturated\s)\b(?:total\s+)?fats?\b/i],
  ['saturated-fat', 'Saturated fat', /(?<![a-z])saturated\s+fat(?:ty\s+acids?|s)?\b/i],
  ['trans-fat', 'Trans fat', /\btrans[\s-]*fat(?:ty\s+acids?|s)?\b/i],
  ['cholesterol', 'Cholesterol', /\bcholesterol\b/i],
  ['sodium', 'Sodium', /\bsodium\b/i],
  ['salt', 'Salt', /\bsalt\b/i],
  ['fiber', 'Dietary fibre', /\b(?:dietary\s+)?fib(?:re|er)\b/i]
];
const PACK_ROW_NAMES = Object.fromEntries(PACK_ROWS.map(([k, n]) => [k, n]));
// Highest plausible value per 100 g or 100 ml, in rule units.
const MAX = { 'energy-kcal': 900, 'energy-kj': 3800, cholesterol: 3000, sodium: 40 };
const PARTS = [['saturated-fat', 'fat'], ['trans-fat', 'fat'], ['sugars', 'carbohydrates'], ['added-sugars', 'sugars']];
const toLines = (input, conf) => (typeof input === 'string' ? input.split(/\r?\n/).map((t) => ({ t, c: conf })) : (Array.isArray(input) ? input : []))
  .filter((l) => l && typeof l.t === 'string').map((l) => ({ t: l.t.normalize('NFKC'), c: Number(l.c) || 0 }));
/** True when the text has a nutrition table heading ('Nutrition(al) Information', 'Nutrition Facts', ...). */
function hasNutritionHeading(text) { return HEADING_RE.test(String(text || '')); }
function labelAt(line) {
  let best = null;
  for (const [key, name, rx] of PACK_ROWS) {
    const m = rx.exec(line);
    if (m && (!best || m.index < best.index || (m.index === best.index && m[0].length > best.len))) best = { key, name, index: m.index, len: m[0].length, end: m.index + m[0].length };
  }
  return best;
}
function readValues(rest) {
  const out = [];
  let hint = null;
  const h = HINT_RE.exec(rest);
  if (h) { hint = h[1].toLowerCase(); rest = rest.slice(h[0].length); }
  for (let i = 0; i < 3; i++) {
    const m = VALUE_RE.exec(rest);
    if (!m) break;
    const nil = /^nil$/i.test(m[1]);
    out.push({ value: nil ? 0 : Number(m[1].replace(',', '.')), unit: m[2] ? m[2].toLowerCase().replace(/^(?:\u00b5g|\u03bcg|ug)$/, 'mcg').replace(/^gm$/, 'g') : null, raw: m[0].trim() });
    rest = rest.slice(m[0].length);
  }
  return { values: out, hint };
}
/** The value in rule units, or null when the unit does not fit the row or is missing for a non-zero value. */
function ruleValue(key, v, hint) {
  const unit = v.unit || hint;
  if (!Number.isFinite(v.value)) return null;
  if (key === 'energy-kcal') {
    if (unit === 'kcal') return { key, value: v.value, unit: 'kcal' };
    if (unit === 'kj') return { key: 'energy-kj', value: v.value, unit: 'kJ' };
    return v.value === 0 ? { key, value: 0, unit: 'kcal' } : null;
  }
  if (unit === 'kcal' || unit === 'kj') return null;
  if (!unit) return v.value === 0 ? { key, value: 0, unit: key === 'cholesterol' ? 'mg' : 'g' } : null;
  const grams = unit === 'g' ? v.value : unit === 'mg' ? v.value / 1000 : v.value / 1e6;
  return key === 'cholesterol' ? { key, value: grams * 1000, unit } : { key, value: grams, unit };
}
/**
 * Parses a nutrition table. lines: [{t: text, c: confidence 0-100}] (Tesseract lines) or a plain string (every line gets `conf`).
 * Returns null when no 'per 100 g/ml' column header is read. Otherwise
 * { heading: bool, basis: 'per 100 g'|'per 100 ml', rows: [{ key, name, per100: {value, unit}, perServe?: {value, unit}, rule: {key, value}, text, conf }] }.
 * Columns: the per-100 column is taken by its position in the header. A per-serve value is kept only when it has a unit;
 * a bare number in that column is a % RDA and is ignored. Lines below `minConf`, implausible values and repeated rows
 * with different values are dropped.
 */
function parsePackNutrition(input, { minConf = 70, conf = 100 } = {}) {
  const lines = toLines(input, conf);
  const heading = lines.some((l) => HEADING_RE.test(l.t));
  const hi = lines.findIndex((l) => PER100_RE.test(l.t));
  if (hi < 0) return null;
  const header = lines[hi].t;
  const p100 = PER100_RE.exec(header);
  const ps = PER_SERVE_RE.exec(header);
  const per100First = !ps || p100.index < ps.index;
  const basis = /ml/i.test(p100[1]) ? 'per 100 ml' : 'per 100 g';
  const found = new Map();
  const conflicted = new Set();
  for (const l of lines.slice(hi + 1, hi + 60)) {
    if (l.c < minConf) continue;
    const lab = labelAt(l.t);
    if (!lab) continue;
    const { values, hint } = readValues(l.t.slice(lab.end));
    if (!values.length) continue;
    const v100 = per100First ? values[0] : values[1];
    const vServe = per100First ? values[1] : values[0];
    if (!v100) continue;
    const rule = ruleValue(lab.key, v100, hint);
    if (!rule || !(rule.value >= 0) || rule.value > (MAX[rule.key] != null ? MAX[rule.key] : 100)) continue;
    const row = { key: rule.key, name: rule.key === 'energy-kj' ? 'Energy' : lab.name, per100: { value: v100.value, unit: rule.unit }, rule: { key: rule.key, value: rule.value }, text: l.t.trim().slice(0, 160), conf: Math.round(l.c) };
    if (vServe && vServe.unit && ps) {
      const s = ruleValue(lab.key, vServe, hint);
      if (s && s.key === rule.key) row.perServe = { value: vServe.value, unit: s.unit };
    }
    const prev = found.get(rule.key);
    if (prev && Math.abs(prev.rule.value - rule.value) > 1e-9) conflicted.add(rule.key);
    else if (!prev) found.set(rule.key, row);
  }
  for (const k of conflicted) found.delete(k);
  for (const [part, whole] of PARTS) {
    const p = found.get(part); const w = found.get(whole);
    if (p && w && p.rule.value > w.rule.value + 1e-9) found.delete(part);
  }
  return { heading, basis, rows: [...found.values()] };
}
/** True when the lines hold a nutrition table with at least one clear row (two rows when no heading was read). */
function isNutritionTable(input, opts) {
  const t = parsePackNutrition(input, opts);
  return Boolean(t && t.rows.length >= (t.heading ? 1 : 2));
}

// ---- ocr-hits ----
// What counts as "found" in OCR text of a pack image: an ingredients list, a nutrition table, the Reg 6(1)(b) statement.
// Pure functions, shared by the offscreen page (to know when to stop scanning) and the content script (to use the text).
/** Levenshtein distance, capped: returns max + 1 as soon as the distance is known to exceed max. */
function editDistance(a, b, max = 3) {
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
function findIngredientsHeading(text) {
  const t = String(text || '');
  HEAD_WORD_RE.lastIndex = 0;
  let m;
  while ((m = HEAD_WORD_RE.exec(t))) {
    if (headingWord(m[2])) return { start: m.index + m[1].length, end: m.index + m[0].length };
  }
  return null;
}
// The ingredients list ends at a sentence end, at a line break (unless the line ends mid-list), or at the next label heading.
const NEXT_HEADING_RE = /\b(?:store|storage|stored|mfd|mkt|manufactured|marketed|net\s*(?:qty|quantity|wt|weight|content)?|nutri\w*|allergen\w*|best\s+before|use\s+by|customer\s+care|consumer\s+care|fssai|lic(?:ence|ense)?\.?\s*no|lic)\b/i;
/** The text of the list after a heading, cut at its end. Returns '' when nothing usable follows. */
const HEADING_START_RE = new RegExp('^' + NEXT_HEADING_RE.source, 'i');
function listAfterHeading(text, end) {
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
function isIngredientsHit(text) {
  const h = findIngredientsHeading(text);
  if (!h) return false;
  const list = listAfterHeading(text, h.end);
  return list.split(/[,;]/).some((tok) => (tok.match(/[A-Za-z]/g) || []).length >= 3);
}
/** A hit is a nutrition table with at least one clearly read per-100 row. lines: Tesseract lines [{t, c}] (or text). */
function isNutritionHit(lines, minConf) {
  return isNutritionTable(lines, minConf == null ? undefined : { minConf });
}
const DISCLAIMER_WORDS = ['naturally', 'occurring', 'sugars'];
/** True when OCR text holds "(contains) naturally occurring sugar(s)", allowing up to 2 OCR errors per word. */
function findDisclaimer(text) {
  const words = String(text || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (let i = 0; i + 2 < words.length; i++) {
    if (DISCLAIMER_WORDS.every((w, k) => editDistance(words[i + k], w, 2) <= 2)) return true;
  }
  return false;
}

// ---- offscreen ----
// Offscreen page: runs the bundled OCR engine on allowlisted product images. Text goes back to the service worker.
const ENGINE_PORT = 'claimcheck-offscreen';
const KINDS = ['ingredients', 'nutrition', 'disclaimer'];
const timeoutAfter = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
/** One shared worker, created on first use and terminated after idleMs without use (or at once on discard). */
function makePool(make, idleMs) {
  let engine = null;
  let timer = null;
  return {
    async acquire(pass) {
      clearTimeout(timer);
      if (!engine) engine = await make(pass);
      return engine;
    },
    release() {
      clearTimeout(timer);
      timer = setTimeout(() => { const e = engine; engine = null; if (e) e.terminate().catch(() => {}); }, idleMs);
    },
    async discard() {
      clearTimeout(timer);
      const e = engine; engine = null;
      if (e) { try { await e.terminate(); } catch (err) { /* already gone */ } }
    }
  };
}
/** Which of the wanted things one read contains. */
function hitsIn(r, cfg = OCR_CONFIG) {
  return {
    ingredients: isIngredientsHit(r.text),
    nutrition: isNutritionHit(r.lines || r.text, cfg.nutritionMinConfidence),
    disclaimer: findDisclaimer(r.text)
  };
}
/** Small or unclear text: worth one more read, cropped to the main text block and enlarged. */
function needsRetry(r, cfg = OCR_CONFIG) {
  const rc = cfg.retry;
  return Boolean(rc) && ((r.wordHeight > 0 && r.wordHeight < rc.belowWordHeightPx) || r.confidence < rc.belowConfidence);
}
function retryOptions(r, cfg = OCR_CONFIG) {
  const rc = cfg.retry;
  const scale = Math.min(rc.maxScale, Math.max(rc.minScale, r.wordHeight > 0 ? rc.targetWordHeightPx / r.wordHeight : rc.minScale));
  const b = r.box;
  const crop = b ? { x: b.x - rc.padPx, y: b.y - rc.padPx, w: b.w + 2 * rc.padPx, h: b.h + 2 * rc.padPx } : null;
  return { model: cfg.pass1.model, scale, maxLongSidePx: rc.maxLongSidePx, ...(crop ? { crop } : {}) };
}
const textMsg = (jobId, pass, index, r) => ({ type: 'text', jobId, pass, index, text: r.text, confidence: r.confidence, ...(Array.isArray(r.lines) ? { lines: r.lines } : {}) });
async function runJob(msg, post, signal, pool, deps = {}) {
  const load = deps.loadImage || loadImage;
  const cfg = deps.config || OCR_CONFIG;
  const jobId = msg.jobId;
  const urls = (Array.isArray(msg.urls) ? msg.urls : []).filter(isAllowedImageUrl).slice(0, cfg.maxImages);
  if (!urls.length) { post({ type: 'error', jobId, error: 'url-not-allowed' }); return; }
  const want = msg.want && typeof msg.want === 'object' ? Object.fromEntries(KINDS.map((k) => [k, msg.want[k] === true])) : { ingredients: true, nutrition: false, disclaimer: false };
  const skip = new Set(Array.isArray(msg.skip) ? msg.skip : []);
  const order = cfg.scanOrder.filter((i) => i < urls.length && !skip.has(i + 1));
  const started = Date.now();
  const left = () => cfg.totalMs - (Date.now() - started);
  const got = {};
  const pending = () => KINDS.some((k) => want[k] && !got[k]);
  let hit = null;
  let scanned = 0;
  const note = (r, i, pass, blob) => {
    const h = hitsIn(r, cfg);
    const kinds = KINDS.filter((k) => h[k] && !got[k]);
    for (const k of kinds) got[k] = { index: i + 1, pass };
    if (h.ingredients && !hit) hit = { i, blob, confidence: r.confidence, pass };
    return kinds;
  };
  try {
    for (const i of order) {
      if (signal.aborted) return;
      if (!pending() || left() <= 0) break;
      post({ type: 'progress', jobId, pass: 1, index: i + 1, total: urls.length });
      try {
        const blob = await load(urls[i], signal);
        const engine = await pool.acquire(cfg.pass1);
        const r = await Promise.race([engine.recognize(blob, cfg.pass1), timeoutAfter(Math.min(cfg.perImageMs, Math.max(left(), 1)))]);
        if (signal.aborted) return;
        post(textMsg(jobId, 1, i + 1, r));
        scanned++;
        const kinds = note(r, i, 1, blob);
        if (pending() && needsRetry(r, cfg) && left() > 0) {
          post({ type: 'progress', jobId, pass: 3, index: i + 1, total: urls.length });
          const r3 = await Promise.race([engine.recognize(blob, retryOptions(r, cfg)), timeoutAfter(Math.min(cfg.perImageMs, Math.max(left(), 1)))]);
          if (signal.aborted) return;
          post(textMsg(jobId, 3, i + 1, r3));
          kinds.push(...note(r3, i, 3, blob));
        }
        if (kinds.length) post({ type: 'found', jobId, index: i + 1, kinds });
      } catch (e) {
        if (signal.aborted) return;
        if (e && e.message === 'timeout') await pool.discard();
      }
    }
    if (hit && hit.pass === 1 && cfg.refine && hit.confidence < cfg.pass2.onlyBelowConfidence && left() > 0) {
      post({ type: 'progress', jobId, pass: 2, index: hit.i + 1, total: urls.length });
      try {
        const engine = await pool.acquire(cfg.pass2);
        const r = await Promise.race([engine.recognize(hit.blob, cfg.pass2), timeoutAfter(Math.max(left(), cfg.perImageMs))]);
        if (!signal.aborted) post(textMsg(jobId, 2, hit.i + 1, r));
      } catch (e) {
        if (e && e.message === 'timeout') await pool.discard();
      }
    }
    if (!signal.aborted) post({ type: 'done', jobId, found: Boolean(hit), kinds: KINDS.filter((k) => got[k]), scanned });
  } catch (e) {
    if (!signal.aborted) post({ type: 'error', jobId, error: 'read-failed' });
  } finally {
    if (signal.aborted) await pool.discard(); else pool.release();
  }
}
function initOffscreen() {
  const port = chrome.runtime.connect({ name: ENGINE_PORT });
  const pool = makePool(createEngine, OCR_CONFIG.idleTerminateMs);
  let ctl = null;
  port.onMessage.addListener((msg) => {
    if (!msg) return;
    if (msg.type === 'cancel') { if (ctl) ctl.abort(); return; }
    if (msg.type !== 'start') return;
    if (ctl) ctl.abort();
    ctl = new AbortController();
    runJob(msg, (m) => { try { port.postMessage(m); } catch (e) { /* closed */ } }, ctl.signal, pool);
  });
}

initOffscreen();
})();
