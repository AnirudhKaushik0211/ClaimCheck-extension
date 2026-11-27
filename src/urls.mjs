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
export const BLOCKED_PREFIXES = [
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
export function asinFromUrl(hostname, pathname, search) {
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
export function isProductPage(hostname, pathname, search) {
  return asinFromUrl(hostname, pathname, search) !== null;
}
