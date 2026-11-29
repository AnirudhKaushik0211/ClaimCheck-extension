// Concatenates src/ modules into classic scripts under extension/ (no bundler).
// Usage: node scripts/build.mjs [--out <dir>]   (default: extension/)
// Fails (exit 1, nothing written) on duplicate top-level names, stray import/export, or banned tokens.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const oi = process.argv.indexOf('--out');
const outDir = oi >= 0 ? resolve(process.argv[oi + 1]) : join(root, 'extension');

export const BUNDLES = {
  'content.js': { modules: ['vendor/rules', 'text', 'urls', 'image-allow', 'ocr-config', 'units', 'claims', 'nutrition', 'parser', 'pack-nutrition', 'ocr-hits', 'ocr-text', 'ingredient-diff', 'evaluate', 'highlight', 'feedback-schema', 'feedback', 'ocr-client', 'ui', 'content'], entry: 'main(BUILD_INFO);' },
  'background.js': { modules: ['urls', 'image-allow', 'ocr-config', 'background'], entry: 'initBackground();' },
  'offscreen.js': { modules: ['ocr-config', 'image-allow', 'ocr-image-loader', 'ocr-engine', 'pack-nutrition', 'ocr-hits', 'offscreen'], entry: 'initOffscreen();' },
  'options.js': { modules: ['text', 'feedback-schema', 'options'], entry: 'initOptions(BUILD_INFO);' },
  'popup.js': { modules: ['popup'], entry: 'initPopup(BUILD_INFO);' }
};
export const BANNED = ['innerHTML', 'outerHTML', 'insertAdjacent', 'document.write', 'eval(', 'new Function', 'fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket', 'importScripts', 'document.cookie', 'localStorage', 'sessionStorage'];

// Tokens allowed in named modules only. Network access exists in exactly one module.
export const BANNED_ALLOWED_IN = { 'fetch(': ['ocr-image-loader'] };
const REL_IMPORT = /^import\s.*from\s+['"]\.\/.*['"];?\s*$/;

function fail(msg) { console.error('build: ' + msg); process.exit(1); }

function prepare(name) {
  const text = readFileSync(join(root, 'src', name + '.mjs'), 'utf8').replace(/^\uFEFF/, '');
  const lines = [];
  for (const line of text.split(/\r?\n/)) {
    if (REL_IMPORT.test(line)) continue;
    if (/^import\b/.test(line)) fail(`${name}: only single-line relative imports are allowed: ${line}`);
    if (/^export\s+(default\b|\{|\*)/.test(line)) fail(`${name}: unsupported export form: ${line}`);
    lines.push(line.replace(/^export\s+(?=(?:async\s+)?(?:const|let|function|class)\b)/, ''));
  }
  return lines.join('\n');
}

export function buildAll() {
  const manifest = JSON.parse(readFileSync(join(root, 'extension', 'manifest.json'), 'utf8'));
  const src = JSON.parse(readFileSync(join(root, 'src', 'vendor', 'rules.SOURCE.json'), 'utf8'));
  const info = { version: manifest.version, rulesCommit: src.fileLastCommit, rulesSha256: src.sha256 };
  const outputs = {};
  for (const [file, { modules, entry }] of Object.entries(BUNDLES)) {
    const seen = new Map();
    const bodies = modules.map((m) => {
      const body = prepare(m);
      for (const tok of BANNED) if (body.includes(tok) && !(BANNED_ALLOWED_IN[tok] || []).includes(m)) fail(`module ${m} contains banned token: ${tok}`);
      for (const match of body.matchAll(/^(?:async\s+)?(?:const|let|function|class)\s+(\w+)/gm)) {
        if (seen.has(match[1])) fail(`duplicate top-level name "${match[1]}" in ${m} and ${seen.get(match[1])} (${file})`);
        seen.set(match[1], m);
      }
      return `// ---- ${m} ----\n${body}`;
    });
    const code = `(() => {\n'use strict';\nconst BUILD_INFO = Object.freeze(${JSON.stringify(info)});\n${bodies.join('\n')}\n${entry}\n})();\n`;
    if (/^(?:import|export)\s/m.test(code)) fail(`${file} still contains an import or export line`);
    outputs[file] = code;
  }
  return outputs;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outputs = buildAll();
  mkdirSync(outDir, { recursive: true });
  for (const [file, code] of Object.entries(outputs)) writeFileSync(join(outDir, file), code);
  console.log('build: wrote ' + Object.keys(outputs).join(', ') + ' to ' + outDir);
}

