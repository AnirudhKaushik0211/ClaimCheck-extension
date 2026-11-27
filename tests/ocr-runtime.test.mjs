// Image loader, service-worker relay and offscreen job runner, without a browser (fake fetch and fake chrome).
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadImage } from '../src/ocr-image-loader.mjs';
import { createRelay } from '../src/background.mjs';
import { runJob, makePool } from '../src/offscreen.mjs';
import { startOcr } from '../src/ocr-client.mjs';
import { OCR_CONFIG } from '../src/ocr-config.mjs';
const GOOD = 'https://m.media-amazon.com/images/I/B0SYNTHimg1.jpg';
function withFetch(impl, fn) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (...a) => { calls.push(a); return impl(...a); };
  return Promise.resolve(fn(calls)).finally(() => { globalThis.fetch = real; });
}
const okResponse = (type = 'image/jpeg', size = 10) => ({ ok: true, headers: new Map([['content-type', type], ['content-length', String(size)]]), blob: async () => ({ size }) });
test('loader rejects every URL outside the allowlist without calling fetch', async () => {
  await withFetch(async () => okResponse(), async (calls) => {
    for (const u of ['http://m.media-amazon.com/images/I/a.jpg', 'https://m.media-amazon.com/images/I/a.jpg?x=1', 'https://evil.com/images/I/a.jpg',
      'https://m.media-amazon.com:8443/images/I/a.jpg', 'https://user@m.media-amazon.com/images/I/a.jpg', 'https://m.media-amazon.com/images/G/a.jpg',
      'https://m.media-amazon.com/images/I/a.svg', 'javascript:alert(1)', '', null, 42]) {
      await assert.rejects(loadImage(u), /url-not-allowed/, String(u));
    }
    assert.equal(calls.length, 0);
  });
});
test('loader fetches an allowed URL without credentials or redirects and checks type and size', async () => {
  await withFetch(async () => okResponse(), async (calls) => {
    const blob = await loadImage(GOOD);
    assert.equal(blob.size, 10);
    assert.equal(calls.length, 1);
    assert.equal(calls[0][1].credentials, 'omit');
    assert.equal(calls[0][1].redirect, 'error');
  });
  await withFetch(async () => okResponse('text/html'), () => assert.rejects(loadImage(GOOD), /not-image/));
  await withFetch(async () => okResponse('image/jpeg', OCR_CONFIG.maxImageBytes + 1), () => assert.rejects(loadImage(GOOD), /too-large/));
  await withFetch(async () => ({ ok: false, headers: new Map() }), () => assert.rejects(loadImage(GOOD), /http-error/));
});
function fakePort(name, sender) {
  const listeners = { msg: [], disc: [] };
  const port = {
    name, sender, sent: [], disconnected: false,
    onMessage: { addListener: (f) => listeners.msg.push(f) },
    onDisconnect: { addListener: (f) => listeners.disc.push(f) },
    postMessage(m) { port.sent.push(m); },
    disconnect() { port.disconnected = true; },
    emit(m) { listeners.msg.forEach((f) => f(m)); },
    close() { listeners.disc.forEach((f) => f()); }
  };
  return port;
}
function fakeChrome() {
  const calls = [];
  return {
    calls,
    runtime: { id: 'ext', getURL: (p) => 'chrome-extension://ext/' + p },
    offscreen: { async createDocument(o) { calls.push(['create', o.reasons.join()]); }, async closeDocument() { calls.push(['close']); } }
  };
}
const tab = { id: 1 };
const contentPort = (url = 'https://www.amazon.in/dp/B0SYNTH001') => fakePort('claimcheck-ocr', { id: 'ext', tab, url });
const enginePort = () => fakePort('claimcheck-offscreen', { id: 'ext', url: 'chrome-extension://ext/offscreen.html' });
const tick = () => new Promise((r) => setTimeout(r, 5));
test('relay rejects senders that are not a product page of this extension', () => {
  const relay = createRelay(fakeChrome());
  for (const p of [fakePort('claimcheck-ocr', { id: 'other', tab, url: 'https://www.amazon.in/dp/B0SYNTH001' }), contentPort('https://www.amazon.in/gp/cart/view.html'),
    contentPort('https://evil.com/dp/B0SYNTH001'), fakePort('claimcheck-ocr', { id: 'ext', url: 'https://www.amazon.in/dp/B0SYNTH001' }), fakePort('claimcheck-offscreen', { id: 'ext', url: 'https://evil.com/offscreen.html' }), fakePort('other', {})]) {
    relay.onConnect(p);
    assert.equal(p.disconnected, true);
  }
});
test('relay refuses job URLs outside the allowlist', async () => {
  const relay = createRelay(fakeChrome());
  const p = contentPort(); relay.onConnect(p);
  p.emit({ type: 'start', urls: [GOOD, 'https://evil.com/images/I/x.jpg'] });
  await tick();
  assert.deepEqual(p.sent, [{ type: 'error', error: 'url-not-allowed' }]);
  assert.equal(relay.state().queued + (relay.state().running ? 1 : 0), 0);
});
test('relay serialises jobs, tags them with ids, forwards results, and cancels on disconnect', async () => {
  const api = fakeChrome();
  const relay = createRelay(api, { idleCloseMs: 10 });
  const eng = enginePort(); relay.onConnect(eng);
  const a = contentPort(); const b = contentPort();
  relay.onConnect(a); relay.onConnect(b);
  a.emit({ type: 'start', urls: [GOOD] }); b.emit({ type: 'start', urls: [GOOD] });
  await tick();
  assert.deepEqual(eng.sent.map((m) => m.type), ['start']);
  const first = eng.sent[0];
  eng.emit({ type: 'text', jobId: first.jobId, pass: 1, index: 1, text: 'x' });
  eng.emit({ type: 'text', jobId: 999, text: 'stray' });
  assert.deepEqual(a.sent, [{ type: 'text', pass: 1, index: 1, text: 'x' }]);
  eng.emit({ type: 'done', jobId: first.jobId, found: true });
  await tick();
  assert.deepEqual(eng.sent.map((m) => m.type), ['start', 'start']);
  assert.deepEqual(b.sent, []);
  b.close();
  await tick();
  assert.equal(eng.sent.at(-1).type, 'cancel');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(api.calls.some((c) => c[0] === 'close'), 'offscreen page closes after idle');
});
test('relay creates the offscreen page when no engine is connected, and reports failure', async () => {
  const api = fakeChrome();
  const relay = createRelay(api, { engineWaitMs: 20 });
  const p = contentPort(); relay.onConnect(p);
  p.emit({ type: 'start', urls: [GOOD] });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual(api.calls[0], ['create', 'WORKERS']);
  assert.deepEqual(p.sent, [{ type: 'error', error: 'engine-unavailable' }]);
});
test('content client: messages become handler calls; cancel stops without a handler call', () => {
  const port = fakePort('claimcheck-ocr', {});
  const api = { runtime: { connect: () => port } };
  const got = [];
  const h = { onProgress: (x) => got.push(['p', x.index]), onText: (x) => got.push(['t', x.text, x.confidence]), onFound: (x) => got.push(['f', x.index]), onDone: (x) => got.push(['d', x.found]), onError: (c) => got.push(['e', c]) };
  startOcr([GOOD], h, api);
  assert.deepEqual(port.sent, [{ type: 'start', urls: [GOOD] }]);
  port.emit({ type: 'progress', pass: 1, index: 1, total: 2 });
  port.emit({ type: 'text', pass: 1, index: 1, text: 'hi', confidence: 80 });
  port.emit({ type: 'found', index: 1 });
  port.emit({ type: 'done', found: true });
  port.emit({ type: 'text', text: 'late' });
  assert.deepEqual(got, [['p', 1], ['t', 'hi', 80], ['f', 1], ['d', true]]);
  const port2 = fakePort('claimcheck-ocr', {});
  const got2 = [];
  const job = startOcr([GOOD], { ...h, onError: (c) => got2.push(c) }, { runtime: { connect: () => port2 } });
  job.cancel(); port2.close();
  assert.equal(port2.disconnected, true);
  assert.deepEqual(got2, []);
  const got3 = [];
  startOcr([GOOD], { ...h, onError: (c) => got3.push(c) }, { runtime: { connect: () => { throw new Error('x'); } } });
  return tick().then(() => assert.deepEqual(got3, ['unavailable']));
});
const cfg = { ...OCR_CONFIG, totalMs: 5000, perImageMs: 1000 };
function fakePool(texts) {
  const log = [];
  const engine = { async recognize(blob, pass) { log.push(['rec', blob.n, pass.maxLongSidePx]); return texts[blob.n]; }, async terminate() { log.push(['term']); } };
  return { log, pool: { acquire: async () => engine, release: () => log.push(['release']), discard: async () => log.push(['discard']) } };
}
const urls6 = Array.from({ length: 6 }, (_, i) => `https://m.media-amazon.com/images/I/IMG${i}.jpg`);
test('offscreen job scans gallery order 1,2,3,4,5,0 and stops at the first hit', async () => {
  const hit = { text: 'INGREDIENTS: Oats, Jaggery, Palm Oil, Salt, Cocoa', confidence: 80 };
  const { log, pool } = fakePool({ 1: { text: 'banner', confidence: 90 }, 2: hit });
  const out = [];
  await runJob({ jobId: 7, urls: urls6 }, (m) => out.push(m), new AbortController().signal, pool, { config: cfg, loadImage: async (u) => ({ n: Number(/IMG(\d)/.exec(u)[1]) }) });
  assert.deepEqual(log.filter((l) => l[0] === 'rec').map((l) => l[1]), [1, 2]);
  assert.deepEqual(out.map((m) => m.type), ['progress', 'text', 'progress', 'text', 'found', 'done']);
  assert.equal(out.at(-1).found, true);
  assert.ok(out.every((m) => m.jobId === 7));
});
test('pass 2 runs only when pass-1 confidence is low, on the same image at the larger size', async () => {
  const mk = (confidence) => ({ text: 'Ingredients: Oats, Jaggery, Palm Oil, Salt, Cocoa', confidence });
  for (const [conf, expectPass2] of [[45, true], [85, false]]) {
    const { log, pool } = fakePool({ 1: mk(conf) });
    const out = [];
    await runJob({ jobId: 1, urls: urls6 }, (m) => out.push(m), new AbortController().signal, pool, { config: cfg, loadImage: async (u) => ({ n: Number(/IMG(\d)/.exec(u)[1]) }) });
    const sizes = log.filter((l) => l[0] === 'rec').map((l) => l[2]);
    assert.deepEqual(sizes, expectPass2 ? [1500, 2000] : [1500]);
    assert.equal(out.filter((m) => m.type === 'text' && m.pass === 2).length, expectPass2 ? 1 : 0);
  }
});
test('offscreen job reports not found, ignores disallowed URLs, and honours abort', async () => {
  const { pool } = fakePool({});
  const out = [];
  await runJob({ jobId: 1, urls: ['https://evil.com/a.jpg'] }, (m) => out.push(m), new AbortController().signal, pool, { config: cfg });
  assert.deepEqual(out, [{ type: 'error', jobId: 1, error: 'url-not-allowed' }]);
  const { pool: p2 } = fakePool({ 1: { text: 'nothing', confidence: 50 }, 2: { text: 'nothing', confidence: 50 }, 3: { text: '', confidence: 0 }, 4: { text: '', confidence: 0 }, 5: { text: '', confidence: 0 }, 0: { text: '', confidence: 0 } });
  const out2 = [];
  await runJob({ jobId: 2, urls: urls6 }, (m) => out2.push(m), new AbortController().signal, p2, { config: cfg, loadImage: async (u) => ({ n: Number(/IMG(\d)/.exec(u)[1]) }) });
  assert.deepEqual(out2.at(-1), { type: 'done', jobId: 2, found: false, kinds: [], scanned: 6 });
  const ctl = new AbortController(); ctl.abort();
  const out3 = [];
  await runJob({ jobId: 3, urls: urls6 }, (m) => out3.push(m), ctl.signal, fakePool({}).pool, { config: cfg, loadImage: async () => ({}) });
  assert.deepEqual(out3, []);
});
const TABLE = 'Nutritional Information\nPer 100 g Per serve\nTrans fat 0 g 0\nCholesterol 0 mg 0';
test('one job collects ingredients and nutrition: it keeps scanning until both are found, skips cached images, and says what it found', async () => {
  const { log, pool } = fakePool({ 1: { text: 'Ingredients: Example Oil', confidence: 85 }, 2: { text: 'cached, never read', confidence: 85 }, 3: { text: TABLE, confidence: 85 }, 4: { text: 'never read', confidence: 85 } });
  const out = [];
  // skip holds 1-based gallery indices: index 3 is IMG2
  await runJob({ jobId: 5, urls: urls6, want: { ingredients: true, nutrition: true }, skip: [3] }, (m) => out.push(m), new AbortController().signal, pool, { config: cfg, loadImage: async (u) => ({ n: Number(/IMG(\d)/.exec(u)[1]) }) });
  assert.deepEqual(log.filter((l) => l[0] === 'rec').map((l) => l[1]), [1, 3], 'image 2 is cached; stops after image 3 has the table');
  assert.deepEqual(out.filter((m) => m.type === 'found').map((m) => [m.index, m.kinds]), [[2, ['ingredients']], [4, ['nutrition']]]);
  assert.deepEqual(out.at(-1), { type: 'done', jobId: 5, found: true, kinds: ['ingredients', 'nutrition'], scanned: 2 });
  // the default job (no want) stops at the first ingredients list, as before
  const { log: l2, pool: p2 } = fakePool({ 1: { text: 'Ingredients: Example Oil', confidence: 85 }, 2: { text: TABLE, confidence: 85 } });
  await runJob({ jobId: 6, urls: urls6 }, () => {}, new AbortController().signal, p2, { config: cfg, loadImage: async (u) => ({ n: Number(/IMG(\d)/.exec(u)[1]) }) });
  assert.deepEqual(l2.filter((l) => l[0] === 'rec').map((l) => l[1]), [1]);
});
test('small or unclear text gets one retry on the same image, cropped and enlarged; a clear read gets none', async () => {
  const reads = [];
  const engine = { async recognize(blob, opts) { reads.push(opts); return reads.length === 1 ? { text: 'blurry', confidence: 30, wordHeight: 8, box: { x: 300, y: 300, w: 300, h: 500 } } : { text: 'Ingredients: Cold Pressed Example Oil', confidence: 75 }; }, async terminate() {} };
  const out = [];
  await runJob({ jobId: 8, urls: [urls6[0]] }, (m) => out.push(m), new AbortController().signal, { acquire: async () => engine, release() {}, discard: async () => {} }, { config: cfg, loadImage: async () => ({}) });
  assert.equal(reads.length, 2);
  assert.equal(reads[1].scale, 3);
  assert.deepEqual(reads[1].crop, { x: 288, y: 288, w: 324, h: 524 });
  assert.deepEqual(out.filter((m) => m.type === 'text').map((m) => m.pass), [1, 3]);
  assert.equal(out.at(-1).found, true);
});
test('relay forwards want and skip, cleaned', async () => {
  const relay = createRelay(fakeChrome());
  const eng = enginePort(); relay.onConnect(eng);
  const p = contentPort(); relay.onConnect(p);
  p.emit({ type: 'start', urls: [GOOD], want: { ingredients: true, nutrition: 'yes', disclaimer: true, extra: 1 }, skip: [1, 'x', 99] });
  await tick();
  assert.deepEqual(eng.sent[0].want, { ingredients: true, nutrition: false, disclaimer: true });
  assert.deepEqual(eng.sent[0].skip, [1]);
});
test('worker pool creates once, reuses, and terminates after the idle time', async () => {
  let made = 0; let ended = 0;
  const pool = makePool(async () => { made++; return { async terminate() { ended++; } }; }, 20);
  const e1 = await pool.acquire({}); pool.release();
  const e2 = await pool.acquire({});
  assert.equal(e1, e2); assert.equal(made, 1);
  pool.release();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(ended, 1);
  await pool.acquire({}); assert.equal(made, 2);
  await pool.discard(); assert.equal(ended, 2);
});
