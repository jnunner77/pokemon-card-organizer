import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { expect } from './support/expect.ts';
import { vendorOcr } from '../../scripts/vendor-ocr.ts';

const repoRoot = path.join(import.meta.dirname, '../..');

describe('vendoring the card reader', () => {
  it('copies the reader, its engines and the English data, with their licences', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-'));
    const r = vendorOcr(repoRoot, out);
    expect('copied' in r).toBe(true);
    const names = 'copied' in r ? r.copied : [];
    for (const f of ['tesseract.min.js', 'worker.min.js', 'tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'tesseract-core-relaxedsimd-lstm.wasm.js', 'lang/eng.traineddata.gz']) expect(names).toContain(f);
    expect(names.some((n) => n.startsWith('licenses/'))).toBe(true);
    const from = path.join(repoRoot, 'node_modules', '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz');
    expect(fs.statSync(path.join(out, 'lang/eng.traineddata.gz')).size).toBe(fs.statSync(from).size);
    expect(fs.statSync(path.join(out, 'worker.min.js')).size).toBe(fs.statSync(path.join(repoRoot, 'node_modules/tesseract.js/dist/worker.min.js')).size);
  });

  it('copies nothing when the reader is not installed', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-root-'));
    const out = path.join(root, 'out');
    const r = vendorOcr(root, out);
    expect('missing' in r && r.missing.length > 0).toBe(true);
    expect(fs.existsSync(out)).toBe(false);
  });
});
