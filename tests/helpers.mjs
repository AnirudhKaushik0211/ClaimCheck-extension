import { JSDOM } from 'jsdom';
import { after } from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const amazonHtml = (asin) => readFileSync(join(ROOT, 'tests/fixtures/amazon', asin + '.html'), 'utf8');
export const syntheticHtml = (name) => readFileSync(join(ROOT, 'tests/fixtures/synthetic', name + '.html'), 'utf8');
export const CONTENT_JS = () => readFileSync(join(ROOT, 'extension/content.js'), 'utf8');
export const OPTIONS_JS = () => readFileSync(join(ROOT, 'extension/options.js'), 'utf8');

// The content script keeps a URL watcher running; windows are closed at the end of each test file so the process can exit.
const opened = [];
after(() => { for (const w of opened) { try { w.close(); } catch { /* already closed */ } } });
export function dom(html, url = 'https://www.amazon.in/dp/B000000000') {
  const d = new JSDOM(html, { url, runScripts: 'outside-only', pretendToBeVisual: true });
  opened.push(d.window);
  return d;
}

/** Adds a feature bullet. Used for "claim injected" test cases. */
export function injectClaim(document, phrase) {
  let ul = document.querySelector('#feature-bullets ul');
  if (!ul) {
    const div = document.createElement('div');
    div.id = 'feature-bullets';
    ul = document.createElement('ul');
    div.appendChild(ul);
    document.body.appendChild(div);
  }
  const li = document.createElement('li');
  li.textContent = phrase;
  ul.appendChild(li);
}

/** Appends plain text to #productDescription (creating it when absent). Used for "nutrition injected" cases. */
export function injectNutrition(document, text) {
  let d = document.querySelector('#productDescription');
  if (!d) { d = document.createElement('div'); d.id = 'productDescription'; document.body.appendChild(d); }
  const p = document.createElement('p');
  p.textContent = text;
  d.appendChild(p);
}

export function makeChrome({ failSet = false } = {}) {
  const store = {};
  return {
    store,
    storage: {
      local: {
        async get(keys) {
          if (keys == null) return JSON.parse(JSON.stringify(store));
          const arr = Array.isArray(keys) ? keys : [keys];
          return Object.fromEntries(arr.filter((k) => k in store).map((k) => [k, store[k]]));
        },
        async set(obj) { if (failSet) throw new Error('boom'); Object.assign(store, JSON.parse(JSON.stringify(obj))); },
        async remove(keys) { for (const k of [].concat(keys)) delete store[k]; }
      }
    },
    runtime: { openOptionsPage() { this.opened = true; } }
  };
}

/** Runs the BUILT content.js inside a jsdom page. Returns { window, document, host, shadow, chrome }. */
export function runContent(html, url, { chrome = makeChrome() } = {}) {
  const d = dom(html, url);
  const w = d.window;
  w.chrome = chrome;
  w.eval(CONTENT_JS());
  const host = w.document.querySelector('[data-claimcheck="host"]');
  return { window: w, document: w.document, host, shadow: host ? host.shadowRoot : null, chrome };
}

export const pageUrl = (asin = 'B0SYNTH001') => `https://www.amazon.in/dp/${asin}`;
