import type { AnthropicAccount, TokenCheck } from '#application/admin/ports.ts';
import { type CardPhotoReader, type PhotoReadAnswer, SourceUnavailable } from '#application/catalog/ports.ts';
import type { Fetcher } from '../http/get.ts';

// Anthropic's Messages API (https://api.anthropic.com), asked with Node's own fetch: the official
// SDK would be a runtime dependency. It reads one photo of a card and answers in JSON, and the
// same class checks an API key when an administrator saves it (a free call that lists models).

const HOST = 'https://api.anthropic.com';
// API version 2026-10-21 (https://platform.claude.com/docs/en/api/migration-2026-10-21): it takes output_config.format
// for structured output and rejects temperature, top_p and top_k, so none is sent.
const VERSION = '2026-10-21';
const TIMEOUT_MS = 45_000;

const PROMPT =
  'This is a photo of one Pokémon trading card (it may show only the strip along its bottom edge). Report what is printed on it: name = the card\'s name as printed at the top; setCode = the set code printed near the bottom, beside the number (like MEW, SVI, SV2a), or empty; number = the collector number exactly as printed (like 199/165, TG10/TG30, SWSH050, 085), or empty; language = the language the card is printed in. Don\'t guess: leave a field empty if you can\'t read it.';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'setCode', 'number', 'language'],
  properties: {
    name: { type: 'string' },
    setCode: { type: 'string' },
    number: { type: 'string' },
    language: { type: 'string', enum: ['en', 'ja', 'other', 'unknown'] },
  },
} as const;

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** What Anthropic says went wrong, from its error answer ({ error: { message } }), or the status text. */
async function problemOf(res: Response): Promise<string> {
  try {
    const body: unknown = await res.json();
    const error = isRecord(body) ? body['error'] : undefined;
    const message = isRecord(error) ? error['message'] : undefined;
    if (typeof message === 'string' && message) return message;
  } catch {
    // Not JSON: the status will do.
  }
  return res.statusText || `status ${res.status}`;
}

export interface AnthropicOptions {
  /** The model that reads the cards (claude-sonnet-5-5 by default in main.ts). */
  readonly model: string;
  /** fetch, unless a test gives another. */
  readonly fetch?: Fetcher | undefined;
}

/** Claude reading card photos, and Anthropic checking API keys. */
export class AnthropicApi implements CardPhotoReader, AnthropicAccount {
  readonly #model: string;
  readonly #fetch: Fetcher;

  constructor(o: AnthropicOptions) {
    this.#model = o.model;
    this.#fetch = o.fetch ?? ((url, init) => globalThis.fetch(url, init));
  }

  #headers(key: string): Record<string, string> {
    return { 'x-api-key': key, 'anthropic-version': VERSION, 'content-type': 'application/json' };
  }

  async read(jpeg: Uint8Array, key: string): Promise<PhotoReadAnswer> {
    const body = {
      model: this.#model,
      max_tokens: 2000,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: Buffer.from(jpeg).toString('base64') } },
            { type: 'text', text: PROMPT },
          ],
        },
      ],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
    };
    let res: Response;
    try {
      res = await this.#fetch(`${HOST}/v1/messages`, { method: 'POST', headers: this.#headers(key), body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      throw new SourceUnavailable(`Couldn't reach Claude: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!res.ok) throw new SourceUnavailable(await problemOf(res), res.status);
    let answer: unknown;
    try {
      answer = await res.json();
    } catch {
      throw new SourceUnavailable("Claude's answer couldn't be read.", res.status);
    }
    if (!isRecord(answer)) return { outcome: 'not-read', why: 'no-text' };
    if (answer['stop_reason'] === 'refusal') return { outcome: 'not-read', why: 'refusal' };
    if (answer['stop_reason'] === 'max_tokens') return { outcome: 'not-read', why: 'max_tokens' };
    if (answer['stop_reason'] !== 'end_turn') return { outcome: 'not-read', why: 'no-text' };
    const raw: unknown = answer['content'];
    const content: readonly unknown[] = Array.isArray(raw) ? raw : [];
    // Thinking blocks may come first: the answer is the first text block.
    const block = content.find((b) => isRecord(b) && b['type'] === 'text');
    const text = isRecord(block) ? block['text'] : undefined;
    if (typeof text !== 'string') return { outcome: 'not-read', why: 'no-text' };
    try {
      return { outcome: 'read', raw: JSON.parse(text) };
    } catch {
      return { outcome: 'not-read', why: 'no-text' };
    }
  }

  async check(key: string): Promise<TokenCheck> {
    let res: Response;
    try {
      res = await this.#fetch(`${HOST}/v1/models?limit=1`, { headers: this.#headers(key), signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch (error) {
      return { outcome: 'failed', message: `Couldn't reach Anthropic: ${error instanceof Error ? error.message : String(error)}` };
    }
    await res.body?.cancel().catch(() => undefined);
    if (res.ok) return { outcome: 'accepted' };
    if (res.status === 401 || res.status === 403) return { outcome: 'refused' };
    return { outcome: 'failed', message: `Anthropic answered ${res.status}` };
  }
}
