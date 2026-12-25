const listeners = new Set<() => void>();
let hasPendingSearchFocus = false;

export function emitSearchFocusRequest(): void {
  if (listeners.size === 0) {
    hasPendingSearchFocus = true;
    return;
  }
  hasPendingSearchFocus = false;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeSearchFocusRequest(listener: () => void): () => void {
  listeners.add(listener);
  if (hasPendingSearchFocus) {
    hasPendingSearchFocus = false;
    listener();
  }
  return () => {
    listeners.delete(listener);
  };
}
