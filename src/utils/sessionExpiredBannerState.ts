let dismissedSessionKey: string | null = null;
const dismissListeners = new Set<() => void>();

function emitDismissStateChange(): void {
  for (const listener of dismissListeners) {
    listener();
  }
}

export function buildSessionExpiredDismissKey(
  session: { username?: string; loggedInAt?: number } | null | undefined,
): string | null {
  const username = typeof session?.username === 'string' ? session.username.trim() : '';
  if (!username) return null;
  return `${username.toLowerCase()}:${session?.loggedInAt ?? 0}`;
}

export function dismissSessionExpiredBanner(key: string): void {
  if (!key || dismissedSessionKey === key) return;
  dismissedSessionKey = key;
  emitDismissStateChange();
}

export function clearDismissedSessionExpiredBanner(): void {
  if (dismissedSessionKey === null) return;
  dismissedSessionKey = null;
  emitDismissStateChange();
}

export function isSessionExpiredBannerDismissed(key: string | null): boolean {
  return Boolean(key && dismissedSessionKey === key);
}

export function getDismissedSessionExpiredBannerSnapshot(): string | null {
  return dismissedSessionKey;
}

export function subscribeDismissedSessionExpiredBanner(listener: () => void): () => void {
  dismissListeners.add(listener);
  return () => {
    dismissListeners.delete(listener);
  };
}

export function resetSessionExpiredBannerForTests(): void {
  dismissedSessionKey = null;
  dismissListeners.clear();
}
