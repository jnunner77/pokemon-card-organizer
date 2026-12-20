import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkAnthropicKeyFormat, NOT_AN_ANTHROPIC_KEY } from '#domain/admin/anthropic-key.ts';

describe('the Anthropic API key', () => {
  it('is 20-300 letters, digits, dashes and underscores, spaces around it dropped', () => {
    const key = 'sk-ant-test-' + 'a_b-'.repeat(8);
    assert.deepEqual(checkAnthropicKeyFormat({ key: `  ${key}\n` }), { ok: true, value: key });
    assert.deepEqual(checkAnthropicKeyFormat({ key: 'short' }), { ok: false, error: { code: 'INVALID_SETTING', message: NOT_AN_ANTHROPIC_KEY } });
    assert.deepEqual(checkAnthropicKeyFormat({ key: `${key} x` }), { ok: false, error: { code: 'INVALID_SETTING', message: NOT_AN_ANTHROPIC_KEY } });
    assert.deepEqual(checkAnthropicKeyFormat({}), { ok: false, error: { code: 'INVALID_SETTING', message: 'Invalid input: expected string, received undefined' } });
    assert.equal(checkAnthropicKeyFormat(null).ok, false);
  });
});
