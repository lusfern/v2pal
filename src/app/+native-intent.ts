function isV2exLinkCandidate(path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed) return false;
  return (
    /^https?:\/\//i.test(trimmed) ||
    /^v2pal:\/\/open(?:\/|\?|$)/i.test(trimmed) ||
    /^\/?open(?:\?|$)/i.test(trimmed)
  );
}

export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  if (!path) {
    return path;
  }

  if (path.toLowerCase().includes('solana-callback/')) {
    try {
      const {
        isPhantomCallbackUrl,
        handlePhantomCallbackUrl,
        // eslint-disable-next-line @typescript-eslint/no-require-imports
      } = require('@/services/solana/phantom') as typeof import('@/services/solana/phantom');
      if (isPhantomCallbackUrl(path)) {
        handlePhantomCallbackUrl(path);
        return initial ? '/' : null;
      }
    } catch {
      // Never throw inside +native-intent; fall through to default path handling
    }
    return path;
  }

  if (isV2exLinkCandidate(path)) {
    try {
      const {
        resolveV2exDeepLink,
        // eslint-disable-next-line @typescript-eslint/no-require-imports
      } = require('@/utils/v2exDeepLink') as typeof import('@/utils/v2exDeepLink');
      const resolved = resolveV2exDeepLink(path);
      if (resolved) {
        if (resolved.kind === 'world') {
          const {
            openWorld,
            // eslint-disable-next-line @typescript-eslint/no-require-imports
          } = require('@/services/world/state') as typeof import('@/services/world/state');
          openWorld();
          return initial ? '/' : null;
        }
        return resolved.route;
      }
    } catch {
      // Never throw inside +native-intent; fall through to default path handling
    }
  }

  return path;
}
