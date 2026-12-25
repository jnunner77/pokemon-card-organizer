import type { IncomingMessage } from 'node:http';

/** The version of a file: its size and when it changed. */
export const weakEtag = (bytes: number, modifiedAt: Date): string => `W/"${bytes.toString(16)}-${modifiedAt.getTime().toString(16)}"`;

/** Whether the browser's copy (If-None-Match, or If-Modified-Since without it) is still current. */
export function isFresh(req: IncomingMessage, etag: string, modifiedAt: Date): boolean {
  const noneMatch = req.headers['if-none-match'];
  // If-None-Match compares weakly: W/"x" and "x" are the same version.
  const weak = (tag: string) => tag.trim().replace(/^W\//, '');
  if (noneMatch !== undefined) return noneMatch.split(',').some((t) => t.trim() === '*' || weak(t) === weak(etag));
  const modifiedSince = Date.parse(req.headers['if-modified-since'] ?? '');
  return !Number.isNaN(modifiedSince) && Math.floor(modifiedAt.getTime() / 1000) * 1000 <= modifiedSince;
}
