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
      const img = await prepare(blob, opts || pass);
      const res = await worker.recognize(img);
      const data = (res && res.data) || {};
      return { text: String(data.text || ''), confidence: Number.isFinite(data.confidence) ? data.confidence : 0 };
    },
    async terminate() { await worker.terminate(); }
  };
}
