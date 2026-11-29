(() => {
'use strict';
const BUILD_INFO = Object.freeze({"version":"0.3.4","rulesCommit":"5eadd263ff581034a6392aa655d5a4e1b9baa108","rulesSha256":"c2c05b103f714fbc5087ffb41587c733335f0fb845e43849c9bb71c93cdc5931"});
// ---- text ----
// Text helpers. Pure functions; page text is untrusted and only ever handled as strings.

const BLOCK_TAGS = new Set(['DIV', 'P', 'LI', 'UL', 'OL', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TR', 'TABLE', 'SECTION', 'BR', 'DL', 'DT', 'DD', 'ARTICLE', 'HEADER', 'FOOTER']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SVG']);
const INVISIBLE_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
// eslint-disable-next-line no-control-regex
const CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** Strip bidi marks and control characters, turn no-break spaces into spaces, collapse whitespace. */
function normalizeText(s) {
  if (typeof s !== 'string') return '';
  return s.replace(INVISIBLE_RE, '').replace(CONTROL_RE, '').replace(/\u00A0/g, ' ')
    .replace(/[ \t\r\f\v]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function clip(str, n) {
  const s = typeof str === 'string' ? str : '';
  return s.length > n ? s.slice(0, n) : s;
}

/** Text of an element. Block elements are separated by newlines; script/style/svg subtrees are skipped. */
function textOf(el, maxChars = 40000) {
  if (!el) return '';
  const parts = [];
  let size = 0;
  const walk = (node) => {
    if (size > maxChars) return;
    if (node.nodeType === 3) { parts.push(node.nodeValue); size += node.nodeValue.length; return; }
    if (node.nodeType !== 1) return;
    const tag = String(node.tagName).toUpperCase();
    if (SKIP_TAGS.has(tag)) return;
    const block = BLOCK_TAGS.has(tag);
    const cell = tag === 'TD' || tag === 'TH';
    if (block) parts.push('\n');
    else if (cell) parts.push(' ');
    for (let c = node.firstChild; c; c = c.nextSibling) walk(c);
    if (block) parts.push('\n');
    else if (cell) parts.push(' ');
  };
  walk(el);
  return normalizeText(parts.join(''));
}

// ---- feedback-schema ----
// Feedback record schema. Records are built from in-memory state, never read back from the page DOM.

const KEY_PREFIX = 'fb:';
const MAX_RECORDS = 500;
const REASONS = {
  'ingredient-not-covered': 'The ingredient is not what the claim covers',
  'page-text-wrong': "The page's ingredients text is wrong or incomplete",
  'claim-misread': 'The claim was misread',
  other: 'Other'
};
const KNOWN_CLAIMS = ['no-added-sugar', 'no-preservatives', 'high-protein', 'protein-source', 'no-added-salt',
  'low-energy', 'energy-free', 'low-fat', 'fat-free', 'low-saturated-fat', 'saturated-fat-free', 'trans-fat-free', 'low-sugar', 'sugar-free',
  'low-sodium', 'very-low-sodium', 'sodium-free', 'fibre-source', 'high-fibre',
  'gluten-free', 'lactose-free', 'probiotic', 'low-gi', 'omega-3', 'dha', 'cholesterol',
  'vegan', 'natural', 'pure', 'fresh', 'provenance-words', 'organic'];
const KNOWN_TIERS = ['mismatch', 'note', 'info', 'cannot-check', 'none'];
const NOTE_MAX = 280;
const MAX_SOURCES = 6;

function clean(s, n) {
  // eslint-disable-next-line no-control-regex
  return String(s == null ? '' : s).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
}

function originAndPath(url) {
  try { const u = new URL(url); return u.origin + u.pathname; } catch { return ''; }
}

/** state = { asin, pageUrl, result, facts }, form = { reason, note }, info = { version, rulesCommit } */
function makeRecord(state, form, info) {
  const r = state.result;
  return {
    schema: 2,
    id: globalThis.crypto.randomUUID(),
    ts: new Date().toISOString(),
    asin: clean(state.asin, 10),
    pageUrl: originAndPath(state.pageUrl),
    claim: r.claim,
    claimPhrase: clean(r.claimPhrase, 60),
    claimSources: (r.claimSources || []).slice(0, MAX_SOURCES).map((s) => clean(s, 40)),
    viaOcr: Boolean(r.viaOcr),
    tier: r.tier,
    terms: (r.terms || []).slice(0, 10).map((t) => clean(t.text, 60)),
    reason: form.reason,
    note: clean(form.note, NOTE_MAX),
    ingredientsSource: state.facts.ingredients.source || '',
    ingredientsText: clean(state.facts.ingredients.text, 1500),
    extensionVersion: clean(info.version, 20),
    rulesCommit: clean(info.rulesCommit, 40)
  };
}

/** Returns the record coerced to the schema, or null when it cannot be trusted. */
function validateRecord(obj) {
  if (!obj || typeof obj !== 'object' || (obj.schema !== 1 && obj.schema !== 2)) return null;
  if (typeof obj.id !== 'string' || !obj.id) return null;
  if (typeof obj.ts !== 'string' || Number.isNaN(Date.parse(obj.ts))) return null;
  if (!KNOWN_CLAIMS.includes(obj.claim)) return null;
  if (!Object.prototype.hasOwnProperty.call(REASONS, obj.reason)) return null;
  return {
    schema: 2,
    id: clean(obj.id, 64),
    ts: obj.ts,
    asin: clean(obj.asin, 10),
    pageUrl: clean(obj.pageUrl, 200),
    claim: obj.claim,
    claimPhrase: clean(obj.claimPhrase, 60),
    claimSources: Array.isArray(obj.claimSources) ? obj.claimSources.slice(0, MAX_SOURCES).map((s) => clean(s, 40)) : [],
    viaOcr: obj.viaOcr === true,
    tier: KNOWN_TIERS.includes(obj.tier) ? obj.tier : 'none',
    terms: Array.isArray(obj.terms) ? obj.terms.slice(0, 10).map((t) => clean(t, 60)) : [],
    reason: obj.reason,
    note: clean(obj.note, NOTE_MAX),
    ingredientsSource: clean(obj.ingredientsSource, 40),
    ingredientsText: clean(obj.ingredientsText, 1500),
    extensionVersion: clean(obj.extensionVersion, 20),
    rulesCommit: clean(obj.rulesCommit, 40)
  };
}


// ---- options ----
// Options page logic: list saved feedback, delete, export as JSON. Everything stays in chrome.storage.local.

const EXPORT_SCHEMA = 'claimcheck-feedback/2';

function buildExport(records, unreadable, info, now = new Date()) {
  return {
    schema: EXPORT_SCHEMA,
    exportedAt: now.toISOString(),
    extensionVersion: info.version,
    rulesSource: { source: 'off-claims', commit: info.rulesCommit },
    records,
    unreadable
  };
}

function splitStored(all) {
  const records = [];
  const unreadable = [];
  for (const [key, value] of Object.entries(all || {})) {
    if (!key.startsWith(KEY_PREFIX)) continue;
    const v = validateRecord(value);
    if (v) records.push({ key, value: v }); else unreadable.push({ key, value });
  }
  records.sort((a, b) => (a.value.ts < b.value.ts ? 1 : -1));
  return { records, unreadable };
}

function initOptions(info) {
  const doc = document;
  const $ = (id) => doc.getElementById(id);
  const area = () => (globalThis.chrome && chrome.storage && chrome.storage.local) || null;
  let state = { records: [], unreadable: [] };

  const setMsg = (text) => { $('message').textContent = text || ''; };

  function render() {
    const body = $('rows');
    body.replaceChildren();
    for (const { key, value } of state.records) {
      const tr = doc.createElement('tr');
      const cells = [value.ts.slice(0, 10), value.asin, value.claim, value.tier, REASONS[value.reason], value.note];
      for (const c of cells) { const td = doc.createElement('td'); td.textContent = c; tr.appendChild(td); }
      const td = doc.createElement('td');
      const del = doc.createElement('button');
      del.type = 'button';
      del.textContent = 'Delete';
      del.addEventListener('click', async () => {
        try { await area().remove(key); await load(); } catch (e) { console.warn('[ClaimCheck] delete failed:', e && e.name); setMsg('Could not delete this record.'); }
      });
      td.appendChild(del);
      tr.appendChild(td);
      body.appendChild(tr);
    }
    const n = state.records.length;
    $('empty').hidden = n > 0;
    $('table').hidden = n === 0;
    $('export').disabled = n === 0 && state.unreadable.length === 0;
    $('clear').disabled = n === 0 && state.unreadable.length === 0;
    $('skipped').textContent = state.unreadable.length ? `${state.unreadable.length} unreadable records were skipped (they are included in the export).` : '';
  }

  async function load() {
    $('retry').hidden = true;
    try {
      const a = area();
      if (!a) throw new Error('storage-unavailable');
      state = splitStored(await a.get(null));
      setMsg('');
      render();
    } catch (e) {
      console.warn('[ClaimCheck] read failed:', e && e.name);
      state = { records: [], unreadable: [] };
      render();
      $('export').disabled = true;
      $('clear').disabled = true;
      $('empty').hidden = true;
      setMsg('Could not read stored feedback');
      $('retry').hidden = false;
    }
  }

  function download() {
    const data = buildExport(state.records.map((r) => r.value), state.unreadable.map((u) => u.value), info);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = doc.createElement('a');
    a.href = url;
    a.download = `claimcheck-feedback-${data.exportedAt.slice(0, 10)}.json`;
    doc.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // Auto-read and Auto-compare both default on. Each box saves only its own key.
  for (const [id, key, dflt] of [['autoRead', 'autoRead', true], ['autoCompare', 'autoCompare', true]]) {
    const box = $(id);
    if (!box) continue;
    const a = area();
    const read = async () => { try { return ((await a.get('settings')).settings) || {}; } catch (e) { return {}; } };
    if (a) a.get('settings').then((s) => { const v = ((s && s.settings) || {})[key]; box.checked = dflt ? v !== false : v === true; }, (e) => console.warn('[ClaimCheck] settings not read:', e && e.name));
    box.addEventListener('change', async () => {
      try { await area().set({ settings: { ...(await read()), [key]: box.checked } }); setMsg(''); } catch (e) { setMsg('Could not save the setting.'); }
    });
  }
  $('export').addEventListener('click', download);
  $('retry').addEventListener('click', load);
  $('clear').addEventListener('click', async () => {
    if (!confirm('Delete all saved feedback from this browser?')) return;
    try { await area().remove([...state.records, ...state.unreadable].map((r) => r.key)); await load(); } catch (e) { setMsg('Could not delete.'); }
  });
  return load();
}



initOptions(BUILD_INFO);
})();
