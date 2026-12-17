export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  if (!path || !path.toLowerCase().includes('solana-callback/')) {
    return path;
  }

  try {
    const {
      isPhantomCallbackUrl,
      handlePhantomCallbackUrl,
      // eslint-disable-next-line @typescript-eslint/no-require-imports
    } = require('@/services/solana/phantom') as typeof import('@/services/solana/phantom');
    if (isPhantomCallbackUrl(path)) {
      handlePhantomCallbackUrl(path);
      return initial ? '/web-signin' : null;
    }
  } catch {
    // Never throw inside +native-intent; fall through to default path handling
  }

  return path;
}
