// Options page logic: list saved feedback, delete, export as JSON. Everything stays in chrome.storage.local.
import { KEY_PREFIX, REASONS, validateRecord } from './feedback-schema.mjs';

const EXPORT_SCHEMA = 'claimcheck-feedback/2';

export function buildExport(records, unreadable, info, now = new Date()) {
  return {
    schema: EXPORT_SCHEMA,
    exportedAt: now.toISOString(),
    extensionVersion: info.version,
    rulesSource: { source: 'off-claims', commit: info.rulesCommit },
    records,
    unreadable
  };
}

export function splitStored(all) {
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

export function initOptions(info) {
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

  // Auto-read defaults on, Auto-compare defaults off. Each box saves only its own key.
  for (const [id, key, dflt] of [['autoRead', 'autoRead', true], ['autoCompare', 'autoCompare', false]]) {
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


