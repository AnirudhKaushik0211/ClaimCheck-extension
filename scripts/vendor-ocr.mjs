// Copies the OCR engine files into extension/vendor/ocr/. Run with: npm run vendor-ocr
// Sources: the pinned npm devDependencies tesseract.js and tesseract.js-core, plus the tessdata_fast English model
// from GitHub (not on npm), pinned by sha256. The 'best' model is not bundled: it was not more accurate and was slower. Nothing is edited; files are copied verbatim.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const nm = (...p) => join(root, 'node_modules', ...p);
const out = join(root, 'extension', 'vendor', 'ocr');
const FAST_URL = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata';
const FAST_SHA256 = '7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2';
const TESSDATA_LICENCE_URL = 'https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/LICENSE';
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const pkg = (name) => JSON.parse(readFileSync(nm(name, 'package.json'), 'utf8')).version;
async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed (${res.status}): ${url}`);
  return Buffer.from(await res.arrayBuffer());
}
async function cached(name, url, expectSha) {
  const dir = join(root, '.tmp', 'dl');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  if (existsSync(file) && (!expectSha || sha(readFileSync(file)) === expectSha)) return readFileSync(file);
  const buf = await download(url);
  if (expectSha && sha(buf) !== expectSha) throw new Error(`sha256 mismatch for ${url}`);
  writeFileSync(file, buf);
  return buf;
}
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'fast'), { recursive: true });
const files = [];
const put = (rel, buf, upstream) => {
  writeFileSync(join(out, rel), buf);
  files.push({ file: rel, sha256: sha(buf), bytes: buf.length, upstream });
};
const copy = (rel, from, upstream) => put(rel, readFileSync(from), upstream);
const tjs = pkg('tesseract.js');
const core = pkg('tesseract.js-core');
copy('tesseract.min.js', nm('tesseract.js', 'dist', 'tesseract.min.js'), `npm tesseract.js@${tjs} dist/tesseract.min.js`);
copy('worker.min.js', nm('tesseract.js', 'dist', 'worker.min.js'), `npm tesseract.js@${tjs} dist/worker.min.js`);
for (const f of ['tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js']) copy(f, nm('tesseract.js-core', f), `npm tesseract.js-core@${core}`);
put('fast/eng.traineddata', await cached('eng.fast.traineddata', FAST_URL, FAST_SHA256), 'tessdata_fast eng.traineddata (' + FAST_URL + ')');
copy('LICENSE.tesseract.js.txt', nm('tesseract.js', 'LICENSE.md'), `npm tesseract.js@${tjs} LICENSE.md (Apache-2.0)`);
copy('LICENSE.tesseract.js-core.txt', nm('tesseract.js-core', 'LICENSE'), `npm tesseract.js-core@${core} LICENSE (Apache-2.0)`);
put('LICENSE.tessdata.txt', await cached('LICENSE.tessdata.txt', TESSDATA_LICENCE_URL, null), 'tessdata LICENSE (Apache-2.0) ' + TESSDATA_LICENCE_URL);
const total = files.reduce((n, f) => n + f.bytes, 0);
writeFileSync(join(out, 'SOURCE.json'), JSON.stringify({
  retrieved: new Date().toISOString().slice(0, 10),
  packages: { 'tesseract.js': tjs, 'tesseract.js-core': core },
  totalBytes: total,
  files
}, null, 2) + '\n');
console.log(`vendor-ocr: wrote ${files.length} files, ${total} bytes to ${out}`);
