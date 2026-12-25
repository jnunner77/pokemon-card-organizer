import type { ServerLog } from '../logging.ts';
import type { AddressBlocks } from './ports.ts';

/** Administration → Security: unblock an address. */
export class UnblockAddress {
  readonly #blocks: AddressBlocks | null;
  readonly #log: ServerLog;

  /** `blocks` is null on a server without rate limits. */
  constructor(deps: { readonly blocks: AddressBlocks | null; readonly log: ServerLog }) {
    this.#blocks = deps.blocks;
    this.#log = deps.log;
  }

  execute({ actor, ip }: { readonly actor: string; readonly ip: string }): { readonly unblocked: boolean } {
    const unblocked = this.#blocks?.unban(ip) ?? false;
    this.#log.info('admin', `${actor} unblocked ${ip}`);
    return { unblocked };
  }
}
