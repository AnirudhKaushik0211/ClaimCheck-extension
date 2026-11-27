(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.2.0","rulesCommit":"ebe7fbafe0fbb04ab7301d08587400a93895c03b","rulesSha256":"2c4057825219c3d623c461e8371b15069eea1b1866471dbc73ae2b61c974a929"});
// ---- ocr-config ----
// Tunable OCR parameters (set from the 0.2.0 benchmark). Every OCR cap, size and model choice lives here; no literals elsewhere.
// Pass 1 scans gallery images with the fast model and stops at the first ingredients list. Pass 2 re-reads that one image
// at a larger size, only when pass 1 was not confident.
const OCR_CONFIG = Object.freeze({
  maxImages: 6,
  scanOrder: Object.freeze([1, 2, 3, 4, 5, 0]),
  totalMs: 20000,
  perImageMs: 10000,
  maxImageBytes: 6000000,
  minListTokens: 5,
  pass1: Object.freeze({ model: 'fast', maxLongSidePx: 1500, upscale: false }),
  pass2: Object.freeze({ model: 'fast', maxLongSidePx: 2000, upscale: true, onlyBelowConfidence: 60 }),
  refine: true,
  idleTerminateMs: 60000,
  idleCloseMs: 65000,
  negativeClaimMinConfidence: 70,
  cacheTtlDays: 30,
  negativeCacheTtlDays: 30
});

// ---- image-allow ----
// Allowlist for image URLs the extension may download. Used by the page reader, the service worker and the offscreen page.
const IMAGE_URL_RE = /^https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9%._+,\-]+\.(?:jpg|jpeg|png|webp)$/;
function isAllowedImageUrl(u) {
  return typeof u === 'string' && u.length <= 300 && IMAGE_URL_RE.test(u);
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
async function prepare(blob, opts) {
  if (!opts || !opts.maxLongSidePx) return blob;
  const bmp = await createImageBitmap(blob);
  try {
    const fit = opts.maxLongSidePx / Math.max(bmp.width, bmp.height);
    const scale = opts.upscale ? fit : Math.min(1, fit);
    if (Math.abs(scale - 1) < 0.02) return blob;
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const canvas = new OffscreenCanvas(w, h);
    canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
    return await canvas.convertToBlob({ type: 'image/png' });
  } finally { bmp.close(); }
}
/** pass = { model, maxLongSidePx, upscale }. Resolves to { recognize(blob, pass) -> {text, confidence}, terminate() }. */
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
      const img = await prepare(blob, opts || pass);
      const res = await worker.recognize(img);
      const data = (res && res.data) || {};
      return { text: String(data.text || ''), confidence: Number.isFinite(data.confidence) ? data.confidence : 0 };
    },
    async terminate() { await worker.terminate(); }
  };
}

// ---- offscreen ----
// Offscreen page: runs the bundled OCR engine on allowlisted product images. Text goes back to the service worker.
const ENGINE_PORT = 'claimcheck-offscreen';
const HEADING_RE = /[il1|]ngred[il1|]en?ts?\s*:/i;
const timeoutAfter = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
/** A hit is an ingredients heading with a colon followed by a comma list of at least minListTokens items. */
function isIngredientsHit(text, minTokens = OCR_CONFIG.minListTokens) {
  const m = HEADING_RE.exec(String(text || ''));
  if (!m) return false;
  const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 900);
  return rest.split(',').filter((t) => t.trim().length > 1).length >= minTokens;
}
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
async function runJob(msg, post, signal, pool, deps = {}) {
  const load = deps.loadImage || loadImage;
  const cfg = deps.config || OCR_CONFIG;
  const jobId = msg.jobId;
  const urls = (Array.isArray(msg.urls) ? msg.urls : []).filter(isAllowedImageUrl).slice(0, cfg.maxImages);
  if (!urls.length) { post({ type: 'error', jobId, error: 'url-not-allowed' }); return; }
  const order = cfg.scanOrder.filter((i) => i < urls.length);
  const started = Date.now();
  const left = () => cfg.totalMs - (Date.now() - started);
  let hit = null;
  try {
    for (const i of order) {
      if (signal.aborted) return;
      if (left() <= 0) break;
      post({ type: 'progress', jobId, pass: 1, index: i + 1, total: urls.length });
      try {
        const blob = await load(urls[i], signal);
        const engine = await pool.acquire(cfg.pass1);
        const r = await Promise.race([engine.recognize(blob, cfg.pass1), timeoutAfter(Math.min(cfg.perImageMs, Math.max(left(), 1)))]);
        if (signal.aborted) return;
        post({ type: 'text', jobId, pass: 1, index: i + 1, text: r.text, confidence: r.confidence });
        if (isIngredientsHit(r.text, cfg.minListTokens)) { hit = { i, blob, confidence: r.confidence }; break; }
      } catch (e) {
        if (signal.aborted) return;
        if (e && e.message === 'timeout') await pool.discard();
      }
    }
    if (!hit) { post({ type: 'done', jobId, found: false }); return; }
    post({ type: 'found', jobId, index: hit.i + 1 });
    if (cfg.refine && hit.confidence < cfg.pass2.onlyBelowConfidence && left() > 0) {
      post({ type: 'progress', jobId, pass: 2, index: hit.i + 1, total: urls.length });
      try {
        const engine = await pool.acquire(cfg.pass2);
        const r = await Promise.race([engine.recognize(hit.blob, cfg.pass2), timeoutAfter(Math.max(left(), cfg.perImageMs))]);
        if (!signal.aborted) post({ type: 'text', jobId, pass: 2, index: hit.i + 1, text: r.text, confidence: r.confidence });
      } catch (e) {
        if (e && e.message === 'timeout') await pool.discard();
      }
    }
    if (!signal.aborted) post({ type: 'done', jobId, found: true });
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
