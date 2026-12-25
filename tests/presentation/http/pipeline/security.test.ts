import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type Asker, ipMatcher, Security, type SecurityOptions } from '#presentation/http/pipeline/security.ts';

let clock = 1_000_000;
const make = (o: Partial<SecurityOptions> = {}) => new Security(o, undefined, () => clock);
const anon: Asker = { ip: '203.0.113.9', unlimited: false };
const person: Asker = { ip: '203.0.113.9', userId: 'm1', unlimited: false };
const guest: Asker = { ip: '203.0.113.9', guestId: 'g1', unlimited: false };
const admin: Asker = { ip: '203.0.113.9', userId: 'a1', unlimited: true };
const tight = { burst: 2, perMinute: 1 };
const three = (f: () => unknown) => [f(), f(), f()].map((r) => (r ? 429 : 200));
const released = (r: ReturnType<Security['openStream']>) => ('release' in r ? r.release : assert.fail('refused'));

describe('limits', () => {
  it('answer 429 with a wait per address, guest, person, change, sign-in and heavy operation', () => {
    const s = make({ ip: tight, anonymous: tight, user: tight, mutations: tight, signIn: tight, heavy: tight, guest: tight, guestSignIn: tight });
    assert.deepEqual(three(() => s.admit(anon, '/login.html')), [200, 200, 429]);
    assert.deepEqual(three(() => s.admit(guest, '/')), [200, 200, 429]);
    assert.deepEqual(three(() => s.apiLimit(anon, 'GET', '/data')), [200, 200, 429]);
    assert.deepEqual(three(() => s.apiLimit(anon, 'GET', '/guest/me')), [200, 200, 429]);
    assert.deepEqual(three(() => s.apiLimit(person, 'GET', '/data')), [200, 200, 429]);
    assert.deepEqual(three(() => s.signInAttempt(anon.ip)), [200, 200, 429]);
    assert.deepEqual(three(() => s.heavy(person)), [200, 200, 429]);
    assert.deepEqual(s.signInAttempt(anon.ip), { status: 429, code: 'rate_limited', message: 'Too many sign-in attempts. Try again in 60 seconds.', retryAfter: 60 });
  });

  it('count changes apart from reads, and leave signed-in guests to the firewall', () => {
    const s = make({ mutations: tight, anonymous: tight });
    assert.deepEqual(three(() => s.apiLimit(person, 'PUT', '/docs')), [200, 200, 429]);
    assert.equal(s.apiLimit(person, 'GET', '/data'), null);
    assert.deepEqual(three(() => s.apiLimit(guest, 'GET', '/guest/cards')), [200, 200, 200]);
  });

  it('never limit administrators, nor the health check', () => {
    const s = make({ ip: tight, user: tight, heavy: tight });
    for (let i = 0; i < 5; i++) assert.equal(s.admit(admin, '/') ?? s.apiLimit(admin, 'PUT', '/docs') ?? s.heavy(admin) ?? s.admit(anon, '/api/health'), null);
    assert.equal(s.stats.limited, 0);
  });
});

describe('blocks', () => {
  const ban = { violations: 2, authFailures: 2, notFound: 2, windowMs: 600_000, durationMs: 60_000, maxDurationMs: 100_000 };

  it('come after repeated 429s, wrong passwords or missing paths, and double up to the maximum', () => {
    const s = make({ ip: tight, ban });
    for (let i = 0; i < 4; i++) s.admit(anon, '/');
    assert.deepEqual(s.admit(anon, '/'), { status: 403, code: 'blocked', message: 'Access from your network is temporarily blocked.', close: true });
    assert.equal(s.listBans()[0]?.strikes, 1);
    clock += 61_000;
    assert.equal(s.isBanned(anon.ip), false);
    for (const _ of [1, 2]) s.noteOutcome(anon, '/api/auth/login', 401);
    assert.equal(Date.parse(s.listBans()[0]?.until ?? '') - clock, 100_000);
    assert.equal(s.unban(anon.ip), true);
    for (const _ of [1, 2]) s.noteOutcome(anon, '/api/nope', 404);
    assert.equal(s.isBanned(anon.ip), true);
    assert.equal(s.unban(anon.ip), true);
  });

  it('ignore other answers, and administrators asking for missing paths', () => {
    const s = make({ ban });
    for (let i = 0; i < 5; i++) {
      s.noteOutcome(anon, '/API/nope', 404);
      s.noteOutcome(anon, '/api/data', 401);
      s.noteOutcome(admin, '/api/nope', 404);
    }
    assert.deepEqual(s.listBans(), []);
  });

  it('never touch an allowed address, including ranges and IPv4-mapped forms', () => {
    const matches = ipMatcher(['203.0.113.0/24', '2001:db8::1']);
    assert.deepEqual(['203.0.113.9', '::ffff:203.0.113.200', '2001:DB8::1', '203.0.114.1'].map(matches), [true, true, true, false]);
    const s = make({ ip: tight, ban, allowlist: ['203.0.113.0/24'] });
    for (let i = 0; i < 9; i++) assert.equal(s.admit(anon, '/'), null);
    s.ban(anon.ip, 'no');
    assert.equal(s.isBanned(anon.ip), false);
  });
});

describe('live-update connections', () => {
  const caps = { streamsPerUser: 2, streamsPerIp: 3, streamsTotal: 5 };

  it('are capped per person, address, guest and in total', () => {
    const s = make(caps);
    released(s.openStream(person));
    released(s.openStream(person));
    assert.ok('refused' in s.openStream(person));
    released(s.openStream({ ...person, userId: 'm2' }));
    assert.ok('refused' in s.openStream({ ...person, userId: 'm3' }));
    released(s.openStream(guest, 'g1'));
    released(s.openStream(guest, 'g1'));
    assert.ok('refused' in s.openStream(guest, 'g1'));
    assert.ok('refused' in s.openStream(guest, 'g2'));
    assert.equal(s.summary().streamsOpen, 5);
  });

  it('are given back once, however often released', () => {
    const s = make(caps);
    const release = released(s.openStream(person));
    release();
    release();
    assert.equal(s.summary().streamsOpen, 0);
  });

  it('are neither capped nor counted for administrators', () => {
    const s = make({ streamsPerUser: 1, streamsPerIp: 1, streamsTotal: 1 });
    for (let i = 0; i < 3; i++) released(s.openStream(admin));
    assert.equal(s.summary().streamsOpen, 0);
    released(s.openStream(person));
  });
});
