import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';

import { openExternalUrl } from '@/utils/externalLink';

function safeDecodeURIComponent(value: string): string | null {
  try {
    const decoded = decodeURIComponent(value).trim();
    return decoded || null;
  } catch {
    return null;
  }
}

function tryOpenV2exPath(pathname: string): boolean {
  const topicMatch = pathname.match(/^\/t\/(\d+)(?:\/|$)/i);
  if (topicMatch) {
    router.push({ pathname: '/topic/[id]', params: { id: topicMatch[1] } });
    return true;
  }

  const nodeMatch = pathname.match(/^\/go\/([^/?#]+)(?:\/|$)/i);
  if (nodeMatch) {
    const nodeName = safeDecodeURIComponent(nodeMatch[1]);
    if (!nodeName) return false;
    router.push({ pathname: '/node/[name]', params: { name: nodeName } });
    return true;
  }

  const memberMatch = pathname.match(/^\/(?:member|u)\/([^/?#]+)(?:\/|$)/i);
  if (memberMatch) {
    const username = safeDecodeURIComponent(memberMatch[1]);
    if (!username) return false;
    router.push({
      pathname: '/member/[username]',
      params: { username },
    });
    return true;
  }

  return false;
}

function tryOpenV2exInternalUrl(url: string): boolean {
  const trimmed = url.trim();
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return tryOpenV2exPath(trimmed);
  }

  try {
    const parsed = new URL(trimmed.startsWith('//') ? `https:${trimmed}` : trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (host !== 'v2ex.com' && !host.endsWith('.v2ex.com')) {
      return false;
    }

    return tryOpenV2exPath(parsed.pathname);
  } catch {
    return false;
  }
}

export function openRichContentLink(url: string) {
  void Haptics.selectionAsync();
  const trimmed = url.trim();
  if (!trimmed) return;

  if (tryOpenV2exInternalUrl(trimmed)) {
    return;
  }

  const resolvedUrl =
    trimmed.startsWith('/') && !trimmed.startsWith('//')
      ? `https://www.v2ex.com${trimmed}`
      : trimmed;
  void openExternalUrl(resolvedUrl);
}
