import type { IncomingMessage } from 'node:http';
import { readCookie } from '../http/cookies.ts';
import { SESSION_COOKIE } from './routes.ts';

/** What a request says about who sent it: the session cookie and the Bearer token. */
export const credentialsOf = (req: IncomingMessage): { readonly sessionToken: string | undefined; readonly bearer: string | undefined } => ({
  sessionToken: readCookie(req, SESSION_COOKIE),
  bearer: /^Bearer\s+(\S+)$/i.exec(req.headers.authorization ?? '')?.[1],
});
