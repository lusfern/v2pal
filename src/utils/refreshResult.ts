export type RefreshItemKey = string | number;

export interface RefreshFeedbackState {
  id: number;
  message: string;
  tone: 'updated' | 'upToDate';
}

/**
 * Determine whether a pull-to-refresh callback resolved with a successful outcome.
 * Handles primitives, React Query observer results, PromiseSettledResult, and arrays thereof.
 */
export function didRefreshSucceed(result: unknown): boolean {
  if (result === false) return false;
  if (result === true || result == null) return true;
  if (Array.isArray(result)) {
    return result.length === 0 || result.some((item) => didRefreshSucceed(item));
  }
  if (typeof result === 'object') {
    const obj = result as Record<string, unknown>;
    if (obj.status === 'rejected') return false;
    if (obj.status === 'fulfilled' && 'value' in obj) {
      return didRefreshSucceed(obj.value);
    }
    if (
      obj.isError === true ||
      obj.isRefetchError === true ||
      obj.isPaused === true ||
      obj.status === 'error' ||
      obj.fetchStatus === 'paused'
    ) {
      return false;
    }
    return true;
  }
  return true;
}

function extractItemKey(item: unknown): RefreshItemKey | null {
  if (!item || typeof item !== 'object') return null;
  const record = item as Record<string, unknown>;
  if (typeof record.id === 'number' || (typeof record.id === 'string' && record.id.length > 0)) {
    return record.id;
  }
  if (typeof record.name === 'string' && record.name.length > 0) {
    return record.name;
  }
  return null;
}

/**
 * Extract unique-ish item keys (`id` or `name`) from a React Query list or InfiniteData payload.
 * Returns `null` when the payload is not a list (e.g., single entity or empty/undefined).
 */
export function extractQueryDataIds(data: unknown): RefreshItemKey[] | null {
  if (Array.isArray(data)) {
    const keys: RefreshItemKey[] = [];
    for (const item of data) {
      const key = extractItemKey(item);
      if (key !== null) keys.push(key);
    }
    return keys;
  }
  if (data && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    if (Array.isArray(record.items)) {
      const keys: RefreshItemKey[] = [];
      for (const item of record.items) {
        const key = extractItemKey(item);
        if (key !== null) keys.push(key);
      }
      return keys;
    }
    if (Array.isArray(record.pages)) {
      const keys: RefreshItemKey[] = [];
      for (const page of record.pages) {
        if (page && typeof page === 'object') {
          const pageItems = (page as Record<string, unknown>).items;
          if (Array.isArray(pageItems)) {
            for (const item of pageItems) {
              const key = extractItemKey(item);
              if (key !== null) keys.push(key);
            }
          }
        }
      }
      return keys;
    }
  }
  return null;
}

function isSettledResult(item: unknown): boolean {
  if (!item || typeof item !== 'object') return false;
  const status = (item as Record<string, unknown>).status;
  return status === 'fulfilled' || status === 'rejected';
}

/**
 * Extract list item keys from a resolved `onRefresh` return value
 * (QueryObserverResult, PromiseSettledResult, arrays thereof, or raw list data).
 */
export function extractRefreshItemIds(result: unknown): RefreshItemKey[] | null {
  if (result == null || typeof result !== 'object') return null;

  if (Array.isArray(result)) {
    if (result.some(isSettledResult)) {
      for (const item of result) {
        const extracted = extractRefreshItemIds(item);
        if (extracted !== null) return extracted;
      }
      return null;
    }
    return extractQueryDataIds(result);
  }

  const obj = result as Record<string, unknown>;
  if (obj.status === 'rejected') return null;
  if (obj.status === 'fulfilled' && 'value' in obj) {
    return extractRefreshItemIds(obj.value);
  }
  if ('data' in obj) {
    if (
      obj.isError === true ||
      obj.isRefetchError === true ||
      obj.isPaused === true ||
      obj.status === 'error' ||
      obj.fetchStatus === 'paused'
    ) {
      return null;
    }
    return extractQueryDataIds(obj.data);
  }

  return extractQueryDataIds(result);
}

/**
 * Compute weak-intrusion refresh feedback copy and tone from before/after item keys.
 */
export function buildRefreshFeedback(
  beforeIds: readonly RefreshItemKey[] | null | undefined,
  afterIds: readonly RefreshItemKey[] | null | undefined,
  fallbackMessage = '已更新',
  shouldIgnoreNewKey?: (key: RefreshItemKey) => boolean,
): { message: string; tone: 'updated' | 'upToDate' } {
  if (!beforeIds || beforeIds.length === 0 || !afterIds) {
    return { message: fallbackMessage, tone: 'updated' };
  }
  const beforeSet = new Set<RefreshItemKey>(beforeIds);
  const newKeys = new Set<RefreshItemKey>();
  for (const key of afterIds) {
    if (beforeSet.has(key)) continue;
    if (shouldIgnoreNewKey?.(key)) continue;
    newKeys.add(key);
  }
  if (newKeys.size > 0) {
    return { message: `更新了 ${newKeys.size} 条`, tone: 'updated' };
  }
  return { message: '已是最新', tone: 'upToDate' };
}
