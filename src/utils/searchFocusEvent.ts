const listeners = new Set<() => void>();
let hasPendingSearchFocus = false;

/**
 * Android and iOS < 26 do not natively auto-focus `UISearchBar` when tapping the
 * `role="search"` tab (iOS 26+ handles this via system `UISearchTab`).
 */
export function shouldManualFocusSearchBar(
  os: string,
  version?: string | number,
): boolean {
  if (os === 'android') return true;
  if (os === 'ios') {
    const major = Number.parseInt(String(version ?? ''), 10);
    return Number.isFinite(major) && major < 26;
  }
  return false;
}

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
