export const proxyHosts = [
  'www.v2ex.com',
  'edge.v2ex.com',
  'cdn.v2ex.com',
  'i.v2ex.co',
  'i.v2ex.com',
] as const;

const allowedHosts = new Set<string>(proxyHosts);

export type ProxyScheme = 'http' | 'https' | 'socks5';
export type ProxyPasswordMode = 'keep' | 'set' | 'clear';

export interface ProxyConfig {
  scheme: ProxyScheme;
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
}

export interface ProxyDraft {
  scheme: ProxyScheme;
  host: string;
  port: string | number;
  username?: string;
  password?: string;
  passwordMode?: ProxyPasswordMode;
}

export interface NormalizedProxyDraft {
  scheme: ProxyScheme;
  host: string;
  port: number;
  username: string;
  password: string | null;
  passwordMode: ProxyPasswordMode;
}

export interface ProxyRequest {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body?: string;
  withCredentials?: boolean;
  responseType?: 'text' | 'blob';
  timeoutMs?: number;
  signal?: AbortSignal;
  allowAnyHost?: boolean;
}

export interface ProxyResult {
  status: number;
  url: string;
  headers: Record<string, string>;
  data: string;
}

export interface ProxyTestResult {
  ok: boolean;
  latencyMs: number;
  status: number;
  error?: string;
}

export interface ProxyModule {
  enabled(): boolean;
  supportsHttpsProxy?(): boolean;
  getConfig(): ProxyConfig;
  setEnabled(value: boolean): void;
  setConfig(
    scheme: ProxyScheme,
    host: string,
    port: number,
    username: string,
    password: string | null,
    passwordMode: ProxyPasswordMode,
  ): ProxyConfig;
  request(
    id: string,
    url: string,
    method: string,
    headers: Record<string, string>,
    body: string | null,
    credentials: boolean,
    binary: boolean,
  ): Promise<ProxyResult>;
  cancel(id: string): void;
  testConnection(
    scheme: ProxyScheme,
    host: string,
    port: number,
    username: string,
    password: string | null,
    passwordMode: ProxyPasswordMode,
  ): Promise<ProxyTestResult>;
}

export const DEFAULT_PROXY_CONFIG: ProxyConfig = {
  scheme: 'http',
  host: '',
  port: 0,
  username: '',
  hasPassword: false,
};

