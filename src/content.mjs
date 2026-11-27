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
const RETRY_DELAYS_MS = [1000, 2500, 5000];
const NAV_DEBOUNCE_MS = 400;
const NAV_POLL_MS = 1000;
const MAX_CACHE_ENTRIES = 200;
const DAY_MS = 86400000;
const CACHE_PREFIX = 'ocr:';
const OCR_SOURCE_LABEL = 'Pack image (OCR)';
const run = { info: null, asin: null, gen: 0, timers: [], job: null, facts: null, results: [], watching: false, navTimer: null, view: null };
function freshView() { return { ocr: { phase: 'idle' }, compare: { phase: 'idle' } }; }
const localArea = () => { const c = globalThis.chrome; return c && c.storage && c.storage.local ? c.storage.local : null; };
const currentAsin = () => asinFromUrl(location.hostname, location.pathname, location.search);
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
    renderBadge(document, run.results, run.facts, { info: run.info, pageUrl: location.href, ocr: run.view.ocr, compare: run.view.compare, actions: run.actions });
  } catch (e) {
    console.debug('[ClaimCheck] render failed', e && e.name);
  }
}
async function autoReadOn() {
  const a = localArea();
  if (!a) return true;
  try { return ((await a.get('settings')).settings || {}).autoRead !== false; } catch (e) { return true; }
}
async function autoCompareOn() {
  const a = localArea();
  if (!a) return false;
  try { return ((await a.get('settings')).settings || {}).autoCompare === true; } catch (e) { return false; }
}
async function readCache(asin) {
  const a = localArea();
  if (!a || !asin) return null;
  try {
    const entry = (await a.get(CACHE_PREFIX + asin))[CACHE_PREFIX + asin];
    if (!entry || typeof entry.ts !== 'number') return null;
    const ttl = (entry.found ? OCR_CONFIG.cacheTtlDays : OCR_CONFIG.negativeCacheTtlDays) * DAY_MS;
    return Date.now() - entry.ts <= ttl ? entry : null;
  } catch (e) { return null; }
}
async function writeCache(asin, entry) {
  const a = localArea();
  if (!a || !asin) return;
  try {
    await a.set({ [CACHE_PREFIX + asin]: { ts: Date.now(), ...entry } });
    const all = await a.get(null);
    const keys = Object.keys(all || {}).filter((k) => k.startsWith(CACHE_PREFIX)).sort((x, y) => all[y].ts - all[x].ts);
    if (keys.length > MAX_CACHE_ENTRIES) await a.remove(keys.slice(MAX_CACHE_ENTRIES));
  } catch (e) { console.debug('[ClaimCheck] cache not written'); }
}
async function dropCache(asin) {
  const a = localArea();
  if (!a || !asin) return;
  try { await a.remove(CACHE_PREFIX + asin); } catch (e) { /* nothing to drop */ }
}
/** Shows ingredients read from the image: updates facts, re-runs the rules and redraws in place. */
function presentIngredients(best, rawText, refined, running, imageIndex, confidence) {
  const f = run.facts;
  f.ingredients = { text: best.text, source: 'ocr', truncated: best.truncated, snippet: best.snippet };
  f.viaOcr = true;
  f.ocrConfidence = confidence;
  f.claimSources = f.claimSources.filter((s) => s.kind !== 'ocr');
  const claimText = stripNonClaimText(cleanOcrText(rawText || ''));
  if (claimText.trim()) f.claimSources.push({ label: OCR_SOURCE_LABEL, kind: 'ocr', text: claimText });
  run.results = evaluate(f);
  run.view.ocr = { ...run.view.ocr, phase: running ? 'running' : 'done', refined, imageIndex };
  draw();
}
function presentCompare(best, refined, running, imageIndex, confidence) {
  const diff = assessDifference(run.facts.ingredients.text, best.text);
  // The alert needs a refined read, or a quick read that was confident enough.
  const reliable = refined || confidence >= OCR_CONFIG.negativeClaimMinConfidence;
  run.view.compare = { phase: running ? 'running' : 'done', diff, alert: diff.differs && reliable, snippet: best.snippet, refined, imageIndex };
  draw();
}
/** mode: 'ingredients' (fill in missing page text) or 'compare' (leave rule results on the page text). */
function runOcr(gen, mode) {
  stopJob();
  const f = run.facts;
  const key = mode === 'compare' ? 'compare' : 'ocr';
  run.view[key] = { phase: 'running', index: 0, total: f.imageUrls.length };
  draw();
  const texts = {};
  let foundIndex = 0;
  let quick = null;
  const live = () => gen === run.gen;
  const show = (best, raw, refined, running, conf) => (mode === 'compare' ? presentCompare(best, refined, running, foundIndex, conf) : presentIngredients(best, raw, refined, running, foundIndex, conf));
  run.job = startOcr(f.imageUrls, {
    onProgress: (p) => {
      if (!live()) return;
      run.view[key] = { ...run.view[key], phase: 'running', pass: p.pass, index: p.index, total: p.total };
      draw();
    },
    onText: (t) => {
      if (!live()) return;
      texts[t.index] = texts[t.index] || {};
      texts[t.index]['p' + t.pass] = t.text;
      texts[t.index]['c' + t.pass] = t.confidence;
    },
    onFound: (m) => {
      if (!live()) return;
      foundIndex = m.index;
      quick = ocrIngredients((texts[m.index] || {}).p1 || '');
      if (quick) show(quick, texts[m.index].p1, false, true, texts[m.index].c1);
    },
    onDone: async (d) => {
      if (!live()) return;
      run.job = null;
      const t = texts[foundIndex] || {};
      const refined = d.found && t.p2 ? ocrIngredients(t.p2) : null;
      const best = refined || quick;
      if (!d.found || !best) {
        run.view[key] = { phase: 'none' };
        draw();
        await writeCache(f.asin, { found: false });
        return;
      }
      // A confident pass-1 read needs no second pass, so it counts as the settled read.
      const settled = Boolean(refined) || t.c1 >= OCR_CONFIG.pass2.onlyBelowConfidence;
      show(best, refined ? t.p2 : t.p1, settled, false, refined ? t.c2 : t.c1);
      await writeCache(f.asin, { found: true, text: best.text, snippet: best.snippet, truncated: best.truncated, imageIndex: foundIndex, refined: settled, raw: (refined ? t.p2 : t.p1).slice(0, 4000), confidence: refined ? t.c2 : t.c1 });
    },
    onError: () => {
      if (!live()) return;
      run.job = null;
      const had = run.view[key] && (run.facts.ingredients.source === 'ocr' || key === 'compare' && run.view.compare.diff);
      run.view[key] = had ? { ...run.view[key], phase: 'done' } : { phase: 'failed' };
      draw();
    }
  });
}
function applyCache(entry, mode) {
  const key = mode === 'compare' ? 'compare' : 'ocr';
  if (!entry.found) { run.view[key] = { phase: 'none' }; draw(); return; }
  const best = { text: entry.text, snippet: entry.snippet, truncated: Boolean(entry.truncated) };
  if (mode === 'compare') presentCompare(best, Boolean(entry.refined), false, entry.imageIndex, entry.confidence);
  else presentIngredients(best, entry.raw, Boolean(entry.refined), false, entry.imageIndex, entry.confidence);
}
// A claim exists whenever this runs. Without page ingredients the pack read fills them in. With them, the compare runs only by click, or by itself when Auto-compare is on (off by default).
async function maybeAutoOcr(gen) {
  const f = run.facts;
  if (!f.imageUrls.length) return;
  const mode = f.ingredients.source ? 'compare' : 'ingredients';
  const cached = await readCache(f.asin);
  if (gen !== run.gen) return;
  if (cached) { applyCache(cached, mode); return; }
  const auto = await autoReadOn();
  if (gen !== run.gen) return;
  if (mode === 'compare' && !(await autoCompareOn())) return;
  if (gen !== run.gen) return;
  if (!auto) { if (mode === 'ingredients') { run.view.ocr = { phase: 'off' }; draw(); } return; }
  runOcr(gen, mode);
}
run.actions = {
  openImage(index) {
    const u = run.facts && run.facts.imageUrls[index - 1];
    if (isAllowedImageUrl(u)) window.open(u, '_blank', 'noopener,noreferrer');
  },
  read() { runOcr(run.gen, 'ingredients'); },
  async reread() {
    const gen = run.gen;
    await dropCache(run.facts.asin);
    if (gen === run.gen) runOcr(gen, run.view.compare.phase === 'idle' || !run.view.compare.diff ? 'ingredients' : 'compare');
  },
  cancel() {
    stopJob();
    const had = run.facts && run.facts.ingredients.source === 'ocr';
    run.view.ocr = had ? { ...run.view.ocr, phase: 'done' } : { phase: 'cancelled' };
    run.view.compare = run.view.compare.diff ? { ...run.view.compare, phase: 'done' } : { phase: 'idle' };
    draw();
  },
  async compare() {
    const gen = run.gen;
    const cached = await readCache(run.facts.asin);
    if (gen !== run.gen) return;
    if (cached) applyCache(cached, 'compare'); else runOcr(gen, 'compare');
  }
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
    run.results = results;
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
