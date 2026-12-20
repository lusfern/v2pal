import * as transport from '@/services/ech/transport.native';

export const echAvailable = transport.echAvailable;
export function activeEch() {
  return transport.echEnabled() ? transport : null;
}
export function subscribeEchState(listener: () => void): () => void {
  return transport.subscribeEchState(listener);
}
