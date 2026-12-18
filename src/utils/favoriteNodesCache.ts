import type { NodeSummary } from '@/api/types';

export function serializeFavoriteNodesCache(items: readonly NodeSummary[]): string {
  const trimmed: NodeSummary[] = [];
  for (const item of items) {
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!name) continue;
    const title = typeof item.title === 'string' && item.title.trim() ? item.title.trim() : name;
    const avatar =
      typeof item.avatar === 'string' && item.avatar.trim() ? item.avatar.trim() : undefined;
    const topics =
      typeof item.topics === 'number' && Number.isFinite(item.topics) && item.topics >= 0
        ? item.topics
        : undefined;
    trimmed.push({
      name,
      title,
      ...(avatar ? { avatar } : {}),
      ...(topics !== undefined ? { topics } : {}),
    });
  }
  return JSON.stringify(trimmed);
}

export function parseFavoriteNodesCache(raw: string | null): NodeSummary[] | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed)) return null;

  const items: NodeSummary[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') return null;
    const candidate = entry as Partial<NodeSummary>;
    if (typeof candidate.name !== 'string' || !candidate.name.trim()) return null;
    if (typeof candidate.title !== 'string' || !candidate.title.trim()) return null;
    const avatar =
      typeof candidate.avatar === 'string' && candidate.avatar.trim()
        ? candidate.avatar.trim()
        : undefined;
    const topics =
      typeof candidate.topics === 'number' &&
      Number.isFinite(candidate.topics) &&
      candidate.topics >= 0
        ? candidate.topics
        : undefined;
    items.push({
      name: candidate.name.trim(),
      title: candidate.title.trim(),
      ...(avatar ? { avatar } : {}),
      ...(topics !== undefined ? { topics } : {}),
    });
  }
  return items;
}
