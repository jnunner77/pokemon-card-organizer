import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { staticFiles } from '#presentation/http/pipeline/static-files.ts';
import { serve } from '../../fixtures.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'static-'));
const root = path.join(dir, 'public');

fs.mkdirSync(path.join(root, 'fonts'), { recursive: true });
fs.mkdirSync(path.join(root, 'sub'));
fs.writeFileSync(path.join(dir, 'secret.txt'), 'secret');
for (const [name, text] of [['index.html', '<p>home</p>'], ['app.js', 'let a;'], ['fonts/a.woff2', 'font'], ['eng.traineddata.gz', 'gz'], ['.env', 'hidden'], ['sub/index.html', 'sub'], ['LICENSE', 'MIT']] as const) {
  fs.writeFileSync(path.join(root, name), text);
}
const files = staticFiles(root);
const base = await serve(async (req, res) => files(req, res, (req.url ?? '/').split('?')[0] ?? '/'));

/** A request whose path is sent as written (fetch would tidy up "..", which is what's being tried). */
const raw = (asked: string, method = 'GET') =>
  new Promise<number>((resolve, reject) => {
    const url = new URL(base);
    http.request({ host: url.hostname, port: url.port, path: asked, method }, (res) => (res.resume(), resolve(res.statusCode ?? 0))).on('error', reject).end();
  });

after(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('static files', () => {
  it('sends files with their type, checked again every time', async () => {
    for (const [asked, type] of [['/', 'text/html; charset=utf-8'], ['/app.js', 'text/javascript; charset=utf-8'], ['/eng.traineddata.gz', 'application/gzip'], ['/LICENSE', 'application/octet-stream']] as const) {
      const r = await fetch(`${base}${asked}`);
      assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('cache-control')], [200, type, 'no-cache'], asked);
    }
  });

  it('lets fonts be kept for a year', async () => {
    const r = await fetch(`${base}/fonts/a.woff2`);
    assert.deepEqual([r.headers.get('content-type'), r.headers.get('cache-control')], ['font/woff2', 'public, max-age=31536000, immutable']);
  });

  it('answers 304 to a current copy, and HEAD without a body', async () => {
    const first = await fetch(`${base}/app.js`);
    const etag = first.headers.get('etag') ?? '';
    assert.match(etag, /^W\/"[0-9a-f]+-[0-9a-f]+"$/);
    assert.equal((await fetch(`${base}/app.js`, { headers: { 'If-None-Match': etag } })).status, 304);
    assert.equal((await fetch(`${base}/app.js`, { headers: { 'If-Modified-Since': first.headers.get('last-modified') ?? '' } })).status, 304);
    const head = await fetch(`${base}/app.js`, { method: 'HEAD' });
    assert.deepEqual([head.status, head.headers.get('content-length'), await head.text()], [200, '6', '']);
  });

  it('never leaves its folder, or serves dotfiles, folders or other methods', async () => {
    for (const asked of ['/../secret.txt', '/..%2Fsecret.txt', '/%2e%2e/secret.txt', '/sub/../../secret.txt', '/..%5Csecret.txt', '/.env', '/%2Eenv', '/app.js%00', '/%zz', '/sub', '/sub/', '/app.js/', '/missing']) {
      assert.equal(await raw(asked), 404, asked);
    }
    assert.equal(await raw('/app.js', 'POST'), 404);
  });
});
