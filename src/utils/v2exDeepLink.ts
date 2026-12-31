import { parseV2exInternalLink, type V2exInternalTarget } from '@/components/rich-content/v2exLink';

export const V2EX_DEEP_LINK_HOSTS = [
  'www.v2ex.com',
  'v2ex.com',
  'global.v2ex.com',
  'edge.v2ex.com',
] as const;

export type ResolvedV2exDeepLink =
  | { kind: 'route'; route: string }
  | { kind: 'world' };

function isV2exHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'v2ex.com' ||
      host.endsWith('.v2ex.com') ||
      host === 'v2ex.co' ||
      host.endsWith('.v2ex.co')
    );
  } catch {
    return false;
  }
}

function extractWrappedV2exUrl(rawPath: string): { isWrapper: boolean; targetUrl: string | null } {
  const trimmed = rawPath.trim();
  const isWrapper =
    /^v2pal:\/\/open(?:\/|\?|$)/i.test(trimmed) || /^\/?open(?:\?|$)/i.test(trimmed);

  if (!isWrapper) {
    return { isWrapper: false, targetUrl: null };
  }

  try {
    const normalized = /^v2pal:\/\//i.test(trimmed)
      ? trimmed
      : `v2pal://${trimmed.replace(/^\/+/, '')}`;
    const parsed = new URL(normalized);
    const urlParam = parsed.searchParams.get('url')?.trim() ?? '';
    return { isWrapper: true, targetUrl: urlParam || null };
  } catch {
    return { isWrapper: true, targetUrl: null };
  }
}

export function buildRouteFromV2exTarget(target: V2exInternalTarget): ResolvedV2exDeepLink {
  if (target.type === 'topic') {
    const query = new URLSearchParams();
    if (target.replyId !== undefined) {
      query.set('replyId', String(target.replyId));
    }
    if (target.page !== undefined) {
      query.set('page', String(target.page));
    }
    const qs = query.toString();
    return {
      kind: 'route',
      route: qs ? `/topic/${target.topicId}?${qs}` : `/topic/${target.topicId}`,
    };
  }

  if (target.type === 'node') {
    return {
      kind: 'route',
      route: `/node/${encodeURIComponent(target.name)}`,
    };
  }

  if (target.type === 'tag') {
    return {
      kind: 'route',
      route: `/tag/${encodeURIComponent(target.name)}`,
    };
  }

  if (target.type === 'member') {
    return {
      kind: 'route',
      route: `/member/${encodeURIComponent(target.username)}`,
    };
  }

  return { kind: 'world' };
}

/**
 * Fast check used by `+native-intent.ts` to avoid loading parser modules for normal routes.
 */
export function isV2exDeepLinkCandidate(rawPath: string): boolean {
  if (!rawPath) return false;
  const trimmed = rawPath.trim();
  if (!trimmed) return false;
  return (
    /^https?:\/\//i.test(trimmed) ||
    /^v2pal:\/\/open(?:\/|\?|$)/i.test(trimmed) ||
    /^\/?open(?:\?|$)/i.test(trimmed)
  );
}

/**
 * Resolve an incoming external V2EX URL or `v2pal://open?url=...` wrapper into an internal
 * Expo Router path (or World modal trigger). Returns `null` when the path is unrelated.
 */
export function resolveV2exDeepLink(rawPath: string): ResolvedV2exDeepLink | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return null;

  const wrapped = extractWrappedV2exUrl(trimmed);
  const candidateUrl = wrapped.isWrapper ? wrapped.targetUrl : trimmed;

  if (!candidateUrl) {
    return wrapped.isWrapper ? { kind: 'route', route: '/' } : null;
  }

  if (!isV2exHttpUrl(candidateUrl)) {
    return wrapped.isWrapper ? { kind: 'route', route: '/' } : null;
  }

  const target = parseV2exInternalLink(candidateUrl);
  if (target) {
    return buildRouteFromV2exTarget(target);
  }

  // Fallback for recognized V2EX URLs without a dedicated screen (e.g. homepage / recent)
  return { kind: 'route', route: '/' };
}
