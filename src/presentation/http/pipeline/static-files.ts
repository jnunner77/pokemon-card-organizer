import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isFresh, weakEtag } from '../conditional.ts';
import { isPrematureClose, sendEmpty } from '../respond.ts';

const TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/vnd.microsoft.icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.gz': 'application/gzip',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

interface Found {
  readonly file: string;
  readonly bytes: number;
  readonly modifiedAt: Date;
}

/** The file a URL path names inside `root`, or null: never outside it, never a dotfile or a folder. */
async function fileFor(root: string, urlPath: string): Promise<Found | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded === '/') decoded = '/index.html';
  if (decoded.endsWith('/') || decoded.includes('\0') || decoded.includes('\\') || decoded.split('/').some((part) => part.startsWith('.'))) return null;
  const file = path.resolve(root, `.${path.posix.normalize(`/${decoded}`)}`);
  if (!file.startsWith(`${root}${path.sep}`)) return null;
  try {
    const stat = await fs.promises.stat(file);
    return stat.isFile() ? { file, bytes: stat.size, modifiedAt: stat.mtime } : null;
  } catch {
    return null;
  }
}

async function send(req: IncomingMessage, res: ServerResponse, urlPath: string, { file, bytes, modifiedAt }: Found): Promise<void> {
  const etag = weakEtag(bytes, modifiedAt);
  // Pages and scripts change with each release, so browsers check for a newer copy every time; a font never changes.
  res.setHeader('Cache-Control', urlPath.startsWith('/fonts/') ? 'public, max-age=31536000, immutable' : 'no-cache');
  res.setHeader('ETag', etag);
  res.setHeader('Last-Modified', modifiedAt.toUTCString());
  if (isFresh(req, etag, modifiedAt)) return sendEmpty(res, 304);
  res.statusCode = 200;
  res.setHeader('Content-Type', TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
  res.setHeader('Content-Length', bytes);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  try {
    await pipeline(fs.createReadStream(file), res);
  } catch (error) {
    // The browser went away mid-download: nothing went wrong here.
    if (!isPrematureClose(error)) throw error;
  }
}

/** The files in `dir` for GET and HEAD ("/" is index.html); returns false for anything else. */
export function staticFiles(dir: string): (req: IncomingMessage, res: ServerResponse, urlPath: string) => Promise<boolean> {
  const root = path.resolve(dir);
  return async (req, res, urlPath) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    const found = await fileFor(root, urlPath);
    if (!found) return false;
    await send(req, res, urlPath, found);
    return true;
  };
}
