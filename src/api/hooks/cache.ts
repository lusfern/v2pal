import type { InfiniteData } from '@tanstack/react-query';

import type { PaginatedResult, Reply } from '@/api/types';

export function findReplyInInfinitePages(
  data: InfiniteData<PaginatedResult<Reply>> | undefined,
  replyId: number,
): Reply | undefined {
  if (!data) return undefined;
  for (const page of data.pages) {
    const found = page.items.find((item) => item.id === replyId);
    if (found) {
      return found;
    }
  }
  return undefined;
}

export function patchReplyInInfinitePages(
  data: InfiniteData<PaginatedResult<Reply>> | undefined,
  replyId: number,
  patcher: (reply: Reply) => Reply,
): InfiniteData<PaginatedResult<Reply>> | undefined {
  if (!data) return data;
  return {
    ...data,
    pages: data.pages.map((page) => {
      const hasTarget = page.items.some((item) => item.id === replyId);
      if (!hasTarget) return page;
      return {
        ...page,
        items: page.items.map((item) => (item.id === replyId ? patcher(item) : item)),
      };
    }),
  };
}

export function resolveCreateReplyPlacement(
  pages: readonly PaginatedResult<Reply>[],
  knownTotalReplies = 0,
): {
  isAtEnd: boolean;
  loadedCount: number;
  maxLoadedFloor: number;
} {
  if (pages.length === 0) {
    return { isAtEnd: false, loadedCount: 0, maxLoadedFloor: 0 };
  }
  const lastPage = pages[pages.length - 1];
  const loadedCount = pages.reduce((sum, p) => sum + p.items.length, 0);
  let maxLoadedFloor = 0;
  for (const page of pages) {
    for (const item of page.items) {
      if (item.floor !== undefined && item.floor > maxLoadedFloor) {
        maxLoadedFloor = item.floor;
      }
    }
  }
  const isAtEnd = !lastPage.hasMore || (knownTotalReplies > 0 && loadedCount >= knownTotalReplies);
  return { isAtEnd, loadedCount, maxLoadedFloor };
}
