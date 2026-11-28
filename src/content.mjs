// Entry point of the content script. Runs on Amazon.in product pages and again when the ASIN changes without a reload.
import { readPage, stripNonClaimText } from './parser.mjs';
import { evaluate } from './evaluate.mjs';
import { renderBadge } from './ui.mjs';
import { asinFromUrl } from './urls.mjs';
import { OCR_CONFIG } from './ocr-config.mjs';
import { startOcr } from './ocr-client.mjs';
import { ocrIngredients, cleanOcrText } from './ocr-text.mjs';
import { assessDifference } from './ingredient-diff.mjs';
import { isAllowedImageUrl } from './image-allow.mjs';
import { parsePackNutrition } from './pack-nutrition.mjs';
import { findDisclaimer } from './ocr-hits.mjs';
const RETRY_DELAYS_MS = [1000, 2500, 5000];
const NAV_DEBOUNCE_MS = 400;
const SETTLE_GRACE_MS = 4000;
const NAV_POLL_MS = 1000;
const MAX_CACHE_ENTRIES = 200;
const DAY_MS = 86400000;
const CACHE_PREFIX = 'ocr:';
const IMG_CACHE_PREFIX = 'ocr:img:';
const MAX_CACHED_TEXT = 4000;
const OCR_SOURCE_LABEL = 'Pack image (OCR)';
const PASSES = ['p2', 'p1', 'p3'];
const run = { info: null, asin: null, gen: 0, timers: [], job: null, facts: null, page: null, results: [], pageResults: [], watching: false, navTimer: null, view: null, reads: {}, want: null };
function freshView() { return { job: { phase: 'idle' }, ocr: { phase: 'idle' }, compare: { phase: 'idle' } }; }
const localArea = () => { const c = globalThis.chrome; return c && c.storage && c.storage.local ? c.storage.local : null; };
const currentAsin = () => asinFromUrl(location.hostname, location.pathname, location.search);
const imgId = (u) => (String(u).split('/').pop() || '').split('.')[0];
function later(fn, ms) { run.timers.push(setTimeout(fn, ms)); }
function stopJob() {
  if (run.job) { run.job.cancel(); run.job = null; }
}
function removeHosts() {
  for (const h of document.querySelectorAll('[data-claimcheck="host"]')) h.remove();
}
function draw() {
  if (!run.facts) return;
  try {
    renderBadge(document, run.results, run.facts, { info: run.info, pageUrl: location.href, ocr: run.view.ocr, compare: run.view.compare, job: run.view.job, actions: run.actions });
  } catch (e) {
    console.debug('[ClaimCheck] render failed', e && e.name);
  }
}
async function setting(key, dflt) {
  const a = localArea();
  if (!a) return dflt;
  try { const v = ((await a.get('settings')).settings || {})[key]; return dflt ? v !== false : v === true; } catch (e) { return dflt; }
}
/** Per-image cache: the OCR reads of one gallery image, by image id, for cacheTtlDays. */
async function readImageCache(urls) {
  const a = localArea();
  const reads = {};
  if (!a) return reads;
  try {
    const keys = urls.map((u) => IMG_CACHE_PREFIX + imgId(u));
    const got = await a.get(keys);
    const ttl = OCR_CONFIG.cacheTtlDays * DAY_MS;
    keys.forEach((k, i) => {
      const e = got && got[k];
      if (e && typeof e.ts === 'number' && Date.now() - e.ts <= ttl && e.reads && typeof e.reads === 'object') reads[i + 1] = e.reads;
    });
  } catch (e) { /* no cache */ }
  return reads;
}
async function writeImageCache(url, reads) {
  const a = localArea();
  if (!a || !url) return;
  try {
    await a.set({ [IMG_CACHE_PREFIX + imgId(url)]: { ts: Date.now(), reads } });
    const all = await a.get(null);
    const keys = Object.keys(all || {}).filter((k) => k.startsWith(CACHE_PREFIX)).sort((x, y) => (all[y].ts || 0) - (all[x].ts || 0));
    if (keys.length > MAX_CACHE_ENTRIES) await a.remove(keys.slice(MAX_CACHE_ENTRIES));
  } catch (e) { console.debug('[ClaimCheck] cache not written'); }
}
async function dropImageCache(urls) {
  const a = localArea();
  if (!a) return;
  try { await a.remove(urls.map((u) => IMG_CACHE_PREFIX + imgId(u))); } catch (e) { /* nothing to drop */ }
}
/** What the pack read has found so far, from every read of every image. */
function analyse(reads, total, running) {
  const out = { ing: null, nutrition: null, disclaimer: null, covered: false };
  const indices = Object.keys(reads).map(Number).sort((a, b) => a - b);
  for (const i of indices) {
    const r = reads[i];
    if (!out.ing) {
      for (const p of PASSES) {
        const best = r[p] && ocrIngredients(r[p].text);
        if (!best) continue;
        const refined = p === 'p2' || (!running && r[p].confidence >= OCR_CONFIG.pass2.onlyBelowConfidence);
        out.ing = { index: i, best, raw: r[p].text, refined, confidence: r[p].confidence };
        break;
      }
    }
    for (const p of PASSES) {
      if (!r[p]) continue;
      const t = parsePackNutrition(r[p].lines || r[p].text, { minConf: OCR_CONFIG.nutritionMinConfidence, conf: r[p].lines ? 100 : r[p].confidence });
      if (t && t.rows.length && (!out.nutrition || t.rows.length > out.nutrition.rows.length)) out.nutrition = { imageIndex: i, rows: t.rows, basis: t.basis };
      if (!out.disclaimer && findDisclaimer(r[p].text)) out.disclaimer = { found: true, imageIndex: i };
    }
  }
  out.covered = total > 0 && Array.from({ length: total }, (_, k) => k + 1).every((i) => reads[i]);
  return out;
}
/** Applies the pack reads to the facts, re-runs the rules and redraws in place. */
function present() {
  const f = run.facts;
  const job = run.view.job;
  const running = job.phase === 'running';
  const a = analyse(run.reads, f.imageUrls.length, running);
  const ended = job.phase === 'done' || (job.phase === 'idle' && a.covered);
  f.packNutrition = a.nutrition;
  f.packDisclaimer = a.disclaimer || (a.covered && !running ? { found: false } : null);
  if (!run.page.ingredients.source) {
    f.claimSources = run.page.claimSources.filter((s) => s.kind !== 'ocr');
    if (a.ing) {
      f.ingredients = { text: a.ing.best.text, source: 'ocr', truncated: a.ing.best.truncated, snippet: a.ing.best.snippet };
      f.viaOcr = true;
      f.ocrConfidence = a.ing.confidence;
      const claimText = stripNonClaimText(cleanOcrText(a.ing.raw || ''));
      if (claimText.trim()) f.claimSources = [...f.claimSources, { label: OCR_SOURCE_LABEL, kind: 'ocr', text: claimText }];
      run.view.ocr = { phase: running ? 'running' : 'done', refined: a.ing.refined, imageIndex: a.ing.index, index: job.index, total: job.total };
    } else if (running) run.view.ocr = { phase: 'running', index: job.index, total: job.total };
    else run.view.ocr = { phase: ended ? 'none' : job.phase === 'failed' ? 'failed' : job.phase };
  } else if (a.ing) {
    const diff = assessDifference(f.ingredients.text, a.ing.best.text, { complete: a.ing.best.complete });
    // The alert needs a refined read, or a quick read that was confident enough.
    const reliable = a.ing.refined || a.ing.confidence >= OCR_CONFIG.negativeClaimMinConfidence;
    // A partial read (no list end reached, or little of the page list covered) is never compared; the panel says so.
    run.view.compare = { phase: running ? 'running' : 'done', diff, partial: diff.partial, alert: diff.differs && reliable, match: !diff.differs && !diff.partial && reliable && !running, snippet: a.ing.best.snippet, refined: a.ing.refined, imageIndex: a.ing.index };
  } else if (running) run.view.compare = { phase: 'running' };
  else run.view.compare = { phase: ended ? 'none' : job.phase === 'failed' ? 'failed' : 'idle' };
  run.results = evaluate(f);
  draw();
}
/** What the page itself leaves open, so the pack read should look for it. */
function needs(results, page) {
  return {
    ingredients: !page.ingredients.source,
    nutrition: results.some((r) => r.check === 'nutrition' && r.tier === 'cannot-check' && ['no-nutrition', 'nutrition-basis-unclear', 'needs-declared-value'].includes(r.reason)),
    disclaimer: results.some((r) => r.detail && r.detail.kind === 'disclaimer')
  };
}
function stillWanted(want) {
  const a = analyse(run.reads, run.facts.imageUrls.length, false);
  return { ingredients: want.ingredients && !a.ing, nutrition: want.nutrition && !a.nutrition, disclaimer: want.disclaimer && !a.disclaimer };
}
/** One OCR job for this tab: reads the images not in the cache, for everything still wanted. */
function runOcr(gen, want) {
  stopJob();
  const f = run.facts;
  const left = stillWanted(want);
  const skip = Object.keys(run.reads).map(Number);
  if (!(left.ingredients || left.nutrition || left.disclaimer) || skip.length >= f.imageUrls.length) {
    run.view.job = { phase: 'done' };
    present();
    return;
  }
  run.view.job = { phase: 'running', index: 0, total: f.imageUrls.length, nutrition: left.nutrition };
  present();
  const live = () => gen === run.gen;
  run.job = startOcr(f.imageUrls, {
    onProgress: (p) => {
      if (!live()) return;
      run.view.job = { phase: 'running', pass: p.pass, index: p.index, total: p.total, nutrition: left.nutrition };
      present();
    },
    onText: (t) => {
      if (!live() || !(t.index >= 1 && t.index <= f.imageUrls.length)) return;
      const r = run.reads[t.index] = { ...(run.reads[t.index] || {}) };
      r['p' + t.pass] = { text: t.text.slice(0, MAX_CACHED_TEXT), confidence: t.confidence, ...(t.lines ? { lines: t.lines } : {}) };
      writeImageCache(f.imageUrls[t.index - 1], r);
      present();
    },
    onFound: () => {},
    onDone: () => {
      if (!live()) return;
      run.job = null;
      run.view.job = { phase: 'done' };
      present();
    },
    onError: () => {
      if (!live()) return;
      run.job = null;
      run.view.job = { phase: 'failed' };
      present();
    }
  }, globalThis.chrome, { want: left, skip });
  // Safety net: the job has its own caps; if it is still open shortly after them, settle it so no claim stays on 'Reading...'.
  const mine = run.job;
  later(() => {
    if (!live() || run.job !== mine || run.view.job.phase !== 'running') return;
    stopJob();
    run.view.job = { phase: 'done' };
    present();
  }, OCR_CONFIG.totalMs + SETTLE_GRACE_MS);
}
function wantFor(ingredientsOnly = false) {
  const n = needs(run.pageResults, run.page);
  if (ingredientsOnly) return { ingredients: true, nutrition: false, disclaimer: false };
  return { ingredients: true, nutrition: n.nutrition, disclaimer: n.disclaimer };
}
// A claim exists whenever this runs. Auto-read (default on) reads the pack when the page leaves something open: no ingredients
// text, a nutrient claim it cannot check, or the Reg 6(1)(b) statement. Auto-compare (default on) reads it to compare page and
// pack ingredients. Auto-read governs validation reads (nutrition, ingredients fallback, disclaimer); Auto-compare governs the
// page-vs-pack comparison only, so with Auto-read off the compare job wants ingredients only. One job serves all of these; images already read come from the cache.
async function maybeAutoOcr(gen) {
  const f = run.facts;
  if (!f.imageUrls.length) return;
  const reads = await readImageCache(f.imageUrls);
  const autoRead = await setting('autoRead', true);
  const autoCompare = await setting('autoCompare', true);
  if (gen !== run.gen) return;
  run.reads = reads;
  const n = needs(run.pageResults, run.page);
  const primary = autoRead && (n.ingredients || n.nutrition || n.disclaimer);
  const compareOnly = autoCompare && !n.ingredients;
  if (primary || compareOnly) { runOcr(gen, wantFor(!autoRead)); return; }
  if (Object.keys(reads).length) { run.view.job = { phase: 'idle' }; present(); }
  if (n.ingredients && !autoRead && !(run.facts.ingredients.source === 'ocr')) { run.view.ocr = { phase: 'off' }; draw(); }
}
run.actions = {
  openImage(index) {
    const u = run.facts && run.facts.imageUrls[index - 1];
    if (isAllowedImageUrl(u)) window.open(u, '_blank', 'noopener,noreferrer');
  },
  read() { runOcr(run.gen, wantFor()); },
  async reread() {
    const gen = run.gen;
    stopJob();
    await dropImageCache(run.facts.imageUrls);
    if (gen !== run.gen) return;
    run.reads = {};
    runOcr(gen, wantFor());
  },
  cancel() {
    stopJob();
    run.view.job = { phase: 'cancelled' };
    present();
  },
  compare() { runOcr(run.gen, wantFor()); }
};
function runOnce(gen, attemptNo) {
  if (gen !== run.gen) return;
  let facts;
  let results;
  try {
    facts = readPage(document, location.pathname, location.search);
    results = evaluate(facts);
  } catch (e) {
    console.debug('[ClaimCheck] read failed', e && e.name);
    return;
  }
  if (results.length) {
    run.facts = facts;
    run.page = { ingredients: { ...facts.ingredients }, claimSources: [...facts.claimSources] };
    run.results = results;
    run.pageResults = results;
    run.reads = {};
    run.view = freshView();
    draw();
    maybeAutoOcr(gen);
    return;
  }
  const incomplete = !facts.hasTitle || !facts.ingredients.source;
  if (incomplete && attemptNo < RETRY_DELAYS_MS.length) later(() => runOnce(gen, attemptNo + 1), RETRY_DELAYS_MS[attemptNo]);
}
/** Starts a fresh run for an ASIN (or clears everything when the page is no longer a product page). */
function begin(asin) {
  run.gen += 1;
  for (const t of run.timers) clearTimeout(t);
  run.timers = [];
  stopJob();
  run.asin = asin;
  run.facts = null;
  run.results = [];
  run.reads = {};
  run.view = freshView();
  if (!asin) { removeHosts(); return; }
  const gen = run.gen;
  if (!document.body) { later(() => runOnce(gen, 0), 500); return; }
  runOnce(gen, 0);
}
function onUrlChange() {
  const asin = currentAsin();
  if (asin === run.asin) return;
  removeHosts();
  begin(asin);
}
function watchNavigation() {
  if (run.watching) return;
  run.watching = true;
  const kick = () => { clearTimeout(run.navTimer); run.navTimer = setTimeout(onUrlChange, NAV_DEBOUNCE_MS); };
  window.addEventListener('popstate', kick);
  window.addEventListener('hashchange', kick);
  if (window.navigation && typeof window.navigation.addEventListener === 'function') window.navigation.addEventListener('currententrychange', kick);
  setInterval(() => { if (currentAsin() !== run.asin) kick(); }, NAV_POLL_MS);
}
export function main(info) {
  run.info = info;
  const asin = currentAsin();
  if (!asin) return;
  watchNavigation();
  begin(asin);
}
