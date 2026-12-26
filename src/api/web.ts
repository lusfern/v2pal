import { buildSolanaSiwsMessage, webAuth } from '@/api/web/auth';
import { webMembers } from '@/api/web/members';
import { webNodes } from '@/api/web/nodes';
import { webNotifications } from '@/api/web/notifications';
import {
  clearWebRuntimeCaches,
  consumeTopicReplySubmission,
  extractSubmittedReplyFromHtml,
  getCachedWebOnce,
  invalidateSessionOnce,
  invalidateTopicPageCache,
  subscribeWebBalance,
  subscribeWebBlacklist,
  verifyPassiveWebSession,
} from '@/api/web/runtime';
import { webSearch } from '@/api/web/search';
import { webSettings } from '@/api/web/settings';
import { webTopics } from '@/api/web/topics';

export type {
  AppendTopicParams,
  AppendTopicResult,
  BoostTopicResult,
  CreateTopicParams,
  CreateTopicResult,
  FadeTopicResult,
  MemberActionState,
  MemberWebProfileMeta,
  NodeActionState,
  SearchSortMode,
  SigninInfo,
  SigninParams,
  SigninResult,
  SolanaNonceResponse,
  SolanaSigninParams,
  StickyTopicResult,
  ToggleBlockParams,
  TopicActionState,
  TwoStepSigninParams,
  TwoStepSigninResult,
  WebBalanceListener,
  WebBlacklistListener,
  WebSessionIdentity,
} from '@/api/web/types';

export {
  buildSolanaSiwsMessage,
  clearWebRuntimeCaches,
  consumeTopicReplySubmission,
  extractSubmittedReplyFromHtml,
  getCachedWebOnce,
  invalidateSessionOnce,
  invalidateTopicPageCache,
  subscribeWebBalance,
  subscribeWebBlacklist,
  verifyPassiveWebSession,
};

/**
 * 网页端 & 第三方公开通道（参考 liaoliao666/v2ex 网页服务方式）：
 * 承接官方 API 未提供的能力（发帖、用户历史回复、全站搜索）及无 Token 时的分页/提醒/回复兜底。
 */
export const web = {
  auth: webAuth,
  topics: webTopics,
  members: webMembers,
  notifications: webNotifications,
  nodes: webNodes,
  search: webSearch,
  settings: webSettings,
} as const;
