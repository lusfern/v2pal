// Web and non-native test environments never load the optional native bridge.
import type * as transport from '@/services/ech/transport.native';

export const echAvailable = false;
export function activeEch(): typeof transport | null {
  return null;
}
export function subscribeEchState(_listener: () => void): () => void {
  return () => {};
}
