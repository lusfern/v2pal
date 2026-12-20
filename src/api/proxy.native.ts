import * as transport from '@/services/proxy/transport.native';

export const proxyAvailable = transport.proxyAvailable;
export function activeProxy() {
  return transport.proxyEnabled() ? transport : null;
}
export function getProxyConfigSummary() {
  return transport.getProxyConfig();
}
export function subscribeProxyState(listener: () => void): () => void {
  return transport.subscribeProxyState(listener);
}
