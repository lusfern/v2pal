const listeners = new Set<() => void>();
const tabSelectListeners = new Set<(tabKey: string) => void>();
let pendingHomeTabKey: string | null = null;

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

export function emitHomeTabSelect(tabKey: string): void {
  if (tabSelectListeners.size === 0) {
    pendingHomeTabKey = tabKey;
    return;
  }
  pendingHomeTabKey = null;
  for (const listener of tabSelectListeners) {
    listener(tabKey);
  }
}

export function subscribeHomeTabSelect(listener: (tabKey: string) => void): () => void {
  tabSelectListeners.add(listener);
  if (pendingHomeTabKey !== null) {
    const queued = pendingHomeTabKey;
    pendingHomeTabKey = null;
    listener(queued);
  }
  return () => {
    tabSelectListeners.delete(listener);
  };
}