export function isProxyHost(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      allowedHosts.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function isProxyGlobalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function isValidProxyScheme(raw: string): raw is ProxyScheme {
  return raw === 'http' || raw === 'https' || raw === 'socks5';
}

export function isProxyConfigReady(config: Pick<ProxyConfig, 'host' | 'port'>): boolean {
  return Boolean(config.host.trim()) && Number.isInteger(config.port) && config.port >= 1 && config.port <= 65535;
}

export function validateProxyConfig(draft: ProxyDraft): {
  valid: boolean;
  normalized?: NormalizedProxyDraft;
  error?: string;
} {
  if (!isValidProxyScheme(draft.scheme)) {
    return { valid: false, error: '请选择 HTTP、HTTPS 或 SOCKS5 协议' };
  }

  const rawHost = draft.host.trim();
  if (!rawHost) {
    return { valid: false, error: '请输入代理主机地址（域名或 IP）' };
  }
  if (/[\s/?#@]/.test(rawHost) || rawHost.includes('://')) {
    return { valid: false, error: '主机地址不能包含协议前缀、路径或空格' };
  }
  if (rawHost.length > 253) {
    return { valid: false, error: '主机地址过长' };
  }
  const hostWithoutBrackets =
    rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  if (!hostWithoutBrackets) {
    return { valid: false, error: '主机地址格式无效' };
  }
  const hasColon = hostWithoutBrackets.includes(':');
  if (hasColon && !/^[0-9a-fA-F:.]+$/.test(hostWithoutBrackets)) {
    return { valid: false, error: 'IPv6 地址格式无效' };
  }
  if (!hasColon && !/^[A-Za-z0-9.-]+$/.test(hostWithoutBrackets)) {
    return { valid: false, error: '主机地址包含无效字符' };
  }

  const portStr = typeof draft.port === 'number' ? String(draft.port) : draft.port.trim();
  if (!/^\d{1,5}$/.test(portStr)) {
    return { valid: false, error: '请输入 1 到 65535 之间的有效端口' };
  }
  const port = Number(portStr);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { valid: false, error: '端口必须在 1 到 65535 之间' };
  }

  const username = (draft.username ?? '').trim();
  if (username.length > 255) {
    return { valid: false, error: '用户名过长' };
  }

  const passwordMode: ProxyPasswordMode = draft.passwordMode ?? (draft.password !== undefined ? 'set' : 'keep');
  const password = passwordMode === 'set' ? (draft.password ?? '') : null;
  if (password && password.length > 255) {
    return { valid: false, error: '密码过长' };
  }

  return {
    valid: true,
    normalized: {
      scheme: draft.scheme,
      host: hasColon ? `[${hostWithoutBrackets}]` : hostWithoutBrackets,
      port,
      username,
      password,
      passwordMode,
    },
  };
}

export interface ParsedProxyUrl {
  scheme: ProxyScheme;
  host: string;
  port: number;
  username: string;
  password?: string;
}

/**
 * Parses common proxy URI formats such as:
 * - http://127.0.0.1:7890
 * - https://user:pass@proxy.example.com:8443
 * - socks5://user:pass@[::1]:1080
 * - 192.168.1.2:7890 (defaults to http)
 */
export function parseProxyUrlInput(raw: string): {
  ok: boolean;
  parsed?: ParsedProxyUrl;
  error?: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: '剪贴板或输入内容为空' };
  }

  let candidate = trimmed;
  let explicitScheme: ProxyScheme = 'http';
  const schemeMatch = /^([a-zA-Z0-9+.-]+):\/\//.exec(trimmed);
  if (schemeMatch) {
    const proto = schemeMatch[1].toLowerCase();
    if (proto === 'http' || proto === 'https') {
      explicitScheme = proto;
    } else if (proto === 'socks5' || proto === 'socks5h' || proto === 'socks') {
      explicitScheme = 'socks5';
      candidate = `http://${trimmed.slice(schemeMatch[0].length)}`;
    } else {
      return { ok: false, error: `不支持的代理协议：${proto}` };
    }
  } else {
    candidate = `http://${trimmed}`;
  }

  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return { ok: false, error: '无法解析代理地址，请检查格式' };
  }

  const host = url.hostname;
  if (!host) {
    return { ok: false, error: '代理地址缺少主机名' };
  }

  const port = url.port
    ? Number(url.port)
    : explicitScheme === 'https'
      ? 443
      : explicitScheme === 'socks5'
        ? 1080
        : 80;

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: '代理端口无效' };
  }

  const username = url.username ? decodeURIComponent(url.username) : '';
  const password = url.password ? decodeURIComponent(url.password) : undefined;

  return {
    ok: true,
    parsed: {
      scheme: explicitScheme,
      host,
      port,
      username,
      password,
    },
  };
}

let sequence = 0;

export function proxyRequest(
  native: ProxyModule | null,
  options: ProxyRequest,
): Promise<ProxyResult> | null {
  const allowed = options.allowAnyHost
    ? isProxyGlobalUrl(options.url)
    : isProxyHost(options.url);
  if (!native || !allowed) return null;
  const id = String(++sequence);
  const { signal, timeoutMs, method = 'GET', headers, body, withCredentials = true } = options;
  return new Promise((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    const cancel = (error: Error) => {
      cleanup();
      reject(error);
      native.cancel(id);
    };
    const abort = () => cancel(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    if (signal?.aborted) return abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (timeoutMs) timer = setTimeout(() => cancel(new Error('代理请求超时')), timeoutMs);
    native
      .request(
        id,
        options.url,
        method,
        headers,
        body ?? null,
        withCredentials,
        options.responseType === 'blob',
      )
      .then(resolve, reject)
      .finally(cleanup);
  });
}
