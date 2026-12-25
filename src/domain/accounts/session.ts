import type { Person } from './person.ts';
import type { SignInSettings } from './settings.ts';

// A signed-in browser. Its cookie holds a random token; only the token's hash is kept.

export const DAY_MS = 86_400_000;
/** Kept of a browser's description. */
export const MAX_AGENT = 200;

/** Times are milliseconds since the epoch. */
export interface Session {
  readonly id: string;
  /** The hash of the cookie's token. */
  readonly hash: string;
  readonly userId: string;
  /** The person's credential revision when it started. */
  readonly credentialRevision: number;
  readonly createdAt: number;
  readonly lastSeen: number;
  readonly ip: string;
  readonly agent: string;
}

/**
 * Started with the password and account as they are now: it stops counting when they change, even
 * if ending it then didn't get saved. At revision 0 (files from before revisions) the session must
 * also not be older than the password, or sessions refused until now would come back.
 */
export const matchesCredentials = (session: Session, person: Pick<Person, 'credentialRevision' | 'passwordSetAt'>): boolean =>
  session.credentialRevision === person.credentialRevision && (session.credentialRevision > 0 || person.passwordSetAt === null || session.createdAt >= Date.parse(person.passwordSetAt));

/** Still within the idle time and the maximum age. */
export function isSessionLive(session: Session, settings: SignInSettings, now: Date): boolean {
  const at = now.getTime();
  return at - session.lastSeen < settings.sessionIdleHours * 3_600_000 && at - session.createdAt < settings.sessionMaxDays * DAY_MS;
}
