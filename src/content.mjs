// Entry point of the content script. Runs once per page load on Amazon.in product pages.
import { readPage } from './parser.mjs';
import { evaluate } from './evaluate.mjs';
import { renderBadge } from './ui.mjs';

const PRODUCT_PATH_RE = /^\/(?:[^/]+\/)?(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?]|$)/;
const BLOCKED_SEGMENTS = new Set(['cart', 'checkout', 'buy', 'signin', 'your-account', 'css', 'ap']);
const RETRY_DELAYS_MS = [1000, 2500, 5000];

let started = false;

/** Second check after the manifest match patterns: product pages only. */
export function isProductPage(hostname, pathname) {
  if (hostname !== 'www.amazon.in') return false;
  if (!PRODUCT_PATH_RE.test(pathname)) return false;
  return !pathname.split('/').some((seg) => BLOCKED_SEGMENTS.has(seg));
}

function runOnce(info, attemptNo) {
  let facts;
  let results;
  try {
    facts = readPage(document, location.pathname);
    results = evaluate(facts);
  } catch (e) {
    console.debug('[ClaimCheck] read failed', e && e.name);
    return;
  }
  if (results.length) {
    try {
      renderBadge(document, results, facts, { info, pageUrl: location.href });
    } catch (e) {
      console.debug('[ClaimCheck] render failed', e && e.name);
    }
    return;
  }
  const incomplete = !facts.hasTitle || !facts.ingredients.source;
  if (incomplete && attemptNo < RETRY_DELAYS_MS.length) {
    setTimeout(() => runOnce(info, attemptNo + 1), RETRY_DELAYS_MS[attemptNo]);
  }
}

export function main(info) {
  if (started) return;
  if (!isProductPage(location.hostname, location.pathname)) return;
  started = true;
  if (!document.body) {
    setTimeout(() => runOnce(info, 0), 500);
    return;
  }
  runOnce(info, 0);
}
