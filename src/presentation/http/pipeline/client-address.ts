import type { IncomingMessage } from 'node:http';

// Who a request really comes from, and whether it arrived over HTTPS, when the server runs behind
// reverse proxies. The same rules as Express's "trust proxy": walk X-Forwarded-For back from the
// connection, past every proxy that is trusted, to the first address that isn't.

/** Unset or false: no proxy. true: trust every hop. A number: trust that many hops. */
export type TrustProxy = boolean | number | undefined;

/** Whether the address at hop `i` (0 is the connection itself) is a proxy to trust. */
const trusted = (setting: TrustProxy, hop: number): boolean => (typeof setting === 'number' ? hop < setting : setting === true);

function header(req: IncomingMessage, name: string): string {
  const value = req.headers[name];
  return Array.isArray(value) ? value.join(',') : (value ?? '');
}

export interface ClientAddress {
  readonly ip: string;
  /** The request reached the server (or the first trusted proxy) over HTTPS. */
  readonly secure: boolean;
}

export function clientAddress(req: IncomingMessage, setting: TrustProxy): ClientAddress {
  const socketAddress = req.socket.remoteAddress ?? 'unknown';
  // From the connection outwards: the socket, then X-Forwarded-For right to left.
  const forwarded = header(req, 'x-forwarded-for')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .reverse();
  const hops = [socketAddress, ...forwarded];
  const at = hops.findIndex((_hop, i) => i === hops.length - 1 || !trusted(setting, i));
  const encrypted = 'encrypted' in req.socket && req.socket.encrypted === true;
  const proto = header(req, 'x-forwarded-proto').split(',')[0]?.trim();
  const secure = trusted(setting, 0) && proto ? proto === 'https' : encrypted;
  return { ip: hops[at] ?? socketAddress, secure };
}
