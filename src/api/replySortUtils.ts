import type { InfiniteData } from '@tanstack/react-query';

import type { PaginatedResult, Reply, ReplyThreadStyle } from '@/api/types';

export type ReplySortOrder = 'default' | 'latest';

export type ReplySource = PaginatedResult<Reply>['source'];

export const WEB_REPLIES_PAGE_SIZE = 100;
export const V2_REPLIES_PAGE_SIZE = 20;

export type LatestReadPage =
  | { kind: 'latest-head' }
  | { kind: 'page'; page: number; source: 'web' | 'v2' };

/**
 * Returns the fixed page size for the given reply source, or `null` when the source
 * returns all replies in a single unpaginated response (API v1).
 */
export function getRepliesPageSize(source: ReplySource): number | null {
  if (source === 'web') return WEB_REPLIES_PAGE_SIZE;
  if (source === 'v2') return V2_REPLIES_PAGE_SIZE;
  return null;
}

/**
 * Estimates the last page index for reverse pagination based on known total replies
 * and the active source's fixed page size.
 */
export function estimateLatestReplyPage(totalReplies: number, source: ReplySource): number {
  const pageSize = getRepliesPageSize(source);
  if (pageSize === null) return 1;
  const safeTotal = Number.isFinite(totalReplies) && totalReplies > 0 ? Math.floor(totalReplies) : 0;
  if (safeTotal <= 0) return 1;
  return Math.max(1, Math.ceil(safeTotal / pageSize));
}

/**
 * Ensures replies in a page have accurate floor numbers (notably for API v2 which omits
 * `floor` and returns 20 items per page) so reverse display keeps true floor numbers.
 */
export function normalizePageRepliesFloors<T extends { floor?: number }>(
  page: { items: readonly T[]; page: number; source: ReplySource },
): T[] {
  const pageSize = getRepliesPageSize(page.source);
  const pageOffset = pageSize !== null && page.page > 1 ? (page.page - 1) * pageSize : 0;
  let needsClone = false;
  for (let i = 0; i < page.items.length; i += 1) {
    if (page.items[i].floor === undefined) {
      needsClone = true;
      break;
    }
  }
  if (!needsClone) {
    return page.items as T[];
  }
  return page.items.map((item, idx) =>
    item.floor !== undefined ? item : { ...item, floor: pageOffset + idx + 1 },
  );
}

function compareRepliesChronological(
  a: { id: number; floor?: number; created?: number },
  b: { id: number; floor?: number; created?: number },
): number {
  if (a.floor !== undefined && b.floor !== undefined && a.floor !== b.floor) {
    return a.floor - b.floor;
  }
  if (a.created !== undefined && b.created !== undefined && a.created !== b.created) {
    return a.created - b.created;
  }
  return a.id - b.id;
}

/**
 * Sorts replies from newest to oldest: primarily by `floor` descending, falling back to
 * `created` descending, then `id` descending.
 */
export function sortRepliesDescending<T extends { id: number; floor?: number; created?: number }>(
  replies: readonly T[],
): T[] {
  if (replies.length <= 1) return [...replies];
  return [...replies].sort((a, b) => compareRepliesChronological(b, a));
}

/**
 * Sorts replies chronologically from oldest to newest (used for quote resolution when
 * the active display list is reversed).
 */
export function sortRepliesAscending<T extends { id: number; floor?: number; created?: number }>(
  replies: readonly T[],
): T[] {
  if (replies.length <= 1) return [...replies];
  return [...replies].sort(compareRepliesChronological);
}

interface ReplyBlock<T> {
  items: T[];
  anchor: T;
  order: number;
}

function makeBlock<T extends { id: number; floor?: number; created?: number }>(
  items: T[],
  order: number,
): ReplyBlock<T> {
  return { items, anchor: items[0], order };
}

function sortBlocksDescending<T extends { id: number; floor?: number; created?: number }>(
  blocks: ReplyBlock<T>[],
): T[] {
  if (blocks.length <= 1) {
    return blocks.length === 1 ? blocks[0].items : [];
  }
  blocks.sort(
    (a, b) => compareRepliesChronological(b.anchor, a.anchor) || a.order - b.order,
  );
  const out: T[] = [];
  for (const block of blocks) {
    for (const item of block.items) {
      out.push(item);
    }
  }
  return out;
}

/**
 * Sorts replies for `latest` mode while preserving the webpage's structural relationships:
 * - `nested`: keeps each root + its `.reply-group` children (and each orphan group) intact,
 *   reversing top-level groups by their root/anchor reply descending (matching webpage structure).
 * - `tree`: keeps each DFS tree intact (rebasing any orphan subtree whose root is absent so
 *   it starts at depth 0), reversing top-level trees by their root/anchor reply descending.
 * - `lines` and flat styles: sorts replies strictly descending (metro lines connect across
 *   reversed row order via `parentId`).
 */
