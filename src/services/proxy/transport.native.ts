import { requireOptionalNativeModule } from 'expo';

import { disablePeerTransport, registerExclusiveTransport } from '@/services/network/exclusivity';

import {
  DEFAULT_PROXY_CONFIG,
  isProxyConfigReady,
  proxyRequest,
  validateProxyConfig,
  type ProxyConfig,
  type ProxyDraft,
  type ProxyModule,
  type ProxyRequest,
  type ProxyTestResult,
} from './request';

export {
  DEFAULT_PROXY_CONFIG,
  isProxyConfigReady,
  isProxyGlobalUrl,
  isProxyHost,
  parseProxyUrlInput,
  proxyHosts,
  validateProxyConfig,
  type ProxyConfig,
  type ProxyDraft,
  type ProxyScheme,
  type ProxyTestResult,
} from './request';

const bridge = requireOptionalNativeModule<ProxyModule>('V2PalProxy');
let enabledCache: boolean | undefined;
let configCache: ProxyConfig | undefined;

type ProxyStateListener = () => void;
const stateListeners = new Set<ProxyStateListener>();

function notifyStateListeners() {
  for (const listener of stateListeners) {
    listener();
  }
}

export function subscribeProxyState(listener: ProxyStateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export const proxyAvailable = !!bridge;
export const supportsHttpsProxy = bridge ? (bridge.supportsHttpsProxy?.() ?? true) : false;

export function getProxyConfig(): ProxyConfig {
  if (!bridge) return DEFAULT_PROXY_CONFIG;
  if (!configCache) {
    configCache = bridge.getConfig() ?? DEFAULT_PROXY_CONFIG;
  }
  return configCache;
}

export function proxyEnabled(): boolean {
  if (!bridge) return false;
  if (enabledCache === undefined) {
    enabledCache = bridge.enabled() ?? false;
  }
  return enabledCache;
}

function setProxyEnabledInternal(value: boolean) {
  if (!bridge) return;
  bridge.setEnabled(value);
  enabledCache = bridge.enabled();
  notifyStateListeners();
}

export function setProxyEnabled(value: boolean): { enabled: boolean; disabledEch: boolean } {
  if (!bridge) {
    return { enabled: false, disabledEch: false };
  }
  if (value) {
    const config = getProxyConfig();
    if (!isProxyConfigReady(config)) {
      throw new Error('请先填写并保存有效的代理主机和端口');
    }
    if (config.scheme === 'https' && !supportsHttpsProxy) {
      throw new Error('HTTPS 代理需要 iOS 17 及以上版本，请改用 HTTP 或 SOCKS5 代理');
    }
  }
  const disabledEch = value ? disablePeerTransport('proxy') : false;
  setProxyEnabledInternal(value);
  return { enabled: proxyEnabled(), disabledEch };
}

export function saveProxyConfig(draft: ProxyDraft): ProxyConfig {
  if (!bridge) {
    throw new Error('当前环境不支持代理配置');
  }
  const check = validateProxyConfig(draft);
  if (!check.valid || !check.normalized) {
    throw new Error(check.error ?? '代理配置格式无效');
  }
  if (check.normalized.scheme === 'https' && !supportsHttpsProxy) {
    throw new Error('HTTPS 代理需要 iOS 17 及以上版本，请改用 HTTP 或 SOCKS5 代理');
  }
  const { scheme, host, port, username, password, passwordMode } = check.normalized;
  configCache = bridge.setConfig(scheme, host, port, username, password, passwordMode);
  enabledCache = bridge.enabled();
  notifyStateListeners();
  return configCache;
}

export async function testProxyConnection(draft: ProxyDraft): Promise<ProxyTestResult> {
  if (!bridge) {
    return { ok: false, latencyMs: 0, status: 0, error: '当前环境不支持代理测试' };
  }
  const check = validateProxyConfig(draft);
  if (!check.valid || !check.normalized) {
    return { ok: false, latencyMs: 0, status: 0, error: check.error ?? '代理配置格式无效' };
  }
  if (check.normalized.scheme === 'https' && !supportsHttpsProxy) {
    return {
      ok: false,
      latencyMs: 0,
      status: 0,
      error: 'HTTPS 代理需要 iOS 17 及以上版本，请改用 HTTP 或 SOCKS5 代理',
    };
  }
  const { scheme, host, port, username, password, passwordMode } = check.normalized;
  return bridge.testConnection(scheme, host, port, username, password, passwordMode);
}

export function request(options: ProxyRequest) {
  return proxyRequest(proxyEnabled() ? bridge : null, options);
}

registerExclusiveTransport('proxy', {
  isEnabled: proxyEnabled,
  disable: () => setProxyEnabledInternal(false),
});
