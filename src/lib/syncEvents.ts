export type DataChangeEvent = {
  /** True for local writes that should be uploaded automatically. */
  push: boolean;
};

type Listener = (event: DataChangeEvent) => void;

const listeners = new Set<Listener>();

/**
 * Notifies UI screens (and the sync provider) after a committed local or
 * remote data change. This is only an in-process signal; durable work lives in
 * the SQLite outbox.
 */
export function notifyDataChanged(event: DataChangeEvent = { push: true }): void {
  for (const listener of [...listeners]) {
    try {
      listener(event);
    } catch {
      // A listener must never break a committed write.
    }
  }
}

export function subscribeDataChanged(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
