import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { PhotoFile } from '#application/photos/ports.ts';
import { isFresh, weakEtag } from '../http/conditional.ts';
import { isPrematureClose, sendEmpty } from '../http/respond.ts';

/** The picture, or 304 when the browser's copy is current. */
export async function sendPhoto(req: IncomingMessage, res: ServerResponse, photo: PhotoFile, cacheControl: string): Promise<void> {
  const etag = weakEtag(photo.bytes, photo.modifiedAt);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', photo.modifiedAt.toUTCString());
  if (isFresh(req, etag, photo.modifiedAt)) {
    if (photo.content instanceof Readable) photo.content.destroy();
    return sendEmpty(res, 304);
  }
  res.statusCode = 200;
  res.setHeader('Content-Type', photo.type);
  res.setHeader('Content-Length', photo.bytes);
  if (req.method === 'HEAD') {
    if (photo.content instanceof Readable) photo.content.destroy();
    res.end();
    return;
  }
  try {
    await pipeline(Readable.from(photo.content), res);
  } catch (error) {
    // The browser went away mid-picture (a phone cancelling an image load): nothing went wrong here.
    // A picture that can't be read is still an error.
    if (isPrematureClose(error)) return;
    throw error;
  }
}
