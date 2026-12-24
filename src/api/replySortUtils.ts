import type { InfiniteData } from '@tanstack/react-query';

import type { PaginatedResult, Reply, ReplyThreadStyle } from '@/api/types';

export type ReplySortOrder = 'default' | 'latest' | 'hot';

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

interface ThreadSortableReply {
  id: number;
  floor?: number;
  created?: number;
  parentId?: number;
  threadDepth?: number;
  threadGroupRootId?: number;
  threadGroupOrphan?: boolean;
}

function flattenBlocks<T>(blocks: readonly ReplyBlock<T>[]): T[] {
  const out: T[] = [];
  for (const block of blocks) {
    for (const item of block.items) {
      out.push(item);
    }
  }
  return out;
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
  return flattenBlocks(blocks);
}

function groupNestedReplyBlocks<T extends ThreadSortableReply>(
  replies: readonly T[],
): ReplyBlock<T>[] {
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
  return blocks;
}

function groupTreeReplyBlocks<T extends ThreadSortableReply>(
  replies: readonly T[],
): ReplyBlock<T>[] {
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

  return blocks;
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
export function sortRepliesForLatest<T extends ThreadSortableReply>(
  replies: readonly T[],
  threadStyle: ReplyThreadStyle | undefined,
): T[] {
  if (replies.length <= 1) return [...replies];

  if (threadStyle === 'nested') {
    return sortBlocksDescending(groupNestedReplyBlocks(replies));
  }

  if (threadStyle === 'tree') {
    return sortBlocksDescending(groupTreeReplyBlocks(replies));
  }

  return sortRepliesDescending(replies);
}

/**
 * Sorts replies by popularity (thanks count descending), breaking ties chronologically
 * (floor ascending -> created ascending -> id ascending), while preserving V2EX thread layouts:
 * - `nested`: keeps each root + `.reply-group` intact and ranks groups by highest thanks in the
 *   group (tie-breaking by anchor thanks descending, then chronological).
 * - `tree`: keeps each DFS tree intact (rebasing detached orphan subtrees to depth 0) and ranks
 *   trees by highest thanks in the tree.
 * - `lines` and flat/quote styles: sorts replies strictly by thanks descending (`lines` connects
 *   across reordered rows via `parentId`).
 */
export function sortRepliesByHot<T extends ThreadSortableReply & { thanks?: number }>(
  replies: readonly T[],
  replyThanksMap?: Readonly<Record<number, number>>,
  threadStyle?: ReplyThreadStyle,
): T[] {
  if (replies.length <= 1) return [...replies];
  const getThanks = (item: T): number => {
    const itemThanks =
      typeof item.thanks === 'number' && Number.isFinite(item.thanks) ? item.thanks : 0;
    const mapThanks = replyThanksMap?.[item.id];
    const safeMapThanks =
      typeof mapThanks === 'number' && Number.isFinite(mapThanks) ? mapThanks : 0;
    return Math.max(0, itemThanks, safeMapThanks);
  };

  if (threadStyle === 'nested' || threadStyle === 'tree') {
    const blocks =
      threadStyle === 'nested' ? groupNestedReplyBlocks(replies) : groupTreeReplyBlocks(replies);
    if (blocks.length <= 1) {
      return blocks.length === 1 ? blocks[0].items : [];
    }
    const maxThanksByOrder = new Map<number, number>();
    for (const block of blocks) {
      let maxThanks = 0;
      for (const item of block.items) {
        const thanks = getThanks(item);
        if (thanks > maxThanks) maxThanks = thanks;
      }
      maxThanksByOrder.set(block.order, maxThanks);
    }
    blocks.sort((a, b) => {
      const maxDiff = (maxThanksByOrder.get(b.order) ?? 0) - (maxThanksByOrder.get(a.order) ?? 0);
      if (maxDiff !== 0) return maxDiff;
      const anchorDiff = getThanks(b.anchor) - getThanks(a.anchor);
      if (anchorDiff !== 0) return anchorDiff;
      return compareRepliesChronological(a.anchor, b.anchor) || a.order - b.order;
    });
    return flattenBlocks(blocks);
  }

  return [...replies].sort((a, b) => {
    const diff = getThanks(b) - getThanks(a);
    if (diff !== 0) return diff;
    return compareRepliesChronological(a, b);
  });
}

/**
 * Returns the active thread style for the given sort order. All V2EX thread styles
 * (including `nested`, `tree`, and `lines`) are preserved in `default`, `latest`, and `hot` modes.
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
 *
 * `pageParams[0]` must remain `{ kind: 'latest-head' }` while any displaced page
 * receives an explicit `{ kind: 'page', page, source }` cursor so subsequent multi-page
 * React Query refetches do not re-fetch `latest-head` twice and overwrite page N.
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

  const preservedHeadParam: unknown = current.pageParams[0] ?? probedPageParams[0] ?? {
    kind: 'latest-head',
  };
  const extraPagesReversed = probedPages.slice(1).reverse();

  if (extraPagesReversed.length === 0) {
    return {
      pages: [probedBase, ...current.pages.slice(1)],
      pageParams: [preservedHeadParam, ...current.pageParams.slice(1)],
    };
  }

  const displacedPages = [...extraPagesReversed.slice(1), probedBase];
  const displacedParams: LatestReadPage[] = displacedPages.map((p) => ({
    kind: 'page',
    page: p.page,
    source: p.source === 'v2' ? 'v2' : 'web',
  }));

  return {
    pages: [...extraPagesReversed, probedBase, ...current.pages.slice(1)],
    pageParams: [preservedHeadParam, ...displacedParams, ...current.pageParams.slice(1)],
  };
}

/**
 * When V2EX web clamps an overestimated `/t/:id?p=N` request to an earlier last page,
 * every item's floor on that page is `<= (N - 1) * 100` (original floors on a real page N
 * always start at `>= (N - 1) * 100 + 1`). Correcting `result.page` prevents reverse
 * pagination from requesting duplicate clamped pages `N-1`, `N-2`, ...
 */
export function resolveClampedWebReplyPage(
  result: PaginatedResult<Reply>,
): PaginatedResult<Reply> {
  if (result.source !== 'web' || result.hasMore || result.page <= 1 || result.items.length === 0) {
    return result;
  }
  const firstFloor = result.items[0]?.floor;
  if (typeof firstFloor !== 'number' || firstFloor <= 0) {
    return result;
  }
  const pageSize = WEB_REPLIES_PAGE_SIZE;
  if (firstFloor <= (result.page - 1) * pageSize) {
    const inferredPage = Math.max(1, Math.ceil(firstFloor / pageSize));
    if (inferredPage < result.page) {
      return { ...result, page: inferredPage };
    }
  }
  return result;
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
