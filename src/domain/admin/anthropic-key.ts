import { err, ok, type Result } from '#shared/result.ts';
import { expected, isRecord, textProblem } from './input.ts';
import type { InvalidSetting } from './settings.ts';

// The Anthropic API key (it starts with sk-ant-), from the Claude Console's API keys page. It's
// kept like PriceCharting's token: in a file of its own outside the data that's backed up, and
// nothing shows, logs or returns it, only whether one is saved and when.

const KEY = /^[A-Za-z0-9_-]{20,300}$/;
export const NOT_AN_ANTHROPIC_KEY = "That isn't an Anthropic API key: copy the key (it starts with sk-ant-) from the Claude Console's API keys page.";

/** The key from what an administrator sent ({ key }), spaces around it dropped. */
export function checkAnthropicKeyFormat(input: unknown): Result<string, InvalidSetting> {
  if (!isRecord(input)) return err({ code: 'INVALID_SETTING', message: expected('object', input) });
  const key = input['key'];
  const problem = textProblem(key);
  if (problem !== null || typeof key !== 'string') return err({ code: 'INVALID_SETTING', message: problem ?? NOT_AN_ANTHROPIC_KEY });
  const trimmed = key.trim();
  return KEY.test(trimmed) ? ok(trimmed) : err({ code: 'INVALID_SETTING', message: NOT_AN_ANTHROPIC_KEY });
}
