import {
  parseCanAppendFromTopicHtml,
  parseCanBoostFromTopicHtml,
  parseCanFadeFromTopicHtml,
  parseCanStickyFromTopicHtml,
  parseOnceFromHtml,
  parseTopicDetailHtml,
  parseTopicRepliesHtml,
  parseTopicSupplementsHtml,
  parseTopicTagsFromHtml,
  parseWebBlacklistFromHtml,
  parseWebTopicsHtml,
  type WebBlacklistSnapshot,
} from '@/api/parsers';
import type { PaginatedResult, Reply, TopicDetail, TopicSummary, TopicSupplement } from '@/api/types';
import {
  parseTopicPageNative,
  parseWebTopicsNative,
  type NativeTopicActionStatePayload,
  type NativeTopicPagePayload,
} from '../../modules/v2pal-html-parser';

export type ParsedTopicActionState = NativeTopicActionStatePayload & {
  tags?: string[];
  canBoost?: boolean;
  canFade?: boolean;
  canSticky?: boolean;
};

export type ParsedTopicPageBundle = Omit<NativeTopicPagePayload, 'actionState'> & {
  actionState: ParsedTopicActionState;
};

interface TopicPageBundleCacheEntry {
  html: string;
  topicId: number;
  page: number;
  promise: Promise<ParsedTopicPageBundle>;
}

const MAX_BUNDLE_CACHE_SIZE = 2;
const topicPageBundleCache: TopicPageBundleCacheEntry[] = [];

function cloneBundle(bundle: ParsedTopicPageBundle): ParsedTopicPageBundle {
  return {
    detail: bundle.detail
      ? {
          ...bundle.detail,
          supplements: bundle.detail.supplements ? [...bundle.detail.supplements] : undefined,
          tags: bundle.detail.tags ? [...bundle.detail.tags] : undefined,
        }
      : null,
    replies: {
      ...bundle.replies,
      items: [...bundle.replies.items],
    },
    actionState: {
      ...bundle.actionState,
      thankedReplyIds: [...bundle.actionState.thankedReplyIds],
      replyThanksMap: { ...bundle.actionState.replyThanksMap },
      supplements: [...bundle.actionState.supplements],
      tags: bundle.actionState.tags ? [...bundle.actionState.tags] : undefined,
    },
    blacklist: {
      ...bundle.blacklist,
      blockedMemberIds: [...bundle.blacklist.blockedMemberIds],
      ignoredTopicIds: [...bundle.blacklist.ignoredTopicIds],
    },
  };
}

