// Tunable OCR parameters (set from the 0.2.0 benchmark). Every OCR cap, size and model choice lives here; no literals elsewhere.
// Pass 1 scans gallery images with the fast model. One job looks for the ingredients list, the nutrition table and the
// Reg 6(1)(b) statement together, and stops when everything it was asked for is found or the caps are hit.
// Retry (pass 3): when an image still lacks something wanted and its text is small or read with low confidence, it is read once
// more, cropped to Tesseract's largest text block and enlarged. Pass 2 re-reads the ingredients image at a larger size,
// only when pass 1 was not confident.
export const OCR_CONFIG = Object.freeze({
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
