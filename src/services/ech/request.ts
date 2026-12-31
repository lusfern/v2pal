export const echHosts = [
  'www.v2ex.com',
  'edge.v2ex.com',
  'cdn.v2ex.com',
  'i.v2ex.co',
  'i.v2ex.com',
];
const hosts = new Set(echHosts);

export interface EchRequest {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body?: string;
  withCredentials?: boolean;
  responseType?: 'text' | 'blob';
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface EchResult {
  status: number;
  url: string;
  headers: Record<string, string>;
  data: string;
}

export interface Candidate {
  ip: string;
  latency: number;
}

export interface EchCache {
  fetched: number;
  expires: number;
  until: number;
  local: boolean;
  saved: boolean;
  failed: boolean;
  source?: 'feed' | 'retry' | 'doh';
  rankedAt?: number;
}

export function cacheState(cache: EchCache, connected: boolean, now = Date.now()) {
  if (now < cache.fetched || now >= cache.until) {
    if (connected && (cache.source === 'retry' || cache.source === 'doh')) {
      return '备用配置运行中';
    }
    return '已失效，请更新配置';
  }
  if (now < cache.expires) {
    if (cache.source === 'retry') return '有效（握手已自愈）';
    if (cache.source === 'doh') return '有效（备用 DoH）';
    return '有效';
  }
  if (connected && cache.failed) return '已过期，握手验证通过';
  return '已过期，等待更新';
}

export interface EchNode {
  cache?: EchCache;
  nodes?: Candidate[];
  manual?: boolean;
  total?: number;
  ip?: string;
  latency?: number;
}

export const BUILT_IN_ECH_ROUTES_URL = (process.env.EXPO_PUBLIC_ECH_ROUTES_URL ?? '').trim();

export function validateEchRoutesUrl(raw: string): {
  valid: boolean;
  normalized: string;
  error?: string;
} {
  const normalized = raw.trim();
  if (!normalized) {
    return { valid: true, normalized: '' };
  }
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { valid: false, normalized, error: '请输入有效的 HTTPS 地址' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, normalized, error: '仅支持 https:// 开头的路由地址' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, normalized, error: '路由地址不能包含账号或密码' };
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host === '127.0.0.1' || host === '[::1]') {
    return { valid: false, normalized, error: '不支持本地回环地址' };
  }
  return { valid: true, normalized: parsed.toString() };
}

export function resolveEchRoutesUrl(
  customUrl: string,
  builtInUrl = BUILT_IN_ECH_ROUTES_URL,
  useCustom = true,
): string {
  if (useCustom) {
    return customUrl.trim();
  }
  return builtInUrl.trim();
}

export interface EchModule {
  enabled(): boolean;
  setEnabled(value: boolean): void;
  getFeedUrl?(): string;
  setFeedUrl?(url: string): void;
  clearCache?(): Promise<EchNode>;
  selectNode?(ip: string): Promise<EchNode>;
  status(refresh: boolean, reselect: boolean): Promise<EchNode>;
  request(
    id: string,
    url: string,
    method: string,
    headers: Record<string, string>,
    body: string | null,
    credentials: boolean,
    binary: boolean,
  ): Promise<EchResult>;
  cancel(id: string): void;
}

export function isEchHost(url: string) {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      !parsed.port &&
      !parsed.username &&
      !parsed.password &&
      hosts.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

let sequence = 0;

export function echRequest(
  native: EchModule | null,
  options: EchRequest,
): Promise<EchResult> | null {
  if (!native || !isEchHost(options.url)) return null;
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
    if (timeoutMs) timer = setTimeout(() => cancel(new Error('ECH 请求超时')), timeoutMs);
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

export interface TraceResult {
  host: string;
  state: 'encrypted' | 'plaintext' | 'unknown' | 'failed';
  details?: string;
}

export function parseTrace(host: string, result: EchResult): TraceResult {
  if (result.status !== 200 || result.url !== `https://${host}/cdn-cgi/trace`) {
    return { host, state: 'failed', details: `HTTP ${result.status}` };
  }
  // The trace contains personal information (e.g. client IP). Keep only connection metadata.
  const fields = new Map<string, string>();
  for (const line of result.data.split(/\r?\n/)) {
    const match = /^(h|sni|tls|http|colo)=([A-Za-z0-9./_-]{1,64})$/.exec(line);
    if (match) fields.set(match[1], match[2]);
  }
  const sni = fields.get('sni');
  if (fields.get('h') !== host || (sni !== 'encrypted' && sni !== 'plaintext')) {
    return { host, state: 'unknown' };
  }
  return {
    host,
    state: sni,
    details: [fields.get('tls'), fields.get('http')?.toUpperCase(), fields.get('colo')]
      .filter(Boolean)
      .join(' · '),
  };
}

export async function checkEch(
  send: (options: EchRequest) => Promise<EchResult> | null,
  signal: AbortSignal,
  progress: (results: TraceResult[]) => void,
) {
  const results: TraceResult[] = [];
  for (const host of echHosts) {
    if (signal.aborted) return;
    let result: TraceResult;
    try {
      const response = await send({
        url: `https://${host}/cdn-cgi/trace`,
        headers: { 'Cache-Control': 'no-cache', 'User-Agent': 'V2Pal/1.0' },
        withCredentials: false,
        timeoutMs: 12000,
        signal,
      });
      result = response ? parseTrace(host, response) : { host, state: 'failed' };
    } catch {
      result = { host, state: 'failed' };
    }
    if (signal.aborted) return;
    results.push(result);
    progress([...results]);
  }
}
