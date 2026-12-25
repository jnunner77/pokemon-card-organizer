import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SourceUnavailable } from '#application/catalog/ports.ts';
import { AnthropicApi } from '#infrastructure/catalog/anthropic.ts';

const KEY = 'sk-ant-test-' + 'x'.repeat(24);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const MODEL = 'claude-sonnet-5-5';
const READING = { name: 'Pikachu', setCode: 'SVI', number: '063/198', language: 'en' };

interface Call {
  readonly url: string;
  readonly init: RequestInit;
}

/** A fetch that records what it was asked and answers with each of `answers` in turn. */
function fake(...answers: (Response | Error)[]) {
  const calls: Call[] = [];
  const fetcher = async (url: string, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url, init });
    const a = answers.shift();
    if (!a) throw new Error('unexpected request');
    if (a instanceof Error) throw a;
    return a;
  };
  return { calls, api: new AnthropicApi({ fetch: fetcher }) };
}

const message = (content: unknown[], stop_reason = 'end_turn'): Response => new Response(JSON.stringify({ stop_reason, content }), { status: 200, headers: { 'content-type': 'application/json' } });
const failure = (status: number, text: string): Response => new Response(JSON.stringify({ type: 'error', error: { type: 'x', message: text } }), { status });

describe('Claude reading a card photo', () => {
  it('asks the Messages API for the card as JSON, with the photo as an image', async () => {
    const { calls, api } = fake(message([{ type: 'text', text: JSON.stringify(READING) }]));
    assert.deepEqual(await api.read(JPEG, KEY, MODEL), { outcome: 'read', raw: READING });
    const call = calls[0];
    assert.ok(call);
    assert.equal(call.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(call.init.method, 'POST');
    assert.deepEqual(call.init.headers, { 'x-api-key': KEY, 'anthropic-version': '2026-10-21', 'content-type': 'application/json' });
    const body = JSON.parse(String(call.init.body));
    assert.equal(body.model, 'claude-sonnet-5-5');
    assert.equal(body.max_tokens, 4000);
    assert.equal(body.messages.length, 1);
    assert.equal(body.messages[0].role, 'user');
    assert.deepEqual(body.messages[0].content[0], { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(JPEG).toString('base64') } });
    assert.equal(body.messages[0].content[1].type, 'text');
    assert.equal(body.output_config.effort, 'low');
    assert.equal(body.output_config.format.type, 'json_schema');
    assert.deepEqual(body.output_config.format.schema.required, ['name', 'setCode', 'number', 'language']);
    for (const field of ['thinking', 'temperature', 'top_p', 'top_k', 'tools', 'tool_choice']) assert.ok(!(field in body), field);
    assert.ok(call.init.signal);
  });

  it('asks with the model it is given, each of the four the same way', async () => {
    for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2']) {
      const { calls, api } = fake(message([{ type: 'text', text: JSON.stringify(READING) }]));
      assert.deepEqual(await api.read(JPEG, KEY, model), { outcome: 'read', raw: READING });
      const body = JSON.parse(String(calls[0]?.init.body));
      assert.equal(body.model, model);
      assert.equal(body.output_config.effort, 'low');
      assert.equal(body.output_config.format.type, 'json_schema');
      for (const field of ['thinking', 'temperature', 'top_p', 'top_k']) assert.ok(!(field in body), field);
    }
  });

  it('skips a thinking block before the answer', async () => {
    const { api } = fake(message([{ type: 'thinking', thinking: 'hmm' }, { type: 'text', text: JSON.stringify(READING) }]));
    assert.deepEqual(await api.read(JPEG, KEY, MODEL), { outcome: 'read', raw: READING });
  });

  it('is not read when Claude refuses, runs out of room, or says nothing usable', async () => {
    const text = [{ type: 'text', text: JSON.stringify(READING) }];
    assert.deepEqual(await fake(message([], 'refusal')).api.read(JPEG, KEY, MODEL), { outcome: 'not-read', why: 'refusal' });
    assert.deepEqual(await fake(message(text, 'max_tokens')).api.read(JPEG, KEY, MODEL), { outcome: 'not-read', why: 'max_tokens' });
    assert.deepEqual(await fake(message([{ type: 'thinking', thinking: 'x' }])).api.read(JPEG, KEY, MODEL), { outcome: 'not-read', why: 'no-text' });
    assert.deepEqual(await fake(message([{ type: 'text', text: 'not json' }])).api.read(JPEG, KEY, MODEL), { outcome: 'not-read', why: 'no-text' });
  });

  it('rejects with the status when Anthropic refuses the key or is busy, using its own words', async () => {
    await assert.rejects(fake(failure(401, 'invalid x-api-key')).api.read(JPEG, KEY, MODEL), (e) => e instanceof SourceUnavailable && e.status === 401 && e.message === 'invalid x-api-key');
    await assert.rejects(fake(failure(500, 'Internal error')).api.read(JPEG, KEY, MODEL), (e) => e instanceof SourceUnavailable && e.status === 500);
    await assert.rejects(fake(failure(529, 'Overloaded')).api.read(JPEG, KEY, MODEL), (e) => e instanceof SourceUnavailable && e.status === 529 && e.message === 'Overloaded');
    await assert.rejects(fake(new Response('<html>', { status: 502, statusText: 'Bad Gateway' })).api.read(JPEG, KEY, MODEL), (e) => e instanceof SourceUnavailable && e.message === 'Bad Gateway');
  });

  it('rejects when it cannot be reached, and never retries', async () => {
    const down = fake(new Error('getaddrinfo ENOTFOUND api.anthropic.com'), message([]));
    await assert.rejects(down.api.read(JPEG, KEY, MODEL), (e) => e instanceof SourceUnavailable && e.message === "Couldn't reach Claude: getaddrinfo ENOTFOUND api.anthropic.com" && e.status === null);
    assert.equal(down.calls.length, 1);
  });
});

describe("checking Anthropic's API key", () => {
  it('lists one model with the key, which is free', async () => {
    const { calls, api } = fake(new Response('{"data":[]}', { status: 200 }));
    assert.deepEqual(await api.check(KEY), { outcome: 'accepted' });
    assert.equal(calls[0]?.url, 'https://api.anthropic.com/v1/models?limit=1');
    assert.equal((calls[0]?.init.headers as Record<string, string>)['x-api-key'], KEY);
  });

  it('refuses a key Anthropic does not know, and fails when it cannot say', async () => {
    assert.deepEqual(await fake(failure(401, 'invalid x-api-key')).api.check(KEY), { outcome: 'refused' });
    assert.deepEqual(await fake(failure(403, 'forbidden')).api.check(KEY), { outcome: 'refused' });
    assert.deepEqual(await fake(failure(500, 'oops')).api.check(KEY), { outcome: 'failed', message: 'Anthropic answered 500' });
    assert.deepEqual(await fake(new Error('timed out')).api.check(KEY), { outcome: 'failed', message: "Couldn't reach Anthropic: timed out" });
  });
});
