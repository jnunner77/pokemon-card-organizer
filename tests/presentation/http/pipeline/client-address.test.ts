import assert from 'node:assert/strict';
import type { IncomingMessage } from 'node:http';
import { describe, it } from 'node:test';
import { clientAddress, type TrustProxy } from '#presentation/http/pipeline/client-address.ts';

const req = (headers: Record<string, string> = {}, encrypted = false) => ({ headers, socket: { remoteAddress: '10.0.0.1', encrypted } }) as unknown as IncomingMessage;
const ip = (headers: Record<string, string>, trust: TrustProxy) => clientAddress(req(headers), trust).ip;

describe('clientAddress', () => {
  const forwarded = { 'x-forwarded-for': '198.51.100.7, 203.0.113.5, 10.0.0.2' };

  it('takes the connection when no proxy is trusted', () => {
    for (const trust of [undefined, false, 0] as const) assert.equal(ip(forwarded, trust), '10.0.0.1');
  });

  it('walks back past as many hops as are trusted', () => {
    assert.equal(ip(forwarded, 1), '10.0.0.2');
    assert.equal(ip(forwarded, 2), '203.0.113.5');
    assert.equal(ip(forwarded, true), '198.51.100.7');
  });

  it('ignores missing and empty headers, and can be spoofed only past what is trusted', () => {
    assert.equal(ip({}, 2), '10.0.0.1');
    assert.equal(ip({ 'x-forwarded-for': ' , ,' }, 1), '10.0.0.1');
    assert.equal(ip({ 'x-forwarded-for': '1.1.1.1, 203.0.113.5' }, 1), '203.0.113.5');
  });

  it('believes X-Forwarded-Proto only from a trusted connection', () => {
    const https = { 'x-forwarded-proto': ' https , http' };
    assert.equal(clientAddress(req(https), 1).secure, true);
    assert.equal(clientAddress(req(https), undefined).secure, false);
    assert.equal(clientAddress(req({ 'x-forwarded-proto': 'http' }, true), 1).secure, false);
    assert.equal(clientAddress(req({}, true), 1).secure, true);
    assert.equal(clientAddress(req({ 'x-forwarded-proto': 'HTTPS' }), true).secure, false);
  });
});
