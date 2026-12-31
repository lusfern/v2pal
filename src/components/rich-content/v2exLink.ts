export type V2exInternalTarget =
  | { type: 'topic'; topicId: string; replyId?: number; page?: number }
  | { type: 'node'; name: string }
  | { type: 'tag'; name: string }
  | { type: 'member'; username: string }
  | { type: 'world' };

function safeDecodeURIComponent(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function isV2exHost(host: string): boolean {
  const lower = host.toLowerCase();
  return (
    lower === 'v2ex.com' ||
    lower.endsWith('.v2ex.com') ||
    lower === 'v2ex.co' ||
    lower.endsWith('.v2ex.co')
  );
}

function parsePositiveInt(raw?: string): number | undefined {
  if (!raw) return undefined;
  const num = Number(raw);
  return Number.isSafeInteger(num) && num > 0 ? num : undefined;
}

function splitPathSearchHash(raw: string): { pathname: string; search: string; hash: string } {
  const hashIdx = raw.indexOf('#');
  const hash = hashIdx >= 0 ? raw.slice(hashIdx) : '';
  const beforeHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const searchIdx = beforeHash.indexOf('?');
  const search = searchIdx >= 0 ? beforeHash.slice(searchIdx) : '';
  const pathname = searchIdx >= 0 ? beforeHash.slice(0, searchIdx) : beforeHash;
  return { pathname, search, hash };
}

function extractFallbackSearchAndHash(raw: string): { search: string; hash: string } {
  const hashIdx = raw.indexOf('#');
  const hash = hashIdx >= 0 ? raw.slice(hashIdx) : '';
  const beforeHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIdx = beforeHash.indexOf('?');
  const search = qIdx >= 0 ? beforeHash.slice(qIdx) : '';
  return { search, hash };
}

export function parseV2exInternalLink(rawUrl: string): V2exInternalTarget | null {
  let trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('<') && trimmed.endsWith('>')) {
    trimmed = trimmed.slice(1, -1).trim();
    if (!trimmed) return null;
  }

  let pathname = '';
  let search = '';
  let hash = '';

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    try {
      const parsed = new URL(trimmed, 'https://www.v2ex.com');
      pathname = parsed.pathname;
      search = parsed.search;
      hash = parsed.hash;
    } catch {
      const split = splitPathSearchHash(trimmed);
      pathname = split.pathname;
      search = split.search;
      hash = split.hash;
    }
    if (!search || !hash) {
      const fallback = extractFallbackSearchAndHash(trimmed);
      if (!search) search = fallback.search;
      if (!hash) hash = fallback.hash;
    }
  } else {
    let candidate: string | null = null;
    if (trimmed.startsWith('//')) {
      candidate = `https:${trimmed}`;
    } else if (/^https?:\/\//i.test(trimmed)) {
      candidate = trimmed;
    } else if (/^(?:[a-z0-9-]+\.)*v2ex\.(?:com|co)(?:[/?#]|$)/i.test(trimmed)) {
      candidate = `https://${trimmed}`;
    }

    if (!candidate) return null;

    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      if (!isV2exHost(parsed.hostname)) {
        return null;
      }
      pathname = parsed.pathname;
      search = parsed.search;
      hash = parsed.hash;
    } catch {
      return null;
    }

    if (!search || !hash) {
      const fallback = extractFallbackSearchAndHash(candidate);
      if (!search) search = fallback.search;
      if (!hash) hash = fallback.hash;
    }
  }

  const cleanPathname = pathname.split(/[?#]/)[0] ?? '';

  const topicMatch = cleanPathname.match(/^\/t\/(\d+)(?:\/|$)/i);
  if (topicMatch) {
    const replyMatch = hash.match(/#r_(\d+)/i);
    const pageMatch = search.match(/[?&]p=(\d+)/i);
    const replyId = parsePositiveInt(replyMatch?.[1]);
    const page = parsePositiveInt(pageMatch?.[1]);
    return {
      type: 'topic',
      topicId: topicMatch[1],
      ...(replyId !== undefined ? { replyId } : {}),
      ...(page !== undefined ? { page } : {}),
    };
  }

  const nodeMatch = cleanPathname.match(/^\/go\/([^/?#]+)(?:\/|$)/i);
  if (nodeMatch) {
    const name = safeDecodeURIComponent(nodeMatch[1]);
    if (!name) return null;
    return { type: 'node', name };
  }

  const tagMatch = cleanPathname.match(/^\/tag\/([^/?#]+)(?:\/|$)/i);
  if (tagMatch) {
    const name = safeDecodeURIComponent(tagMatch[1]);
    if (!name) return null;
    return { type: 'tag', name };
  }

  const memberMatch = cleanPathname.match(/^\/(?:member|u)\/([^/?#]+)(?:\/|$)/i);
  if (memberMatch) {
    const username = safeDecodeURIComponent(memberMatch[1]);
    if (!username) return null;
    return { type: 'member', username };
  }

  if (/^\/world(?:\/|$)/i.test(cleanPathname)) {
    return { type: 'world' };
  }

  return null;
}
