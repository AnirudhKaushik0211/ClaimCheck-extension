// Service worker: relays OCR jobs from content scripts to the offscreen page. One job at a time.
// It never reads or downloads anything itself; the offscreen page does, and only for allowlisted image URLs.
import { isAllowedImageUrl } from './image-allow.mjs';
import { isProductPage } from './urls.mjs';
import { OCR_CONFIG } from './ocr-config.mjs';
const CONTENT_PORT = 'claimcheck-ocr';
const ENGINE_PORT = 'claimcheck-offscreen';
const ENGINE_WAIT_MS = 10000;
const MAX_URLS = 20;
function hostOf(url) {
  try { const u = new URL(url); return { hostname: u.hostname, pathname: u.pathname, search: u.search, protocol: u.protocol }; } catch (e) { return null; }
}
/** Pure-ish relay over an injected chrome-like object, so it can be tested without a browser. */
export function createRelay(api, config = {}) {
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
      port.postMessage({ type: 'start', jobId: job.id, urls: job.urls, ...(job.want ? { want: job.want } : {}), ...(job.skip ? { skip: job.skip } : {}) });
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
      const want = msg.want && typeof msg.want === 'object' ? { ingredients: msg.want.ingredients === true, nutrition: msg.want.nutrition === true, disclaimer: msg.want.disclaimer === true } : null;
      const skip = Array.isArray(msg.skip) ? msg.skip.filter((n) => Number.isInteger(n) && n >= 1 && n <= MAX_URLS).slice(0, MAX_URLS) : null;
      job = { id: nextId++, port, urls, ...(want ? { want } : {}), ...(skip ? { skip } : {}) };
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
export function initBackground() {
  const relay = createRelay(chrome);
  chrome.runtime.onConnect.addListener(relay.onConnect);
}
