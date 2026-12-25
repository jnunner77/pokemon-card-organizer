import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it, mock } from 'node:test';
import vm from 'node:vm';
import { equals, expect } from './support/expect.ts';
import request from './support/request.ts';

// Every app suite asserts through these helpers; a lenient one would hide real failures.

const fails = (check: () => void, pattern: RegExp = /expected/) => assert.throws(check, pattern);
const failsLater = (check: () => PromiseLike<unknown>, pattern: RegExp = /expected/) => assert.rejects(async () => check(), pattern);

class Boom extends Error {}
const boom = () => {
  throw new Boom('ENOSPC: full');
};

describe('expect', () => {
  it('passes what should pass', () => {
    expect(1).toBe(1);
    expect({ a: 1, b: [1, { c: 2 }], gone: undefined }).toEqual({ b: [1, { c: 2 }], a: 1 });
    expect({ a: 1, b: { c: 2, d: 3 } }).toMatchObject({ b: { c: 2 } });
    expect([1, 2]).toHaveLength(2);
    expect('Ignored event "issues"').toMatch(/Ignored/);
    expect('abc').toMatch('b');
    expect([1, 2]).toContain(2);
    expect('abc').not.toContain('z');
    expect([{ a: 1 }]).toContainEqual({ a: 1 });
    expect({ a: 1 }).not.toHaveProperty('b');
    expect(null).toBeNull();
    expect(NaN).toBeNaN();
    expect(undefined).toBeUndefined();
    expect(0).toBeDefined();
    expect(1).toBeTruthy();
    expect(0).toBeFalsy();
    expect(3).toBeGreaterThan(2);
    expect(2).toBeGreaterThanOrEqual(2);
    expect(1).toBeLessThan(2);
    expect(2).toBeLessThanOrEqual(2);
    expect(0.1 + 0.2).toBeCloseTo(0.3);
    expect(1.004).toBeCloseTo(1);
    expect(-14.286).toBeCloseTo(-14.29, 2);
    expect(new Boom('x')).toBeInstanceOf(Boom);
    expect(boom).toThrow();
    expect(boom).toThrow(/ENOSPC/);
    expect(boom).toThrow('full');
    expect(boom).toThrow(Boom);
    expect(() => undefined).not.toThrow();
    const fn = mock.fn((_a: number, _b?: object) => undefined);
    expect(fn).not.toHaveBeenCalled();
    fn(1, { c: 2 });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith(1, { c: 2 });
    expect(fn).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({ c: 2 }));
  });

  it('fails what should fail', () => {
    fails(() => expect(1).toBe(2));
    fails(() => expect({}).toBe({}));
    fails(() => expect({ a: 1 }).toEqual({ a: 2 }));
    fails(() => expect({ a: 1 }).toEqual({ a: 1, b: 2 }));
    fails(() => expect([1, 2]).toEqual([1, 2, 3]));
    fails(() => expect(new Array(1)).toEqual(['Saved']));
    fails(() => expect(['Saved']).toEqual(new Array(1)));
    fails(() => expect({ a: { c: 2 } }).toMatchObject({ a: { c: 3 } }));
    fails(() => expect({ a: {} }).toMatchObject({ a: { c: 3 } }));
    fails(() => expect({ a: {} }).toMatchObject({ a: { c: undefined } }));
    fails(() => expect([{ a: 1 }, { a: 2 }]).toMatchObject([{ a: 1 }]));
    fails(() => expect([1]).toHaveLength(2));
    fails(() => expect('abc').toMatch(/z/));
    fails(() => expect([1]).toContain(2));
    fails(() => expect('abc').not.toContain('b'));
    fails(() => expect([{ a: 1 }]).toContainEqual({ a: 2 }));
    fails(() => expect({ a: 1 }).toHaveProperty('b'));
    fails(() => expect(undefined).toBeNull());
    fails(() => expect(1).toBeNaN());
    fails(() => expect(null).toBeUndefined());
    fails(() => expect(undefined).toBeDefined());
    fails(() => expect(0).toBeTruthy());
    fails(() => expect(1).toBeFalsy());
    fails(() => expect(2).toBeGreaterThan(2));
    fails(() => expect(1).toBeGreaterThanOrEqual(2));
    fails(() => expect(2).toBeLessThan(2));
    fails(() => expect(3).toBeLessThanOrEqual(2));
    fails(() => expect(1.006).toBeCloseTo(1));
    fails(() => expect(NaN).toBeCloseTo(1));
    fails(() => expect(new Error('x')).toBeInstanceOf(Boom));
    fails(() => expect(() => undefined).toThrow());
    fails(() => expect(boom).toThrow(/EIO/));
    fails(() => expect(boom).toThrow('EIO'));
    fails(() => expect(boom).toThrow(TypeError));
    fails(() => expect(boom).not.toThrow());
    fails(() => expect(1).not.toBe(1));
    fails(() => expect(mock.fn()).toHaveBeenCalled());
    fails(() => expect(mock.fn()).toHaveBeenCalledTimes(1));
    const fn = mock.fn((_a: number) => undefined);
    fn(1);
    fails(() => expect(fn).toHaveBeenCalledWith(2));
    fails(() => expect(fn).toHaveBeenCalledWith(1, undefined));
    assert.throws(() => expect(1, 'the status').toBe(2), { message: 'the status: expected 1 to be 2' });
  });

  it('refuses values of the wrong kind, negated or not', () => {
    const wrongKind = /needs|not a mock/;
    fails(() => expect(5).toMatch(/5/), wrongKind);
    fails(() => expect(undefined).not.toMatch(/x/), wrongKind);
    fails(() => expect(undefined).not.toHaveProperty('hash'), wrongKind);
    fails(() => expect(new Set([1])).not.toContain(1), wrongKind);
    fails(() => expect('1').not.toContainEqual(1), wrongKind);
    fails(() => expect(5).not.toHaveLength(1), wrongKind);
    fails(() => expect('5').not.toBeGreaterThan(1), wrongKind);
    fails(() => expect(null).toBeLessThanOrEqual(1), wrongKind);
    fails(() => expect('1').not.toBeCloseTo(1), wrongKind);
    fails(() => expect(1).not.toThrow(), wrongKind);
    fails(() => expect(() => undefined).not.toHaveBeenCalled(), wrongKind);
  });

  it('never treats different kinds of object as equal', () => {
    assert.equal(equals(new Map([[1, 2]]), {}), false);
    assert.equal(equals(new Date(0), {}), false);
    assert.equal(equals([], {}), false);
    assert.equal(equals(new Error('a'), new Error('b')), false);
    assert.equal(equals(new Error('a'), new Error('a')), true);
    assert.equal(equals(new Set([1]), new Set([2])), false);
    fails(() => expect({ m: new Map([[1, 2]]) }).toMatchObject({ m: {} }));
  });

  it('compares values from a vm context by what they are', () => {
    const run = (code: string): unknown => vm.runInNewContext(code);
    assert.equal(equals(run('new Date(1)'), new Date(1)), true);
    assert.equal(equals(run('new Date(1)'), run('new Date(2)')), false);
    assert.equal(equals(run('new Map([[1, 2]])'), new Map([[1, 2]])), true);
    assert.equal(equals(run('new Map([[1, 2]])'), run('new Map([[1, 3]])')), false);
    assert.equal(equals(run('new Set([1])'), run('new Set([2])')), false);
    assert.equal(equals(run('/a/'), run('/b/')), false);
    assert.equal(equals(run('new Error("a")'), run('new Error("b")')), false);
    assert.equal(equals(run('({ a: [1, { b: 2 }] })'), { a: [1, { b: 2 }] }), true);
    const thrower = run('(() => { throw new Error("EIO here"); })');
    expect(thrower).toThrow(/EIO/);
    fails(() => expect(thrower).toThrow(/ENOSPC/));
  });

  it('takes asymmetric values wherever a value is expected', () => {
    const value = { id: 'c1', list: [{ n: 1, at: 'today' }], when: new Date(0) };
    expect(value).toEqual({ id: expect.any(String), list: [expect.objectContaining({ n: 1 })], when: expect.any(Date) });
    expect(value).toMatchObject({ id: expect.stringMatching(/^c/), list: expect.arrayContaining([expect.objectContaining({ at: expect.stringContaining('day') })]) });
    expect([value]).toContainEqual(expect.objectContaining({ id: 'c1' }));
    expect({ n: 2 }).toEqual({ n: expect.any(Number) });
    fails(() => expect(value).toEqual({ id: expect.any(Number), list: value.list, when: value.when }));
    fails(() => expect({}).toEqual({ error: expect.any(String) }));
    fails(() => expect(value).toMatchObject({ list: [expect.objectContaining({ n: 2 })] }));
    fails(() => expect(value).toMatchObject({ list: expect.arrayContaining([{ n: 1 }]) }));
    fails(() => expect(value).toMatchObject({ id: expect.stringContaining('z') }));
    fails(() => expect(value).toMatchObject({ id: expect.stringMatching(/z/) }));
    fails(() => expect({}).toMatchObject({ id: expect.any(String) }));
    fails(() => expect([value]).toContainEqual(expect.objectContaining({ id: 'c2' })));
    fails(() => expect({}).toEqual(expect.objectContaining({ a: undefined })));
  });

  it('waits for promises, and fails when they settle the other way', async () => {
    await expect(Promise.resolve(7)).resolves.toBe(7);
    await expect(Promise.resolve({ a: 1, b: 2 })).resolves.toMatchObject({ a: 1 });
    await expect(Promise.resolve([1])).resolves.toEqual([1]);
    await expect(Promise.resolve()).resolves.toBeUndefined();
    await expect(Promise.reject(new Boom('no room'))).rejects.toBeInstanceOf(Boom);
    await expect(Promise.reject(new Boom('no room'))).rejects.toThrow('room');
    await expect(Promise.reject(new Boom('no room'))).rejects.toThrow(Boom);
    await expect(Promise.reject(new Boom('no room'))).rejects.toThrow();
    await expect(Promise.reject({ code: 'timeout' })).rejects.toMatchObject({ code: 'timeout' });
    await failsLater(() => expect(Promise.resolve(7)).resolves.toBe(8));
    await failsLater(() => expect(Promise.reject(new Error('x'))).resolves.toBeUndefined());
    await failsLater(() => expect(Promise.resolve(1)).rejects.toThrow());
    await failsLater(() => expect(Promise.resolve()).rejects.toBeInstanceOf(Boom));
    await failsLater(() => expect(Promise.reject(new Boom('no room'))).rejects.toThrow('EIO'));
    await failsLater(() => expect(Promise.reject(new Error('x'))).rejects.toBeInstanceOf(Boom));
    await failsLater(() => expect(Promise.reject({ code: 'other' })).rejects.toMatchObject({ code: 'timeout' }));
    await failsLater(() => expect(7).resolves.toBe(7), /needs a promise/);
  });
});

