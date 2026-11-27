// Offscreen page: runs the bundled OCR engine on allowlisted product images. Text goes back to the service worker.
import { OCR_CONFIG } from './ocr-config.mjs';
import { isAllowedImageUrl } from './image-allow.mjs';
import { loadImage } from './ocr-image-loader.mjs';
import { createEngine } from './ocr-engine.mjs';
const ENGINE_PORT = 'claimcheck-offscreen';
const HEADING_RE = /[il1|]ngred[il1|]en?ts?\s*:/i;
const timeoutAfter = (ms) => new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms));
/** A hit is an ingredients heading with a colon followed by a comma list of at least minListTokens items. */
export function isIngredientsHit(text, minTokens = OCR_CONFIG.minListTokens) {
  const m = HEADING_RE.exec(String(text || ''));
  if (!m) return false;
  const rest = text.slice(m.index + m[0].length, m.index + m[0].length + 900);
  return rest.split(',').filter((t) => t.trim().length > 1).length >= minTokens;
}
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
export async function runJob(msg, post, signal, pool, deps = {}) {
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
