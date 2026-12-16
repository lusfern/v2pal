export interface NodeHistoryItem {
  name: string;
  title: string;
  avatar?: string;
  /** Unix timestamp in milliseconds when the user last visited this node. */
  viewedAt: number;
}

export const MAX_NODE_HISTORY_ITEMS = 30;

export function parseRawNodeHistory(raw: string | null): unknown[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function sanitizeNodeHistory(raw: unknown): NodeHistoryItem[] {
  if (!Array.isArray(raw)) return [];

  const seen = new Set<string>();
  const valid: NodeHistoryItem[] = [];

  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const candidate = entry as Partial<NodeHistoryItem>;
    const name = typeof candidate.name === 'string' ? candidate.name.trim() : '';
    if (!name) continue;

    const lower = name.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);

    const rawTitle = typeof candidate.title === 'string' ? candidate.title.trim() : '';
    const title = rawTitle || name;
    const avatar =
      typeof candidate.avatar === 'string' && candidate.avatar.trim()
        ? candidate.avatar.trim()
        : undefined;
    const viewedAt =
      typeof candidate.viewedAt === 'number' && Number.isFinite(candidate.viewedAt)
        ? candidate.viewedAt
        : Date.now();

    valid.push({
      name,
      title,
      ...(avatar ? { avatar } : {}),
      viewedAt,
    });

    if (valid.length >= MAX_NODE_HISTORY_ITEMS) break;
  }

  return valid;
}

function isRicherNodeTitle(title: string, name: string): boolean {
  const trimmedTitle = title.trim();
  return Boolean(trimmedTitle) && trimmedTitle !== name.trim();
}

export function mergeNodeHistoryLists(...lists: NodeHistoryItem[][]): NodeHistoryItem[] {
  const byName = new Map<string, NodeHistoryItem>();

  for (const list of lists) {
    for (const item of list) {
      const name = item.name.trim();
      if (!name) continue;
      const lower = name.toLowerCase();
      const existing = byName.get(lower);

      if (!existing) {
        byName.set(lower, {
          name,
          title: item.title.trim() || name,
          ...(item.avatar?.trim() ? { avatar: item.avatar.trim() } : {}),
          viewedAt: item.viewedAt,
        });
        continue;
      }

      const incomingNewer = item.viewedAt > existing.viewedAt;
      const preferred = incomingNewer ? item : existing;
      const fallback = incomingNewer ? existing : item;

      const resolvedTitle = isRicherNodeTitle(preferred.title, preferred.name)
        ? preferred.title.trim()
        : isRicherNodeTitle(fallback.title, fallback.name)
          ? fallback.title.trim()
          : preferred.title.trim() || fallback.title.trim() || preferred.name.trim();

      const resolvedAvatar = preferred.avatar?.trim() || fallback.avatar?.trim() || undefined;

      byName.set(lower, {
        name: preferred.name.trim(),
        title: resolvedTitle,
        ...(resolvedAvatar ? { avatar: resolvedAvatar } : {}),
        viewedAt: Math.max(existing.viewedAt, item.viewedAt),
      });
    }
  }

  return Array.from(byName.values())
    .sort((a, b) => b.viewedAt - a.viewedAt)
    .slice(0, MAX_NODE_HISTORY_ITEMS);
}

export function upsertNodeHistory(
  items: NodeHistoryItem[],
  input: { name: string; title?: string; avatar?: string },
  viewedAt: number,
  options?: { preserveOrderIfExisting?: boolean },
): NodeHistoryItem[] {
  const name = input.name.trim();
  if (!name) return items;

  const lower = name.toLowerCase();
  const existingIndex = items.findIndex((item) => item.name.toLowerCase() === lower);
  const existing = existingIndex >= 0 ? items[existingIndex] : undefined;

  const inputTitle = input.title?.trim() ?? '';
  const existingTitle = existing?.title.trim() ?? '';
  const resolvedTitle = isRicherNodeTitle(inputTitle, name)
    ? inputTitle
    : existingTitle
      ? existingTitle
      : inputTitle || name;

  const inputAvatar = input.avatar?.trim() || undefined;
  const resolvedAvatar = inputAvatar ?? existing?.avatar;

  if (options?.preserveOrderIfExisting && existing) {
    if (existing.title === resolvedTitle && existing.avatar === resolvedAvatar) {
      return items;
    }
    const updated: NodeHistoryItem = {
      name: existing.name,
      title: resolvedTitle,
      ...(resolvedAvatar ? { avatar: resolvedAvatar } : {}),
      viewedAt: existing.viewedAt,
    };
    const next = items.slice();
    next[existingIndex] = updated;
    return next;
  }

  const nextItem: NodeHistoryItem = {
    name,
    title: resolvedTitle,
    ...(resolvedAvatar ? { avatar: resolvedAvatar } : {}),
    viewedAt,
  };

  return [nextItem, ...items.filter((item) => item.name.toLowerCase() !== lower)].slice(
    0,
    MAX_NODE_HISTORY_ITEMS,
  );
}
