(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.2.0","rulesCommit":"ebe7fbafe0fbb04ab7301d08587400a93895c03b","rulesSha256":"2c4057825219c3d623c461e8371b15069eea1b1866471dbc73ae2b61c974a929"});
// ---- urls ----
// Amazon.in product URL recognition. One place decides which URLs are product pages and what their ASIN is.
// The manifest match and exclude patterns are kept consistent with this by tests/manifest.test.mjs.
const HOSTS = new Set(['www.amazon.in', 'amazon.in', 'm.amazon.in']);
const ASIN = '([A-Z0-9]{10})';
const PATH_FORMS = [
  new RegExp(`^/(?:[^/]+/)?dp/${ASIN}(?:/|$)`),
  new RegExp(`^/(?:[^/]+/)?product/${ASIN}(?:/|$)`),
  new RegExp(`^/gp/product/${ASIN}(?:/|$)`),
  new RegExp(`^/gp/aw/d/${ASIN}(?:/|$)`),
  new RegExp(`^/gp/aw/dp/${ASIN}(?:/|$)`),
  new RegExp(`^/exec/obidos/ASIN/${ASIN}(?:/|$)`),
  new RegExp(`^/o/${ASIN}(?:/|$)`)
];
const QUERY_PATHS = ['/dp', '/gp/product', '/product', '/gp/aw/d'];
// Leading path prefixes that are never product pages. A prefix matches the whole path or a path below it.
const BLOCKED_PREFIXES = [
  '/gp/cart', '/cart', '/gp/buy', '/checkout', '/ap', '/gp/css', '/gp/your-account', '/your-account',
  '/gp/registry/wishlist', '/hz/wishlist', '/wishlist', '/s', '/gp/goldbox', '/deals', '/gp/bestsellers',
  '/product-reviews', '/gp/aw/c', '/gp/aw/ya', '/gp/aw/o'
];
const underPrefix = (path, prefix) => path === prefix || path.startsWith(prefix + '/');
function blocked(pathname) {
  if (BLOCKED_PREFIXES.some((p) => underPrefix(pathname, p))) return true;
  return /^\/.+\/checkout\//.test(pathname);
}
/** Returns the 10-character ASIN of a product URL, or null when the URL is not a product page. */
function asinFromUrl(hostname, pathname, search) {
  if (!HOSTS.has(hostname) || typeof pathname !== 'string' || !pathname.startsWith('/')) return null;
  if (blocked(pathname)) return null;
  for (const rx of PATH_FORMS) {
    const m = rx.exec(pathname);
    if (m) return m[1];
  }
  if (QUERY_PATHS.some((p) => underPrefix(pathname, p))) {
    const q = new URLSearchParams(search || '');
    for (const [k, v] of q) if (k.toLowerCase() === 'asin' && /^[A-Z0-9]{10}$/.test(v)) return v;
  }
  return null;
}
function isProductPage(hostname, pathname, search) {
  return asinFromUrl(hostname, pathname, search) !== null;
}

// ---- image-allow ----
// Allowlist for image URLs the extension may download. Used by the page reader, the service worker and the offscreen page.
const IMAGE_URL_RE = /^https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9%._+,\-]+\.(?:jpg|jpeg|png|webp)$/;
function isAllowedImageUrl(u) {
  return typeof u === 'string' && u.length <= 300 && IMAGE_URL_RE.test(u);
}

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

