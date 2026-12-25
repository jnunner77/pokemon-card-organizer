/** Changes to the ledger, for open pages: each is sent as it is. */
export interface LiveLedgerEvents {
  /** Call `listener` with each change; returns the function that stops it. */
  subscribe(listener: (event: object) => void): () => void;
}
