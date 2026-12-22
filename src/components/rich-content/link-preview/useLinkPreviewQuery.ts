import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

import {
  fetchLinkPreviewData,
  findCachedV2exNode,
  findCachedV2exTopic,
  type LinkPreviewDataMap,
} from '@/components/rich-content/link-preview/fetchers';
import type { ParsedLinkPreview } from '@/components/rich-content/link-preview/parser';

export const LINK_PREVIEW_STALE_TIME_MS = 45 * 60 * 1000;
export const LINK_PREVIEW_GC_TIME_MS = 60 * 60 * 1000;
export const LINK_PREVIEW_MOUNT_DEBOUNCE_MS = 200;

export function getLinkPreviewQueryKey(target: ParsedLinkPreview) {
  return ['linkPreview', target.kind, target.key] as const;
}

export function useLinkPreviewQuery<T extends ParsedLinkPreview>(target: T) {
  const queryClient = useQueryClient();
  const queryKey = useMemo(
    () => ['linkPreview', target.kind, target.key] as const,
    [target.kind, target.key],
  );

  // Fast-path: check if React Query already has cached data (or V2EX cache hit)
  const syncInitialData = useMemo<LinkPreviewDataMap[T['kind']] | undefined>(() => {
    const existing = queryClient.getQueryData<LinkPreviewDataMap[T['kind']]>(queryKey);
    if (existing !== undefined) return existing;
    if (target.kind === 'v2ex_topic') {
      return findCachedV2exTopic(queryClient, target.topicId) as
        | LinkPreviewDataMap[T['kind']]
        | undefined;
    }
    if (target.kind === 'v2ex_node') {
      return findCachedV2exNode(queryClient, target.nodeName) as
        | LinkPreviewDataMap[T['kind']]
        | undefined;
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient, queryKey]);

  const [readyKey, setReadyKey] = useState<string | null>(null);
  const enabled = syncInitialData !== undefined || readyKey === target.key;

  useEffect(() => {
    if (syncInitialData !== undefined) {
      return;
    }
    const timer = setTimeout(() => {
      setReadyKey(target.key);
    }, LINK_PREVIEW_MOUNT_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [target.key, syncInitialData]);

  return useQuery<LinkPreviewDataMap[T['kind']]>({
    queryKey,
    queryFn: ({ signal }) => fetchLinkPreviewData(target, queryClient, signal),
    initialData: syncInitialData,
    enabled,
    staleTime: LINK_PREVIEW_STALE_TIME_MS,
    gcTime: LINK_PREVIEW_GC_TIME_MS,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}
