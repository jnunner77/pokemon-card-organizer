import type { CardPictures } from '#application/pricing/ports.ts';
import { MAX_PHOTO_BYTES } from '#domain/photos/photo.ts';
import { type Fetcher, get, SourceError } from '../http/get.ts';
import type { PhotoFiles } from '../photos/photo-files.ts';

/** Cards' official pictures: downloaded, and kept with the photos. */
export class CardPictureFiles implements CardPictures {
  readonly #files: PhotoFiles;
  readonly #fetcher: Fetcher;

  constructor(files: PhotoFiles, fetcher: Fetcher) {
    this.#files = files;
    this.#fetcher = fetcher;
  }

  has(id: string): boolean {
    return !!this.#files.find(id);
  }

  async download(url: string): Promise<{ readonly id: string }> {
    const res = await get(this.#fetcher, url);
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > MAX_PHOTO_BYTES) throw new SourceError('image too large');
    const saved = this.#files.put(bytes);
    if (!saved) throw new SourceError("the image isn't a JPG, PNG, WebP or GIF");
    return { id: saved.id };
  }

  discard(id: string): void {
    this.#files.remove(id);
  }
}
