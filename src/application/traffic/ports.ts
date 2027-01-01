// The server's monthly traffic limit. It's counted on the server by Boards' deploy/ops and managed
// in Boards (Project settings → Traffic); the binder only reads where things stand.

/** What the counter last wrote down. */
export interface TrafficUsage {
  /** "2027-01", in US Pacific time. */
  readonly month: string;
  readonly usedBytes: number;
  readonly limitBytes: number;
  /** The limit is reached: only signed-in administrators are let in. */
  readonly over: boolean;
  readonly checkedAt: string;
}

export interface TrafficMonitor {
  /** Null on a server that isn't counting. */
  usage(): TrafficUsage | null;
  /** Whether only signed-in administrators are let in. */
  closed(): boolean;
  /** Called each time the server goes from open to closed; returns the function that stops listening. */
  onClosed(listener: () => void): () => void;
}
