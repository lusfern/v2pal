import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';

const MAX_SEARCH_HISTORY = 12;
const memorySearchHistory = new Map<string, string[]>();
const inflightLoads = new Map<string, Promise<string[]>>();

function normalizeKey(accountKey: string | null | undefined): string {
  return accountKey && accountKey.trim() ? accountKey.trim() : 'guest';
}

export function parseSearchHistoryRaw(
  raw: string | null | undefined,
  maxItems = MAX_SEARCH_HISTORY,
): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      result.push(trimmed);
      if (result.length >= maxItems) break;
    }
    return result;
  } catch {
    return [];
  }
}

export function getCachedSearchHistory(accountKey: string | null | undefined): string[] | null {
  const hit = memorySearchHistory.get(normalizeKey(accountKey));
  return hit ? [...hit] : null;
}

export function setCachedSearchHistory(
  accountKey: string | null | undefined,
  items: readonly string[],
): string[] {
  const key = normalizeKey(accountKey);
  const next = items
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, MAX_SEARCH_HISTORY);
  memorySearchHistory.set(key, next);
  return [...next];
}

export async function loadSearchHistory(
  accountKey: string | null | undefined,
  options?: { force?: boolean },
): Promise<string[]> {
  const key = normalizeKey(accountKey);
  if (!options?.force) {
    const cached = memorySearchHistory.get(key);
    if (cached) {
      return [...cached];
    }
    const existing = inflightLoads.get(key);
    if (existing) {
      return existing;
    }
  }

  const task = (async () => {
    try {
      const raw = await getScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, key);
      const parsed = parseSearchHistoryRaw(raw);
      memorySearchHistory.set(key, parsed);
      return [...parsed];
    } finally {
      inflightLoads.delete(key);
    }
  })();

  inflightLoads.set(key, task);
  return task;
}

export function persistSearchHistory(
  accountKey: string | null | undefined,
  items: readonly string[],
): string[] {
  const key = normalizeKey(accountKey);
  const normalized = setCachedSearchHistory(key, items);
  void setScopedPrefItem(STORAGE_KEYS.SEARCH_HISTORY, key, JSON.stringify(normalized));
  return normalized;
}

export function warmupSearchHistory(accountKey: string | null | undefined): void {
  const key = normalizeKey(accountKey);
  if (memorySearchHistory.has(key) || inflightLoads.has(key)) {
    return;
  }
  void loadSearchHistory(key);
}

export function clearSearchHistoryMemoryCache(): void {
  memorySearchHistory.clear();
  inflightLoads.clear();
}
