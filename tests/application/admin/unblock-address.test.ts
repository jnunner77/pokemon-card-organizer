import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { UnblockAddress } from '#application/admin/unblock-address.ts';
import { Logger } from '#infrastructure/logging/logger.ts';

describe('UnblockAddress', () => {
  it('unblocks the address and logs who did it', () => {
    const log = new Logger({ stdout: false });
    const blocked = new Set(['203.0.113.9']);
    const use = new UnblockAddress({ blocks: { unban: (ip) => blocked.delete(ip) }, log });
    assert.deepEqual(use.execute({ actor: 'ann', ip: '203.0.113.9' }), { unblocked: true });
    assert.deepEqual(use.execute({ actor: 'ann', ip: '203.0.113.9' }), { unblocked: false });
    assert.equal(log.query({ cat: 'admin' })[0]?.msg, 'ann unblocked 203.0.113.9');
  });

  it('says nothing was unblocked on a server without rate limits', () => {
    const log = new Logger({ stdout: false });
    assert.deepEqual(new UnblockAddress({ blocks: null, log }).execute({ actor: 'ann', ip: 'x' }), { unblocked: false });
    assert.equal(log.query({ cat: 'admin' }).length, 1);
  });
});
