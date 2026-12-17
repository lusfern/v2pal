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

export function dedupeAndFilterReplies<
  T extends { id: number; floor?: number; member: { id?: number; username: string } },
>(
  pages: readonly { items: readonly T[] }[] | undefined,
  isReplyHidden: (id: number) => boolean,
  isUserBlocked: (username?: string, memberId?: number) => boolean,
): T[] {
  const raw = pages?.flatMap((p) => p.items) ?? [];
  const seen = new Set<number>();
  const deduped: T[] = [];
  for (const item of raw) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    deduped.push(item.floor !== undefined ? item : { ...item, floor: deduped.length + 1 });
  }
  return deduped.filter(
    (item) => !isReplyHidden(item.id) && !isUserBlocked(item.member.username, item.member.id),
  );
}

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
  if (hasQuotes) return `${stylePrefix}-quote`;
  return `${stylePrefix}-text`;
}
