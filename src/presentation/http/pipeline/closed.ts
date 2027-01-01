import fs from 'node:fs';
import type { ServerResponse } from 'node:http';
import path from 'node:path';
import { type Failure, sendFailure } from '../respond.ts';

// What everyone but a signed-in administrator gets once the server's monthly traffic limit is
// reached: one small page with a sign-in form (closed.html and closed.js, without the app's
// scripts, styles or fonts), and a short refusal for everything else.

export const CLOSED_SCRIPT = '/closed.js';

const TRAFFIC_LIMIT: Failure = {
  status: 503,
  code: 'traffic_limit',
  message: "This month's traffic limit has been reached, so only administrators signed in to the binder can use it, and API tokens are refused. An administrator can lift it in Boards, under Project settings → Traffic.",
};

/** Which allowance a turned-away request uses, so a tab that keeps retrying can't use up the sign-in page's. */
export function closedCount(method: string, path: string): 'page' | 'script' | 'other' {
  if (method !== 'GET' && method !== 'HEAD') return 'other';
  if (path === CLOSED_SCRIPT) return 'script';
  const at = path.toLowerCase();
  if (at === '/api' || at.startsWith('/api/') || at.startsWith('/blob/')) return 'other';
  return /\.(?!html$)[a-z0-9]+$/.test(at) ? 'other' : 'page';
}

const PLAIN = 'text/plain; charset=utf-8';

function send(res: ServerResponse, status: number, type: string, body: Buffer): void {
  res.statusCode = status;
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Length', body.length);
  res.end(body);
}

/** Deeper addresses than this are nobody's; without a cap a long one would make a long answer. */
const MAX_DEPTH = 10;

/**
 * The page asks for its script and signs in by relative addresses, so it also works under a
 * sub-path. At a nested address (`/admin/`) a `<base>` points them back up to the app.
 */
function pageAt(page: Buffer, urlPath: string): Buffer {
  const depth = Math.min(urlPath.split('/').length - 2, MAX_DEPTH);
  if (depth <= 0) return page;
  return Buffer.from(page.toString().replace('<meta charset="utf-8">', `$&\n<base href="${'../'.repeat(depth)}">`));
}

/** Both files are kept in memory; without them, a few words of plain text. */
export function closedAnswers(publicDir: string): (res: ServerResponse, method: string, path: string) => void {
  const load = (name: string, type: string): { readonly type: string; readonly body: Buffer } => {
    try {
      return { type, body: fs.readFileSync(path.join(publicDir, name)) };
    } catch {
      return { type: PLAIN, body: Buffer.from(TRAFFIC_LIMIT.message) };
    }
  };
  const page = load('closed.html', 'text/html; charset=utf-8');
  const script = load('closed.js', 'text/javascript; charset=utf-8');
  return (res, method, urlPath) => {
    res.setHeader('Cache-Control', 'no-store');
    const lower = urlPath.toLowerCase();
    const reads = method === 'GET' || method === 'HEAD';
    if (!reads || lower === '/api' || lower.startsWith('/api/')) return sendFailure(res, TRAFFIC_LIMIT);
    if (urlPath === CLOSED_SCRIPT) return send(res, 200, script.type, script.body);
    send(res, 503, page.type, pageAt(page.body, urlPath));
  };
}
