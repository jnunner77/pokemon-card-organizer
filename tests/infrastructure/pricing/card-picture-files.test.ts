import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { MAX_PHOTO_BYTES } from '#domain/photos/photo.ts';
import { PhotoFiles } from '#infrastructure/photos/photo-files.ts';
import { CardPictureFiles } from '#infrastructure/pricing/card-picture-files.ts';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

describe('cards’ pictures as files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'binder-pictures-'));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const answering = (bytes: Uint8Array) => new CardPictureFiles(new PhotoFiles(dir), async () => new Response(Buffer.from(bytes)));

  it('keeps a downloaded picture and can discard it', async () => {
    const pictures = answering(PNG);
    const { id } = await pictures.download('https://example/a.png');
    assert.equal(pictures.has(id), true);
    pictures.discard(id);
    assert.equal(pictures.has(id), false);
  });

  it('refuses what is too large or no picture', async () => {
    await assert.rejects(answering(Buffer.alloc(MAX_PHOTO_BYTES + 1)).download('https://example/b.png'), { message: 'image too large' });
    await assert.rejects(answering(Buffer.from('<html>')).download('https://example/c.png'), { message: "the image isn't a JPG, PNG, WebP or GIF" });
  });
});
