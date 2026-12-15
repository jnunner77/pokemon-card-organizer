import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sendFailure } from '#presentation/http/respond.ts';
import { serve } from '../fixtures.ts';

describe('sendFailure', () => {
  it('sends the message and code, and details as more fields that never replace them', async () => {
    const base = await serve(async (_req, res) => {
      if (_req.url === '/plain') sendFailure(res, { status: 409, code: 'conflict', message: 'No' });
      else sendFailure(res, { status: 409, code: 'conflict', message: 'No', details: { code: 'x', error: 'y', cards: 1 } });
      return true;
    });
    assert.deepEqual(await (await fetch(`${base}/plain`)).json(), { error: 'No', code: 'conflict' });
    assert.deepEqual(await (await fetch(`${base}/more`)).json(), { cards: 1, error: 'No', code: 'conflict' });
  });
});
