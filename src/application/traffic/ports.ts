// The server's monthly traffic limit. It's counted on the server by Boards' deploy/ops and managed
// in Boards (Project settings → Traffic); the binder only reads where things stand.

export interface TrafficMonitor {
  /** Whether the limit is reached: only signed-in administrators are let in. Never on a server that isn't counting. */
  closed(): boolean;
  /** Called each time the server goes from open to closed; returns the function that stops listening. */
  onClosed(listener: () => void): () => void;
}
