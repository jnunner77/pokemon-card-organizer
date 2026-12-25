import type { RunScope } from '#domain/pricing/run.ts';
import { err, ok, type Result } from '#shared/result.ts';

const isScope = (v: unknown): v is RunScope => v === 'all' || v === 'prices' || v === 'pictures';

/** What to update (POST /pricing/run): { scope?, force? } and nothing else; no body is everything. */
export function runRequestFrom(body: unknown): Result<{ readonly scope: RunScope; readonly force: boolean }, { readonly code: 'INVALID_RUN_REQUEST' }> {
  const sent = body ?? {};
  const invalid = err({ code: 'INVALID_RUN_REQUEST' } as const);
  if (typeof sent !== 'object' || Array.isArray(sent) || Object.keys(sent).some((k) => k !== 'scope' && k !== 'force')) return invalid;
  const scope = 'scope' in sent ? sent.scope : undefined;
  const force = 'force' in sent ? sent.force : undefined;
  if (scope !== undefined && !isScope(scope)) return invalid;
  if (force !== undefined && typeof force !== 'boolean') return invalid;
  return ok({ scope: scope ?? 'all', force: force ?? false });
}
