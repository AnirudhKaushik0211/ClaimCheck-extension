// Copies the rules module (and the test fixture) from ../off-claims, byte for byte.
// Reads off-claims only. Writes only inside this folder. Never runs git add/commit/checkout.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const allowDirty = args.includes('--allow-dirty');
const si = args.indexOf('--source');
const source = resolve(si >= 0 ? args[si + 1] || '' : join(root, '..', 'off-claims'));

function fail(code, msg) { console.error('sync-rules: ' + msg); process.exit(code); }
const git = (...a) => execFileSync('git', ['-C', source, ...a], { encoding: 'utf8' }).trim();

const rulesPath = join(source, 'src', 'rules.mjs');
const fixPath = join(source, 'tests', 'fixtures', 'known-products.json');
if (!existsSync(source) || !statSync(source).isDirectory() || !existsSync(rulesPath) || !existsSync(fixPath)) {
  fail(2, `source folder or files not found: ${source}`);
}
let repoHead, fileLastCommit, dirtyOut;
try {
  repoHead = git('rev-parse', 'HEAD');
  fileLastCommit = git('log', '-1', '--format=%H', '--', 'src/rules.mjs');
  dirtyOut = git('status', '--porcelain', '--', 'src/rules.mjs', 'tests/fixtures/known-products.json');
} catch (e) { fail(4, 'git command failed: ' + e.message); }
const dirty = dirtyOut.length > 0;
if (dirty && !allowDirty) fail(3, 'source files have uncommitted changes (use --allow-dirty to override)');
if (dirty) console.warn('sync-rules: WARNING source is dirty; recording dirty: true');

const rulesBytes = readFileSync(rulesPath);
const fixBytes = readFileSync(fixPath);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const write = (rel, data) => { const p = join(root, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, data); };
const syncedAt = new Date().toISOString();

write('src/vendor/rules.mjs', rulesBytes);
write('src/vendor/rules.SOURCE.json', JSON.stringify({
  source: 'off-claims', file: 'src/rules.mjs', repoHead, fileLastCommit, sha256: sha(rulesBytes), bytes: rulesBytes.length, syncedAt, dirty
}, null, 2) + '\n');
write('tests/fixtures/off-claims/known-products.json', fixBytes);
write('tests/fixtures/off-claims/SOURCE.json', JSON.stringify({
  source: 'off-claims', file: 'tests/fixtures/known-products.json', repoHead, sha256: sha(fixBytes), bytes: fixBytes.length, syncedAt, dirty,
  note: 'SYNTHETIC records (invented names and barcodes). Tests only; not part of extension/.'
}, null, 2) + '\n');
console.log(`synced rules.mjs (${rulesBytes.length} bytes) from off-claims @ ${repoHead.slice(0, 7)} (file last changed in ${fileLastCommit.slice(0, 7)})`);
