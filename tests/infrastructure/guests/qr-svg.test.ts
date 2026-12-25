import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, test } from 'node:test';
import { QrSvg } from '#infrastructure/guests/qr-svg.ts';

// Recorded from the `qrcode` package (level M, margin 2) before it was removed.
const recorded = JSON.parse(readFileSync(new URL('../../fixtures/qr/codes.json', import.meta.url), 'utf8')) as {
  full: { text: string; svg: string }[];
  hashed: { text: string; sha256: string }[];
};

describe('QrSvg', () => {
  const qr = new QrSvg();

  test('draws the same SVG as before, byte for byte', async () => {
    assert.ok(recorded.full.length >= 12);
    for (const { text, svg } of recorded.full) assert.equal(await qr.svg(text), svg, text);
  });

  test('makes the same codes across lengths, modes and versions', async () => {
    assert.ok(recorded.hashed.length >= 300);
    for (const { text, sha256 } of recorded.hashed) {
      assert.equal(createHash('sha256').update(await qr.svg(text)).digest('hex'), sha256, text);
    }
  });

  test('refuses empty text and text too long for a QR code', async () => {
    await assert.rejects(qr.svg(''), /No input text/);
    await assert.rejects(qr.svg('a'.repeat(2400)), /too big/);
  });
});
