// Web and non-native test environments never load the optional native bridge.
import type * as transport from '@/services/proxy/transport.native';
import type { ProxyConfig } from '@/services/proxy/request';

const EMPTY_PROXY_CONFIG: ProxyConfig = {
  scheme: 'http',
  host: '',
  port: 0,
  username: '',
  hasPassword: false,
};

export const proxyAvailable = false;
export function activeProxy(): typeof transport | null {
  return null;
}
export function getProxyConfigSummary(): ProxyConfig {
  return EMPTY_PROXY_CONFIG;
}
export function subscribeProxyState(_listener: () => void): () => void {
  return () => {};
}
