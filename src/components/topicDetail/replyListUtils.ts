export function resolveTopicSupplements<T>(
  topicSupplements?: readonly T[],
  actionSupplements?: readonly T[],
): readonly T[] | undefined {
  const actionCount = actionSupplements?.length ?? 0;
  const topicCount = topicSupplements?.length ?? 0;
  if (actionCount > topicCount) return actionSupplements;
  if (topicCount > 0) return topicSupplements;
  return actionSupplements;
}

export function resolveTopicTags(
  topicTags?: readonly string[],
  actionTags?: readonly string[],
  fallbackTags?: readonly string[],
): readonly string[] | undefined {
  if (actionTags && actionTags.length > 0) return actionTags;
  if (topicTags && topicTags.length > 0) return topicTags;
  if (fallbackTags && fallbackTags.length > 0) return fallbackTags;
  return undefined;
}

export function dedupeAndFilterReplies<
  T extends {
    id: number;
    floor?: number;
    threadGroupRootId?: number;
    member: { id?: number; username: string };
  },
>(
  pages: readonly { items: readonly T[] }[] | undefined,
  isReplyHidden: (id: number) => boolean,
  isUserBlocked: (username?: string, memberId?: number) => boolean,
): T[] {
  if (!pages || pages.length === 0) return [];
  const seen = new Set<number>();
  const deduped: T[] = [];
  for (let pageIdx = 0; pageIdx < pages.length; pageIdx += 1) {
    const items = pages[pageIdx].items;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      const needsFloor = item.floor === undefined;
      const needsOrphanRebase =
        pageIdx > 0 && item.threadGroupRootId !== undefined && item.threadGroupRootId < 0;
      if (!needsFloor && !needsOrphanRebase) {
        deduped.push(item);
      } else {
        deduped.push({
          ...item,
          ...(needsFloor ? { floor: deduped.length + 1 } : null),
          ...(needsOrphanRebase
            ? { threadGroupRootId: -(pageIdx * 1_000_000 + Math.abs(item.threadGroupRootId!)) }
            : null),
        });
      }
    }
  }
  return deduped.filter(
    (item) => !isReplyHidden(item.id) && !isUserBlocked(item.member.username, item.member.id),
  );
}

const RICH_MARKDOWN_BLOCK_HTML_REGEX = /<(?:h[1-6]|pre|blockquote|ul|ol|table)\b/i;

export function computeReplyItemType(
  item: { content?: string; contentRendered?: string },
  pageThreadStyle: string | undefined,
  hasQuotes: boolean,
): string {
  const stylePrefix =
    pageThreadStyle === 'tree' || pageThreadStyle === 'lines' || pageThreadStyle === 'nested'
      ? pageThreadStyle
      : 'flat';
  const hasMedia = Boolean(
    item.content?.includes('![') ||
    item.contentRendered?.includes('<img') ||
    (item.content?.includes('http') && /\.(?:png|jpe?g|gif|webp|avif)/i.test(item.content)),
  );
  if (hasMedia) return `${stylePrefix}-media`;
  if (item.contentRendered && RICH_MARKDOWN_BLOCK_HTML_REGEX.test(item.contentRendered)) {
    return `${stylePrefix}-markdown`;
  }
  if (hasQuotes) return `${stylePrefix}-quote`;
  return `${stylePrefix}-text`;
}
