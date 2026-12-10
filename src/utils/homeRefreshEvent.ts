const listeners = new Set<() => void>();

export function emitHomeTabRefresh(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeHomeTabRefresh(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
