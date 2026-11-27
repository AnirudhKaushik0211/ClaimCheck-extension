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
export function layoutOf(data, prep = { scale: 1, ox: 0, oy: 0 }) {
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
export async function createEngine(pass, api = globalThis) {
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
