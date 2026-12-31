import * as Haptics from '@/utils/haptics';
import { router } from 'expo-router';

import { parseV2exInternalLink, type V2exInternalTarget } from '@/components/rich-content/v2exLink';
import { openWorld } from '@/services/world/state';
import { openExternalUrl } from '@/utils/externalLink';

export { parseV2exInternalLink, type V2exInternalTarget };

export interface OpenRichContentLinkOptions {
  currentTopicId?: number;
  onJumpToReply?: (replyId?: number, page?: number, floor?: number) => void;
}

export function openRichContentLink(url: string, options?: OpenRichContentLinkOptions) {
  void Haptics.selectionAsync();
  const trimmed = url.trim();
  if (!trimmed) return;

  const target = parseV2exInternalLink(trimmed);
  if (target) {
    if (target.type === 'topic') {
      if (
        options?.currentTopicId &&
        Number(target.topicId) === options.currentTopicId &&
        target.replyId &&
        options.onJumpToReply
      ) {
        options.onJumpToReply(target.replyId, target.page);
        return;
      }

      const params: { id: string; replyId?: string; page?: string } = { id: target.topicId };
      if (target.replyId !== undefined) {
        params.replyId = String(target.replyId);
      }
      if (target.page !== undefined) {
        params.page = String(target.page);
      }
      router.push({ pathname: '/topic/[id]', params });
      return;
    }

    if (target.type === 'node') {
      router.push({ pathname: '/node/[name]', params: { name: target.name } });
      return;
    }

    if (target.type === 'tag') {
      router.push({ pathname: '/tag/[name]', params: { name: target.name } });
      return;
    }

    if (target.type === 'world') {
      openWorld();
      return;
    }

    router.push({
      pathname: '/member/[username]',
      params: { username: target.username },
    });
    return;
  }

  const resolvedUrl =
    trimmed.startsWith('/') && !trimmed.startsWith('//')
      ? `https://www.v2ex.com${trimmed}`
      : trimmed;
  void openExternalUrl(resolvedUrl);
}
