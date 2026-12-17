import { V2exApiError } from '@/api/client';
import { parseContentLength, startRequestDebugLog } from '@/api/requestDebugLogger';
import type { PaginatedResult, TopicSummary } from '@/api/types';
import { SEARCH_PAGE_SIZE } from '@/api/web/runtime';
import type { SearchSortMode } from '@/api/web/types';

interface Sov2exHit {
  _id: string;
  _source: {
    id: number;
    title: string;
    content?: string;
    member?: string;
    replies?: number;
    created?: string;
  };
}

interface Sov2exResponse {
  total?: number;
  hits?: Sov2exHit[];
}

export const webSearch = {
  /** GET https://www.sov2ex.com/api/search */
  async topics(
    query: string,
    page = 1,
    sort: SearchSortMode = 'sumup',
  ): Promise<PaginatedResult<TopicSummary>> {
    const trimmed = query.trim();
    if (!trimmed) {
      return { items: [], page: 1, hasMore: false, source: 'web' };
    }

    const from = (page - 1) * SEARCH_PAGE_SIZE;
    const url = `https://www.sov2ex.com/api/search?q=${encodeURIComponent(trimmed)}&from=${from}&size=${SEARCH_PAGE_SIZE}&sort=${sort}`;

    const reqLog = startRequestDebugLog('SEARCH', 'GET', url);
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { Accept: 'application/json' },
      });
    } catch (err) {
      reqLog?.fail(err);
      throw err;
    }

    const headerBytes = parseContentLength(res.headers);

    if (!res.ok) {
      reqLog?.finish({ status: res.status, bytes: headerBytes });
      throw new V2exApiError(`搜索服务暂不可用 (${res.status})`, res.status, 'API_ERROR');
    }

    const json = (await res.json()) as Sov2exResponse;
    const hits = json.hits ?? [];
    const total = json.total ?? 0;
    reqLog?.finish({
      status: res.status,
      bytes: headerBytes,
      note: `${hits.length}/${total} hits`,
    });

    const items: TopicSummary[] = hits.map((hit) => {
      const src = hit._source;
      const parsedTime = src.created ? Date.parse(src.created) : NaN;
      const created = Number.isNaN(parsedTime) ? 0 : Math.floor(parsedTime / 1000);
      return {
        id: src.id || Number(hit._id),
        title: src.title ?? '',
        content: src.content,
        replies: src.replies ?? 0,
        created,
        member: src.member ? { username: src.member } : undefined,
      };
    });

    return {
      items,
      page,
      hasMore: from + items.length < total && items.length >= SEARCH_PAGE_SIZE,
      source: 'web',
    };
  },
} as const;