export function sortRepliesForLatest<
  T extends {
    id: number;
    floor?: number;
    created?: number;
    parentId?: number;
    threadDepth?: number;
    threadGroupRootId?: number;
    threadGroupOrphan?: boolean;
  },
>(replies: readonly T[], threadStyle: ReplyThreadStyle | undefined): T[] {
  if (replies.length <= 1) return [...replies];

  if (threadStyle === 'nested') {
    const blocks: ReplyBlock<T>[] = [];
    let i = 0;
    while (i < replies.length) {
      const curr = replies[i];
      const blockItems: T[] = [curr];
      if (curr.threadGroupRootId === undefined) {
        while (i + 1 < replies.length && replies[i + 1].threadGroupRootId === curr.id) {
          i += 1;
          blockItems.push(replies[i]);
        }
      } else {
        const groupRootId = curr.threadGroupRootId;
        const isOrphan = Boolean(curr.threadGroupOrphan);
        while (
          i + 1 < replies.length &&
          replies[i + 1].threadGroupRootId === groupRootId &&
          Boolean(replies[i + 1].threadGroupOrphan) === isOrphan
        ) {
          i += 1;
          blockItems.push(replies[i]);
        }
      }
      blocks.push(makeBlock(blockItems, blocks.length));
      i += 1;
    }
    return sortBlocksDescending(blocks);
  }

  if (threadStyle === 'tree') {
    const blocks: ReplyBlock<T>[] = [];
    let currentItems: T[] = [];
    let currentIds = new Set<number>();

    const flushCurrent = () => {
      if (currentItems.length === 0) return;
      const baseDepth = Math.max(0, currentItems[0].threadDepth ?? 0);
      const normalized =
        baseDepth > 0
          ? currentItems.map((item) => ({
              ...item,
              threadDepth: Math.max(0, (item.threadDepth ?? baseDepth) - baseDepth),
            }))
          : currentItems;
      blocks.push(makeBlock(normalized, blocks.length));
      currentItems = [];
      currentIds = new Set<number>();
    };

    for (let i = 0; i < replies.length; i += 1) {
      const curr = replies[i];
      const depth = Math.max(0, curr.threadDepth ?? 0);
      const isDetachedChild =
        depth > 0 &&
        currentItems.length > 0 &&
        curr.parentId !== undefined &&
        !currentIds.has(curr.parentId);

      if (currentItems.length > 0 && (depth === 0 || isDetachedChild)) {
        flushCurrent();
      }
      currentItems.push(curr);
      currentIds.add(curr.id);
    }
    flushCurrent();

    return sortBlocksDescending(blocks);
  }

  return sortRepliesDescending(replies);
}

/**
 * Returns the active thread style for the given sort order. All V2EX thread styles
 * (including `nested`, `tree`, and `lines`) are supported in both `default` and `latest` modes.
 */
export function resolveEffectiveThreadStyle(
  pageThreadStyle: ReplyThreadStyle | undefined,
  _sortOrder: ReplySortOrder,
): ReplyThreadStyle | undefined {
  return pageThreadStyle;
}

/**
 * Merges freshly probed head page(s) into a reverse-paginated `InfiniteData` cache.
 * `probedPages` are ordered chronologically (e.g. `[pageN, pageN+1]` when new replies
 * crossed into a brand new page). In `latest` mode, `pages[0]` is the newest page, so
 * any newly opened page `N+1` is prepended ahead of the updated `pageN`, keeping older
 * loaded pages (`pageN-1 ... 1`) intact.
 */
export function mergeProbedHeadPages(
  current: InfiniteData<PaginatedResult<Reply>, unknown> | undefined,
  probedPages: readonly PaginatedResult<Reply>[],
  probedPageParams: readonly unknown[],
): InfiniteData<PaginatedResult<Reply>, unknown> | undefined {
  if (!current || current.pages.length === 0 || probedPages.length === 0) {
    return current;
  }

  const currentHead = current.pages[0];
  const probedBase = probedPages[0];
  if (currentHead.page !== probedBase.page) {
    return current;
  }

  const preservedHeadParam = current.pageParams[0] ?? probedPageParams[0];
  const extraPagesReversed = probedPages.slice(1).reverse();
  const extraParamsReversed = probedPageParams.slice(1).reverse();

  return {
    pages: [...extraPagesReversed, probedBase, ...current.pages.slice(1)],
    pageParams: [...extraParamsReversed, preservedHeadParam, ...current.pageParams.slice(1)],
  };
}

/**
 * Returns the next (older) page cursor for reverse pagination, or `undefined` when
 * page 1 (or an unpaginated v1 response) has been reached.
 */
export function prevReadPageForLatest(lastPage: PaginatedResult<Reply>): LatestReadPage | undefined {
  if (lastPage.source === 'v1') return undefined;
  if (lastPage.page <= 1) return undefined;
  return {
    kind: 'page',
    page: lastPage.page - 1,
    source: lastPage.source,
  };
}
