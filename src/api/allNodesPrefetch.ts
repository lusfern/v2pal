import { onlineManager, type QueryClient } from '@tanstack/react-query';
import { AppState } from 'react-native';

import { nodes } from '@/api/api';
import { QUERY_STALE_TIME } from '@/api/config';
import { v2exKeys } from '@/api/queryKeys';
import { withRequestDebugSource } from '@/api/requestDebugLogger';
import type { NodeSummary } from '@/api/types';
import { ALL_NODES_FRESH_TTL_MS, readAllNodesDiskCache } from '@/utils/allNodesCache';

export const ALL_NODES_IDLE_INITIAL_DELAY_MS = 3_500;
export const ALL_NODES_IDLE_RETRY_DELAY_MS = 2_000;
export const ALL_NODES_IDLE_MAX_DEFERS = 2;

export type AllNodesIdlePrefetchResult =
  | 'already-fresh'
  | 'already-fetching'
  | 'disk-fresh'
  | 'disk-revalidating'
  | 'disk-stale-offline'
  | 'network-prefetched'
  | 'skipped';

export interface PrefetchAllNodesOptions {
  now?: number;
  canStart?: () => boolean;
  readDiskCache?: typeof readAllNodesDiskCache;
  fetchNodes?: typeof nodes.list;
}

export interface ScheduleAllNodesIdlePrefetchOptions extends PrefetchAllNodesOptions {
  initialDelayMs?: number;
  retryDelayMs?: number;
  maxDefers?: number;
  scheduleIdle?: (task: () => void) => { cancel: () => void };
  onComplete?: (result: AllNodesIdlePrefetchResult) => void;
}

function defaultScheduleIdle(task: () => void): { cancel: () => void } {
  const ric = (
    globalThis as {
      requestIdleCallback?: (cb: () => void, options?: { timeout?: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    }
  ).requestIdleCallback;
  const cic = (
    globalThis as {
      cancelIdleCallback?: (id: number) => void;
    }
  ).cancelIdleCallback;

  if (typeof ric === 'function') {
    const id = ric(task, { timeout: 1_000 });
    return {
      cancel: () => {
        if (typeof cic === 'function') {
          cic(id);
        }
      },
    };
  }

  const id = setTimeout(task, 0);
  return { cancel: () => clearTimeout(id) };
}

function isFreshQueryData(queryClient: QueryClient, now: number): boolean {
  const key = v2exKeys.allNodes();
  const data = queryClient.getQueryData<NodeSummary[]>(key);
  if (!data || data.length === 0) return false;
  const state = queryClient.getQueryState(key);
  if (!state || state.dataUpdatedAt <= 0) return false;
  return now - state.dataUpdatedAt < ALL_NODES_FRESH_TTL_MS;
}

export async function prefetchAllNodesWhenIdle(
  queryClient: QueryClient,
  options?: PrefetchAllNodesOptions,
): Promise<AllNodesIdlePrefetchResult> {
  const now = options?.now ?? Date.now();
  const key = v2exKeys.allNodes();

  if (isFreshQueryData(queryClient, now)) {
    return 'already-fresh';
  }
  if (queryClient.getQueryState(key)?.fetchStatus === 'fetching') {
    return 'already-fetching';
  }

  const canStart = options?.canStart ?? (() => AppState.currentState === 'active');
  const readDiskCache = options?.readDiskCache ?? readAllNodesDiskCache;
  const fetchNodes = options?.fetchNodes ?? nodes.list;

  const entry = await readDiskCache(now);
  if (entry && entry.items.length > 0) {
    if (!queryClient.getQueryData<NodeSummary[]>(key)?.length) {
      queryClient.setQueryData<NodeSummary[]>(key, entry.items, {
        updatedAt: entry.isFresh ? now : entry.savedAt,
      });
    }
    if (entry.isFresh) {
      return 'disk-fresh';
    }
    if (!canStart() || !onlineManager.isOnline()) {
      return 'disk-stale-offline';
    }
    try {
      await withRequestDebugSource(
        'AllNodesIdlePrefetch',
        () =>
          fetchNodes({
            onRevalidated: (freshNodes) => {
              if (freshNodes.length > 0) {
                queryClient.setQueryData<NodeSummary[]>(key, freshNodes);
              }
            },
          }),
        { onlyIfUnset: true },
      );
    } catch {
      // Silent idle prefetch failure
    }
    return 'disk-revalidating';
  }

  if (!canStart() || !onlineManager.isOnline()) {
    return 'skipped';
  }

  try {
    await queryClient.prefetchQuery({
      queryKey: key,
      queryFn: () =>
        withRequestDebugSource(
          'AllNodesIdlePrefetch',
          () =>
            fetchNodes({
              onRevalidated: (freshNodes) => {
                if (freshNodes.length > 0) {
                  queryClient.setQueryData<NodeSummary[]>(key, freshNodes);
                }
              },
            }),
          { onlyIfUnset: true },
        ),
      staleTime: QUERY_STALE_TIME.NODE,
      retry: false,
    });
  } catch {
    return 'skipped';
  }

  return queryClient.getQueryData<NodeSummary[]>(key)?.length ? 'network-prefetched' : 'skipped';
}

export function scheduleAllNodesIdlePrefetch(
  queryClient: QueryClient,
  options?: ScheduleAllNodesIdlePrefetchOptions,
): () => void {
  const initialDelayMs = options?.initialDelayMs ?? ALL_NODES_IDLE_INITIAL_DELAY_MS;
  const retryDelayMs = options?.retryDelayMs ?? ALL_NODES_IDLE_RETRY_DELAY_MS;
  const maxDefers = options?.maxDefers ?? ALL_NODES_IDLE_MAX_DEFERS;
  const scheduleIdle = options?.scheduleIdle ?? defaultScheduleIdle;
  const canStart = options?.canStart ?? (() => AppState.currentState === 'active');

  let cancelled = false;
  let defers = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let idleHandle: { cancel: () => void } | null = null;

  const scheduleAttempt = (delayMs: number) => {
    if (cancelled) return;
    timer = setTimeout(() => {
      timer = null;
      if (cancelled) return;
      if (!canStart()) {
        options?.onComplete?.('skipped');
        return;
      }
      if (queryClient.isFetching() > 0 && defers < maxDefers) {
        defers += 1;
        scheduleAttempt(retryDelayMs);
        return;
      }
      void prefetchAllNodesWhenIdle(queryClient, {
        ...options,
        canStart,
      }).then((result) => {
        if (!cancelled) {
          options?.onComplete?.(result);
        }
      });
    }, delayMs);
  };

  idleHandle = scheduleIdle(() => {
    idleHandle = null;
    scheduleAttempt(initialDelayMs);
  });

  return () => {
    cancelled = true;
    idleHandle?.cancel();
    idleHandle = null;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };
}
