// Copies the card reader for Find a card → Scan (Tesseract.js, its engine and English data) from the
// dev dependencies into public/vendor/ocr, so the binder serves it itself: no CDN, and the photo
// never leaves the phone. `npm start` and `npm run dev` run this first; the Docker build runs it in
// its own stage. If anything is missing it copies nothing and the binder starts without the reader.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** [path under node_modules, path under the output directory] */
const FILES: readonly (readonly [string, string])[] = [
  ['tesseract.js/dist/tesseract.min.js', 'tesseract.min.js'],
  ['tesseract.js/dist/worker.min.js', 'worker.min.js'],
  ['tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract-core-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js'],
  ['tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js'],
  ['@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'lang/eng.traineddata.gz'],
  ['tesseract.js/LICENSE.md', 'licenses/tesseract.js-LICENSE.md'],
  ['tesseract.js-core/LICENSE', 'licenses/tesseract.js-core-LICENSE'],
  ['tesseract.js/dist/tesseract.min.js.LICENSE.txt', 'licenses/tesseract.min.js.LICENSE.txt'],
  ['tesseract.js/dist/worker.min.js.LICENSE.txt', 'licenses/worker.min.js.LICENSE.txt'],
];

export function vendorOcr(root: string, outDir: string): { readonly copied: readonly string[] } | { readonly missing: readonly string[] } {
  const modules = path.join(root, 'node_modules');
  const missing = FILES.map(([from]) => from).filter((from) => !fs.existsSync(path.join(modules, from)));
  if (missing.length > 0) return { missing };
  const copied: string[] = [];
  for (const [from, to] of FILES) {
    const target = path.join(outDir, to);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(modules, from), target);
    copied.push(to);
  }
  return { copied };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const result = vendorOcr(root, path.join(root, 'public', 'vendor', 'ocr'));
  if ('missing' in result) console.log("Scan a card's reader isn't installed (run npm install); the binder starts without it");
}