function buildActionStateFromJs(
  html: string,
  topicId: number,
  parsedReplies: PaginatedResult<Reply>,
  supplements: TopicSupplement[],
): ParsedTopicActionState {
  const once = parseOnceFromHtml(html);
  const isCollected = /\/unfavorite\/topic\/\d+/i.test(html);
  const topicThankBlock =
    html.match(/<div[^>]+id=["']topic_thank["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? '';
  const isThanked =
    /class=["'][^"']*\btopic_thanked\b[^"']*["']/i.test(html) ||
    /(?:感谢已发送|thanked)/i.test(topicThankBlock);

  const thankedReplyIds: number[] = [];
  const replyThanksMap: Record<number, number> = {};
  for (const reply of parsedReplies.items) {
    if (reply.thanked) {
      thankedReplyIds.push(reply.id);
    }
    if (typeof reply.thanks === 'number' && reply.thanks > 0) {
      replyThanksMap[reply.id] = reply.thanks;
    }
  }

  return {
    once,
    isCollected,
    isThanked,
    thankedReplyIds,
    replyThanksMap,
    supplements,
    tags: parseTopicTagsFromHtml(html),
    canAppend: parseCanAppendFromTopicHtml(html, topicId),
    canBoost: parseCanBoostFromTopicHtml(html, topicId),
    canFade: parseCanFadeFromTopicHtml(html, topicId),
    canSticky: parseCanStickyFromTopicHtml(html, topicId),
  };
}

function parseTopicPageJs(html: string, topicId: number, page: number): ParsedTopicPageBundle {
  const blacklist: WebBlacklistSnapshot = parseWebBlacklistFromHtml(html);
  const detail: TopicDetail | null = parseTopicDetailHtml(html, topicId);
  const replies = parseTopicRepliesHtml(html, page);
  const supplements = detail?.supplements ?? parseTopicSupplementsHtml(html);
  const actionState = buildActionStateFromJs(html, topicId, replies, supplements);

  return {
    detail,
    replies,
    actionState,
    blacklist,
  };
}

type ItemWithAuthor = Pick<TopicSummary, 'id' | 'member'>;

/** 旧安装包的原生解析器只返回 isPro。仅在整页没有等级且网页带等级时补齐。 */
function restoreLegacyProTiers(
  html: string,
  items: ItemWithAuthor[],
  parseItems: () => ItemWithAuthor[],
): void {
  if (
    !items.some((item) => item.member?.isPro) ||
    items.some((item) => item.member?.proTier !== undefined) ||
    !/\bpro-t\d+/i.test(html)
  ) {
    return;
  }

  // 原生和 JS 的过滤及排序可能不同，按主题或回复 ID 匹配，只补等级。
  const tiers = new Map<number, number>();
  for (const { id, member } of parseItems()) {
    if (member?.proTier) tiers.set(id, member.proTier);
  }
  for (const { id, member } of items) {
    const tier = tiers.get(id);
    if (tier && member?.isPro) member.proTier = tier;
  }
}

/** 旧安装包的原生解析器不返回 isPinned。仅在整页无置顶标记且网页含 item-pinned 时补齐。 */
function restoreLegacyPinnedTopics(
  html: string,
  items: TopicSummary[],
  parseItems: () => TopicSummary[],
): void {
  if (
    items.length === 0 ||
    items.some((item) => item.isPinned) ||
    !/(?:^|["'\s])item-pinned(?:["'\s]|$)/i.test(html)
  ) {
    return;
  }

  const pinnedIds = new Set<number>();
  for (const item of parseItems()) {
    if (item.isPinned) pinnedIds.add(item.id);
  }
  if (pinnedIds.size === 0) return;

  for (const item of items) {
    if (pinnedIds.has(item.id)) {
      item.isPinned = true;
    }
  }
}

function scheduleShadowVerifyTopicPage(
  html: string,
  topicId: number,
  page: number,
  nativeBundle: ParsedTopicPageBundle,
): void {
  if (!__DEV__ || process.env.EXPO_PUBLIC_VERIFY_NATIVE_PARSER !== '1') return;
  setTimeout(() => {
    const jsBundle = parseTopicPageJs(html, topicId, page);
    const diffs: string[] = [];
    if ((nativeBundle.detail?.title ?? null) !== (jsBundle.detail?.title ?? null)) {
      diffs.push(`detail.title: "${nativeBundle.detail?.title}" !== "${jsBundle.detail?.title}"`);
    }
    if (nativeBundle.replies.items.length !== jsBundle.replies.items.length) {
      diffs.push(
        `replies.length: ${nativeBundle.replies.items.length} !== ${jsBundle.replies.items.length}`,
      );
    }
    if (nativeBundle.replies.replyThreadStyle !== jsBundle.replies.replyThreadStyle) {
      diffs.push(
        `replyThreadStyle: ${nativeBundle.replies.replyThreadStyle} !== ${jsBundle.replies.replyThreadStyle}`,
      );
    }
    if (nativeBundle.actionState.once !== jsBundle.actionState.once) {
      diffs.push(`actionState.once mismatch`);
    }
    if (diffs.length > 0) {
      console.warn(`[V2PalHtmlParser] Shadow diff for topic ${topicId}:`, diffs);
    }
  }, 0);
}

/**
 * 解析 V2EX 主题页 HTML（iOS 优先使用原生 libxml2、Android 优先使用原生 Jsoup 后台线程单次建树，其他情况或异常时自动回退 JS）。
 * 同一份 HTML 的 detail / replies / actionState / blacklist 共享同一次后台解析 Promise。
 */
export async function parseTopicPageAsync(
  html: string,
  topicId: number,
  page = 1,
): Promise<ParsedTopicPageBundle> {
  for (let i = 0; i < topicPageBundleCache.length; i += 1) {
    const entry = topicPageBundleCache[i];
    if (entry.html === html && entry.topicId === topicId && entry.page === page) {
      return cloneBundle(await entry.promise);
    }
  }

  const task = (async (): Promise<ParsedTopicPageBundle> => {
    const nativeResult = await parseTopicPageNative(html, topicId, page);
    if (nativeResult) {
      const tags = parseTopicTagsFromHtml(html);
      const enrichedBundle: ParsedTopicPageBundle = {
        ...nativeResult,
        detail: nativeResult.detail
          ? {
              ...nativeResult.detail,
              tags: tags.length > 0 ? tags : undefined,
            }
          : null,
        actionState: {
          ...nativeResult.actionState,
          tags,
          canBoost: parseCanBoostFromTopicHtml(html, topicId),
          canFade: parseCanFadeFromTopicHtml(html, topicId),
          canSticky: parseCanStickyFromTopicHtml(html, topicId),
        },
      };
      if (!enrichedBundle.detail?.member?.proTier) {
        const { replies } = enrichedBundle;
        restoreLegacyProTiers(
          html,
          replies.items,
          () => parseTopicRepliesHtml(html, replies.page).items,
        );
      }
      scheduleShadowVerifyTopicPage(html, topicId, page, enrichedBundle);
      return enrichedBundle;
    }
    return parseTopicPageJs(html, topicId, page);
  })();

  if (topicPageBundleCache.length >= MAX_BUNDLE_CACHE_SIZE) {
    topicPageBundleCache.shift();
  }
  topicPageBundleCache.push({ html, topicId, page, promise: task });

  try {
    return cloneBundle(await task);
  } catch (err) {
    const idx = topicPageBundleCache.findIndex((entry) => entry.promise === task);
    if (idx >= 0) {
      topicPageBundleCache.splice(idx, 1);
    }
    throw err;
  }
}

export async function parseWebTopicsAsync(
  html: string,
  page: number,
  defaultNode?: { name: string; title?: string },
): Promise<PaginatedResult<TopicSummary>> {
  const nativeResult = await parseWebTopicsNative(html, page, defaultNode);
  if (nativeResult) {
    let jsItems: TopicSummary[] | null = null;
    const getJsItems = () => (jsItems ??= parseWebTopicsHtml(html, page, defaultNode).items);
    restoreLegacyProTiers(html, nativeResult.items, getJsItems);
    restoreLegacyPinnedTopics(html, nativeResult.items, getJsItems);
    return nativeResult;
  }
  return parseWebTopicsHtml(html, page, defaultNode);
}
