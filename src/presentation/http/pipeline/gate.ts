import type { Caller } from '#application/access.ts';
import { atLeast } from '#domain/accounts/role.ts';
import { accessFailure } from '../errors.ts';
import type { Failure } from '../respond.ts';

/**
 * Anyone may load these: the sign-in page and what it needs, and the guest page (whose API checks
 * for a signed-in guest itself).
 */
const PUBLIC = [/^\/login\.(html|js)$/, /^\/styles\.css$/, /^\/icon\.svg$/, /^\/fonts\//, /^\/api\/(health|auth\/(me|login|logout|password|setup))$/, /^\/guest\.(html|js)$/, /^\/(search|back)\.js$/, /^\/api\/guest\//];
const PAGES = new Set(['/', '/index.html', '/admin.html']);

export type GateDecision =
  | { readonly kind: 'pass' }
  /** A relative address, so the app works under a sub-path. */
  | { readonly kind: 'redirect'; readonly to: 'login.html' | './' }
  | { readonly kind: 'refused'; readonly failure: Failure };

const PASS: GateDecision = { kind: 'pass' };

/**
 * Signed-out visitors get the sign-in page; everything with data needs a session or token. Routes
 * match whatever the address's case ("/BLOB/…" is "/blob/…"), so the checks do too.
 */
export function gate(method: string, path: string, caller: Caller | null): GateDecision {
  const at = path.toLowerCase();
  if (PUBLIC.some((p) => p.test(at))) return PASS;
  if (PAGES.has(at) && method === 'GET') {
    if (!caller) return { kind: 'redirect', to: 'login.html' };
    if (at === '/admin.html' && !atLeast(caller.role, 'admin')) return { kind: 'redirect', to: './' };
    return PASS;
  }
  if ((at.startsWith('/api/') || at.startsWith('/blob/')) && !caller) return { kind: 'refused', failure: accessFailure({ code: 'SIGN_IN_REQUIRED' }) };
  return PASS;
}
