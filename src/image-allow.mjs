// Allowlist for image URLs the extension may download. Used by the page reader, the service worker and the offscreen page.
export const IMAGE_URL_RE = /^https:\/\/m\.media-amazon\.com\/images\/I\/[A-Za-z0-9%._+,\-]+\.(?:jpg|jpeg|png|webp)$/;
export function isAllowedImageUrl(u) {
  return typeof u === 'string' && u.length <= 300 && IMAGE_URL_RE.test(u);
}
