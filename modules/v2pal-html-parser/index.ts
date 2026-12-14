import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import type { WebBlacklistSnapshot } from '@/api/parsers';
import type {
  PaginatedResult,
  Reply,
  TopicDetail,
  TopicSummary,
  TopicSupplement,
} from '@/api/types';

export interface NativeTopicActionStatePayload {
  once?: string;
  isCollected: boolean;
  isThanked: boolean;
  thankedReplyIds: number[];
  replyThanksMap: Record<number, number>;
  supplements: TopicSupplement[];
  canAppend: boolean;
}

export interface NativeTopicPagePayload {
  detail: TopicDetail | null;
  replies: PaginatedResult<Reply>;
  actionState: NativeTopicActionStatePayload;
  blacklist: WebBlacklistSnapshot;
}

interface V2PalHtmlParserNativeModule {
  parseTopicPageJson(html: string, topicId: number, page: number): Promise<string>;
  parseWebTopicsJson(
    html: string,
    page: number,
    defaultNodeName?: string | null,
    defaultNodeTitle?: string | null,
  ): Promise<string>;
}

const nativeModule =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<V2PalHtmlParserNativeModule>('V2PalHtmlParser')
    : null;

export function isNativeHtmlParserAvailable(): boolean {
  return nativeModule !== null;
}

export async function parseTopicPageNative(
  html: string,
  topicId: number,
  page: number,
): Promise<NativeTopicPagePayload | null> {
  if (!nativeModule || !html) return null;
  try {
    const json = await nativeModule.parseTopicPageJson(html, topicId, page);
    if (!json) return null;
    return JSON.parse(json) as NativeTopicPagePayload;
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalHtmlParser] Native parseTopicPage failed, falling back to JS:', err);
    }
    return null;
  }
}

export async function parseWebTopicsNative(
  html: string,
  page: number,
  defaultNode?: { name: string; title?: string },
): Promise<PaginatedResult<TopicSummary> | null> {
  if (!nativeModule || !html) return null;
  try {
    const json = await nativeModule.parseWebTopicsJson(
      html,
      page,
      defaultNode?.name ?? null,
      defaultNode?.title ?? null,
    );
    if (!json) return null;
    return JSON.parse(json) as PaginatedResult<TopicSummary>;
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalHtmlParser] Native parseWebTopics failed, falling back to JS:', err);
    }
    return null;
  }
}