/** A server that echoes what it was sent. */
const echo: http.RequestListener = (req, res) => {
  const chunks: Buffer[] = [];
  req.on('data', (d: Buffer) => chunks.push(d));
  req.on('end', () => {
    const bytes = Buffer.concat(chunks);
    if (req.url === '/photo') return void res.writeHead(200, { 'Content-Type': 'image/png' }).end(bytes);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ url: req.url, type: req.headers['content-type'] ?? null, cookie: req.headers.cookie ?? null, user: req.headers['x-user'] ?? null, body: bytes.toString() }));
  });
};

describe('request', () => {
  it('takes a handler, with one server for it, and sends JSON, text, bytes and headers', async () => {
    const sent = await request(echo).post('/things').set('X-User', 'Ann').send({ a: 1 });
    assert.deepEqual([sent.status, sent.body], [200, { url: '/things', type: 'application/json', cookie: null, user: 'Ann', body: '{"a":1}' }]);
    assert.equal((await request(echo).post('/raw').send('a=1')).body.type, 'application/x-www-form-urlencoded');
    const bytes = await request(echo).post('/raw').set({ 'Content-Type': 'image/jpeg' }).send(Buffer.from('a photo'));
    assert.deepEqual([bytes.body.type, bytes.body.body], ['image/jpeg', 'a photo']);
    const lines = await request(echo).get('/raw').set('Cookie', ['a=1; Path=/', 'b=2']);
    assert.equal(lines.body.cookie, 'a=1; Path=/; b=2');
    const photo = await request(echo).post('/photo').send(Buffer.from([1, 2, 3]));
    assert.ok(Buffer.isBuffer(photo.body));
    assert.deepEqual([...photo.body], [1, 2, 3]);
  });

  it('adds a query to the path', async () => {
    assert.equal((await request(echo).get('/find').query({ q: 'a b', n: 2 })).body.url, '/find?q=a+b&n=2');
    assert.equal((await request(echo).get('/find?x=1').query({ q: 'z' })).body.url, '/find?x=1&q=z');
  });

  it('keeps an agent signed in', async () => {
    const seen: (string | undefined)[] = [];
    const server = http.createServer((req, res) => {
      seen.push(req.headers.cookie);
      if (req.url === '/login') res.setHeader('Set-Cookie', 'session=abc; Path=/; HttpOnly');
      if (req.url === '/logout') res.setHeader('Set-Cookie', 'session=; Path=/; Max-Age=0');
      res.end();
    });
    const agent = request.agent(server);
    await agent.post('/login').send({});
    await agent.get('/me');
    assert.equal(seen[1], 'session=abc');
    assert.equal(request(agent).get, agent.get);
    await agent.post('/logout').send({});
    await agent.get('/me');
    assert.equal(seen[3], undefined);
    server.close();
  });

  it('checks the status, body and headers it expects', async () => {
    const answer: http.RequestListener = (_req, res) => void res.writeHead(201, { 'Content-Type': 'application/json' }).end('{"ok":true}');
    const res = await request(answer).get('/x').expect(201).expect(201, { ok: true }).expect('content-type', /json/).expect('Content-Type', 'application/json');
    assert.equal(res.status, 201);
    await request(answer).get('/x').expect(201, '{"ok":true}');
    await failsLater(() => request(answer).get('/x').expect(200), /GET \/x: expected status 200 \(status 201\): \{"ok":true\}/);
    await failsLater(() => request(answer).get('/x').expect(201, { ok: false }), /expected body/);
    await failsLater(() => request(answer).get('/x').expect(201, 'no'), /expected body/);
    await failsLater(() => request(answer).get('/x').expect('content-type', /png/), /expected header content-type/);
    await failsLater(() => request(answer).get('/x').expect('content-type', 'text/plain'), /expected header content-type/);
    await failsLater(() => request(answer).get('/x').expect('x-missing', /./), /expected header x-missing/);
    await failsLater(() => request(answer).get('/x').expect('x-missing', ''), /expected header x-missing to be , got undefined/);
    await failsLater(() => request(answer).get('/x').expect('x-missing', /^$/), /expected header x-missing/);
    await failsLater(() => request(answer).get('/x').expect(201, { ok: true, error: undefined }), /expected body/);
  });

  it('takes an answer sent before a large body was read', async () => {
    const server = http.createServer((_req, res) => {
      res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"error":"Invalid signature"}');
    });
    const res = await request(server).post('/hook').set('Content-Type', 'application/json').send('x'.repeat(11 * 1024 * 1024));
    assert.deepEqual([res.status, res.body], [401, { error: 'Invalid signature' }]);
    server.close();
  });

  it('uses a server the test already started, and leaves it running', async () => {
    const server = http.createServer((_req, res) => res.writeHead(204).end());
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    assert.equal((await request(server).get('/')).status, 204);
    assert.equal(server.listening, true);
    server.close();
  });

  it('fails on a malformed JSON answer instead of hiding it', async () => {
    const server = http.createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'application/json' }).end('{oops'));
    await assert.rejects(async () => request(server).get('/broken'), /GET \/broken answered with malformed JSON/);
    server.close();
  });
});
