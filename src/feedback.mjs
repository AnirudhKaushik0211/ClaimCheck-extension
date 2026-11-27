// Content-script side of feedback storage. Only chrome.storage.local is used.
import { KEY_PREFIX, MAX_RECORDS } from './feedback-schema.mjs';

function storageArea() {
  const c = globalThis.chrome;
  return c && c.storage && c.storage.local ? c.storage.local : null;
}

/** Resolves to {ok:true} or {ok:false, error}. Never throws. */
export async function saveFeedback(record) {
  const area = storageArea();
  if (!area) return { ok: false, error: 'storage-unavailable' };
  try {
    const all = await area.get(null);
    const count = Object.keys(all || {}).filter((k) => k.startsWith(KEY_PREFIX)).length;
    if (count >= MAX_RECORDS) return { ok: false, error: 'full' };
    await area.set({ [KEY_PREFIX + record.id]: record });
    return { ok: true };
  } catch (e) {
    console.warn('[ClaimCheck] feedback not saved:', e && e.name);
    return { ok: false, error: 'write-failed' };
  }
}
