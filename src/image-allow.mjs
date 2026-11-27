// Allowlist for image URLs the extension may download. Used by the page reader, the service worker and the offscreen page.
export const IMAGE_URL_RE = /^https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9%._+,\-]+\.(?:jpg|jpeg|png|webp)$/;
export function isAllowedImageUrl(u) {
  return typeof u === 'string' && u.length <= 300 && IMAGE_URL_RE.test(u);
}
const SIZE_TOKEN_RE = /\._([A-Za-z0-9_,]+)_\.(jpg|jpeg|png|webp)$/;
/**
 * The largest useful variant of a gallery image URL: any size token (._SL1000_., ._SX679_., ._AC_SY300_SX300_.) becomes ._SL1500_.
 * An ._SL1500_. or ._AC_SL1500_. token is kept as it is. The server never enlarges past the original, so this is the original
 * size for images up to 1500 px, and the OCR pass works at 1500 px at most anyway. A URL with no size token is left unchanged.
 */
export function largestImageUrl(u) {
  if (typeof u !== 'string') return u;
  const m = SIZE_TOKEN_RE.exec(u);
  if (!m || /^(?:AC_)?SL1500$/.test(m[1])) return u;
  return u.slice(0, m.index) + '._SL1500_.' + m[2];
}
