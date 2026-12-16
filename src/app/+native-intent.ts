import { handlePhantomCallbackUrl, isPhantomCallbackUrl } from '@/services/solana/phantom';

export function redirectSystemPath({
  path,
  initial,
}: {
  path: string;
  initial: boolean;
}): string | null {
  try {
    if (isPhantomCallbackUrl(path)) {
      handlePhantomCallbackUrl(path);
      return initial ? '/web-signin' : null;
    }
  } catch {
    // Never throw inside +native-intent; fall through to default path handling
  }

  return path;
}
