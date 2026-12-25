// The rate limits as the suites from before the layers called them: a refusal is thrown as an
// HttpError instead of returned. The limits themselves are the real ones.
import { type Refusal, Security as Limits } from '../../../src/presentation/http/pipeline/security.ts';

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter: number | undefined;

  constructor(refusal: Refusal) {
    super(refusal.message);
    this.status = refusal.status;
    this.code = refusal.code;
    this.retryAfter = refusal.retryAfter;
  }
}

/** What openStream used to read of a request and its response. */
export interface Request {
  readonly ip: string;
}
export interface Response {
  readonly locals: { readonly user?: { readonly id: string }; readonly unlimited?: boolean };
}

type Asker = Parameters<Limits['openStream']>[0];

/** openStream(req, res) returns the release function or throws; the request pipeline's own calls pass through. */
export class Security extends Limits {
  override openStream(asker: Asker, guestId?: string): ReturnType<Limits['openStream']>;
  override openStream(req: Request, res: Response): () => void;
  override openStream(from: Asker | Request, to?: string | Response) {
    if (typeof to !== 'object') return super.openStream(from as Asker, to);
    const r = super.openStream({ ip: from.ip, userId: to.locals.user?.id, unlimited: to.locals.unlimited === true });
    if ('refused' in r) throw new HttpError(r.refused);
    return r.release;
  }
}

/** check() throws a refusal. Only for calling it directly: the pipeline reads what it returns. */
export class ThrowingSecurity extends Limits {
  override check(...args: Parameters<Limits['check']>): null {
    const refusal = super.check(...args);
    if (refusal) throw new HttpError(refusal);
    return null;
  }
}
