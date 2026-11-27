// Launches an installed Edge or Chrome with the unpacked extension loaded (no browser download).
// Method (b) first: --enable-unsafe-extension-debugging plus the CDP command Extensions.loadUnpacked.
// Method (a) second: --load-extension (Chrome 137+ branded builds removed it; Edge still accepts it).
import { chromium } from 'playwright-core';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const EXT_PATH = join(root, 'extension');
const tmpBase = join(root, '.tmp');

const PROBE_HTML = '<html><body><span id="productTitle">Probe No Added Sugar</span><div id="feature-bullets"><ul><li>No Added Sugar</li></ul></div><div id="important-information"><h4>Ingredients:</h4><p>Oats, honey.</p><h4>Legal Disclaimer:</h4></div></body></html>';

async function probe(ctx) {
  await ctx.route('https://www.amazon.in/dp/PROBE00000', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: PROBE_HTML }));
  const page = await ctx.newPage();
  try {
    await page.goto('https://www.amazon.in/dp/PROBE00000');
    await page.waitForSelector('[data-claimcheck="host"]', { state: 'attached', timeout: 4000 });
    return true;
  } catch { return false; } finally { await page.close(); await ctx.unroute('https://www.amazon.in/dp/PROBE00000'); }
}

function extensionIdFromPreferences(dir) {
  const p = join(dir, 'Default', 'Preferences');
  if (!existsSync(p)) return null;
  const settings = (JSON.parse(readFileSync(p, 'utf8')).extensions || {}).settings || {};
  for (const [id, v] of Object.entries(settings)) if (v && v.path && resolve(v.path).toLowerCase() === EXT_PATH.toLowerCase()) return id;
  return null;
}

/** Returns { ctx, id, method, channel, version, close } or throws with a short reason. */
/** opts.liveImages: let the image server resolve (only for a manual live smoke test, never in the test suite). */
export async function launchWithExtension(channel, opts = {}) {
  mkdirSync(tmpBase, { recursive: true });
  const reasons = [];
  for (const method of ['cdp-loadUnpacked', 'load-extension-flag']) {
    const dir = mkdtempSync(join(tmpBase, 'profile-'));
    // Safety net: the image server name never resolves, so a request that escapes interception fails instead of reaching Amazon.
    const args = ['--headless=new', ...(opts.liveImages ? [] : ['--host-resolver-rules=MAP m.media-amazon.com ~NOTFOUND'])];
    if (method === 'cdp-loadUnpacked') args.push('--enable-unsafe-extension-debugging');
    else args.push(`--disable-extensions-except=${EXT_PATH}`, `--load-extension=${EXT_PATH}`, '--disable-features=DisableLoadExtensionCommandLineSwitch');
    let ctx;
    try {
      ctx = await chromium.launchPersistentContext(dir, { channel, headless: false, args, ignoreDefaultArgs: ['--disable-extensions'], acceptDownloads: true, timeout: 30000 });
      let id = null;
      if (method === 'cdp-loadUnpacked') {
        const session = await ctx.browser().newBrowserCDPSession();
        id = (await session.send('Extensions.loadUnpacked', { path: EXT_PATH })).id;
      }
      if (!(await probe(ctx))) throw new Error('content script did not appear on the probe page');
      if (!id) { await new Promise((r) => setTimeout(r, 1500)); id = extensionIdFromPreferences(dir); }
      if (!id) throw new Error('could not determine the extension id');
      const version = ctx.browser().version();
      return { ctx, id, method, channel, version, close: async () => { await ctx.close(); rmSync(dir, { recursive: true, force: true }); } };
    } catch (e) {
      reasons.push(`${method}: ${String(e.message).split('\n')[0].slice(0, 160)}`);
      try { await ctx?.close(); } catch { /* ignore */ }
      try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
    }
  }
  throw new Error(`extension could not be loaded in ${channel}: ${reasons.join(' | ')}`);
}
