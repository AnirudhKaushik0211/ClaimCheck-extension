// Offscreen page: runs the bundled OCR engine on allowlisted product images. Text goes back to the service worker.
import { OCR_CONFIG } from './ocr-config.mjs';
import { isAllowedImageUrl } from './image-allow.mjs';
import { loadImage } from './ocr-image-loader.mjs';
import { createEngine } from './ocr-engine.mjs';
import { isIngredientsHit, isNutritionHit, findDisclaimer } from './ocr-hits.mjs';
const ENGINE_PORT = 'claimcheck-offscreen';
const KINDS = ['ingredients', 'nutrition', 'disclaimer'];
const timeoutAfter = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
/** One shared worker, created on first use and terminated after idleMs without use (or at once on discard). */
export function makePool(make, idleMs) {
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
export function hitsIn(r, cfg = OCR_CONFIG) {
  return {
    ingredients: isIngredientsHit(r.text),
    nutrition: isNutritionHit(r.lines || r.text, cfg.nutritionMinConfidence),
    disclaimer: findDisclaimer(r.text)
  };
}
/** Small or unclear text: worth one more read, cropped to the main text block and enlarged. */
export function needsRetry(r, cfg = OCR_CONFIG) {
  const rc = cfg.retry;
  return Boolean(rc) && ((r.wordHeight > 0 && r.wordHeight < rc.belowWordHeightPx) || r.confidence < rc.belowConfidence);
}
export function retryOptions(r, cfg = OCR_CONFIG) {
  const rc = cfg.retry;
  const scale = Math.min(rc.maxScale, Math.max(rc.minScale, r.wordHeight > 0 ? rc.targetWordHeightPx / r.wordHeight : rc.minScale));
  const b = r.box;
  const crop = b ? { x: b.x - rc.padPx, y: b.y - rc.padPx, w: b.w + 2 * rc.padPx, h: b.h + 2 * rc.padPx } : null;
  return { model: cfg.pass1.model, scale, maxLongSidePx: rc.maxLongSidePx, ...(crop ? { crop } : {}) };
}
const textMsg = (jobId, pass, index, r) => ({ type: 'text', jobId, pass, index, text: r.text, confidence: r.confidence, ...(Array.isArray(r.lines) ? { lines: r.lines } : {}) });
export async function runJob(msg, post, signal, pool, deps = {}) {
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
export function initOffscreen() {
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