// ---- background ----
// Service worker: relays OCR jobs from content scripts to the offscreen page. One job at a time.
// It never reads or downloads anything itself; the offscreen page does, and only for allowlisted image URLs.
const CONTENT_PORT = 'claimcheck-ocr';
const ENGINE_PORT = 'claimcheck-offscreen';
const ENGINE_WAIT_MS = 10000;
const MAX_URLS = 20;
function hostOf(url) {
  try { const u = new URL(url); return { hostname: u.hostname, pathname: u.pathname, search: u.search, protocol: u.protocol }; } catch (e) { return null; }
}
/** Pure-ish relay over an injected chrome-like object, so it can be tested without a browser. */
function createRelay(api, config = {}) {
  const engineWaitMs = config.engineWaitMs || ENGINE_WAIT_MS;
  const idleCloseMs = config.idleCloseMs || OCR_CONFIG.idleCloseMs;
  const queue = [];
  let current = null;
  let engine = null;
  let engineWaiters = [];
  let nextId = 1;
  let docCreating = null;
  let idleTimer = null;
  const senderOk = (port) => {
    const s = port.sender || {};
    if (s.id !== api.runtime.id || !s.tab) return false;
    const u = hostOf(s.url);
    return Boolean(u && u.protocol === 'https:' && isProductPage(u.hostname, u.pathname, u.search));
  };
  const engineSenderOk = (port) => {
    const s = port.sender || {};
    return s.id === api.runtime.id && typeof s.url === 'string' && s.url === api.runtime.getURL('offscreen.html');
  };
  async function ensureEngine() {
    if (engine) return engine;
    if (!docCreating) {
      docCreating = (async () => {
        try {
          await api.offscreen.createDocument({ url: 'offscreen.html', reasons: ['WORKERS'], justification: 'Run bundled OCR on product images' });
        } catch (e) {
          if (!/single offscreen|already/i.test(String(e && e.message))) throw e;
        }
      })();
      docCreating.then(() => { docCreating = null; }, () => { docCreating = null; });
    }
    await docCreating;
    if (engine) return engine;
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => { engineWaiters = engineWaiters.filter((w) => w !== waiter); reject(new Error('engine-timeout')); }, engineWaitMs);
      const waiter = (p) => { clearTimeout(t); resolve(p); };
      engineWaiters.push(waiter);
    });
  }
  // The offscreen page keeps its worker for a while after a job (it ends the worker itself when idle), so the page is closed later.
  function closeEngineIfIdle() {
    clearTimeout(idleTimer);
    if (current || queue.length) return;
    idleTimer = setTimeout(async () => {
      if (current || queue.length) return;
      try { await api.offscreen.closeDocument(); } catch (e) { /* already closed */ }
      engine = null;
    }, idleCloseMs);
  }
  function finish(job) {
    if (current !== job) return;
    current = null;
    pump();
  }
  async function pump() {
    if (current) return;
    const job = queue.shift();
    if (!job) { closeEngineIfIdle(); return; }
    clearTimeout(idleTimer);
    current = job;
    try {
      const port = await ensureEngine();
      if (current !== job) return;
      port.postMessage({ type: 'start', jobId: job.id, urls: job.urls });
    } catch (e) {
      send(job, { type: 'error', error: 'engine-unavailable' });
      finish(job);
    }
  }
  function send(job, msg) { try { job.port.postMessage(msg); } catch (e) { /* port closed */ } }
  function onContentPort(port) {
    if (!senderOk(port)) { port.disconnect(); return; }
    let job = null;
    port.onMessage.addListener((msg) => {
      if (job || !msg || msg.type !== 'start' || !Array.isArray(msg.urls)) return;
      const urls = msg.urls.slice(0, MAX_URLS);
      if (!urls.length || !urls.every(isAllowedImageUrl)) { try { port.postMessage({ type: 'error', error: 'url-not-allowed' }); } catch (e) { /* closed */ } return; }
      job = { id: nextId++, port, urls };
      queue.push(job);
      pump();
    });
    port.onDisconnect.addListener(() => {
      if (!job) return;
      const i = queue.indexOf(job);
      if (i >= 0) queue.splice(i, 1);
      if (current === job) {
        if (engine) { try { engine.postMessage({ type: 'cancel', jobId: job.id }); } catch (e) { /* closed */ } }
        finish(job);
      }
    });
  }
  function onEnginePort(port) {
    if (!engineSenderOk(port)) { port.disconnect(); return; }
    engine = port;
    port.onMessage.addListener((msg) => {
      if (!msg || !current || msg.jobId !== current.id) return;
      const { jobId, ...rest } = msg;
      send(current, rest);
      if (msg.type === 'done' || msg.type === 'error') finish(current);
    });
    port.onDisconnect.addListener(() => {
      if (engine === port) engine = null;
      if (current) { send(current, { type: 'error', error: 'engine-stopped' }); finish(current); }
    });
    const waiters = engineWaiters; engineWaiters = [];
    for (const w of waiters) w(port);
  }
  function onConnect(port) {
    if (port.name === CONTENT_PORT) onContentPort(port);
    else if (port.name === ENGINE_PORT) onEnginePort(port);
    else port.disconnect();
  }
  return { onConnect, state: () => ({ queued: queue.length, running: Boolean(current), engine: Boolean(engine) }) };
}
function initBackground() {
  const relay = createRelay(chrome);
  chrome.runtime.onConnect.addListener(relay.onConnect);
}

initBackground();
})();
