import type { getWebSession } from '@/api/client';
import type { ParsedTopicPageBundle } from '@/api/nativeHtmlParser';
import type { BalanceInfo, WebBlacklistSnapshot } from '@/api/parsers';
import type { TopicDetail, TopicSupplement } from '@/api/types';

export interface SigninInfo {
  isRateLimited: boolean;
  formUnavailable: boolean;
  alreadyLoggedIn?: boolean;
  alreadyLoggedInUsername?: string;
  captchaDataUri?: string;
  once?: string;
  next: string;
  usernameField?: string;
  passwordField?: string;
  codeField?: string;
  problem?: string;
  signinHost?: string;
}

export interface SigninParams {
  username: string;
  password: string;
  code: string;
  once: string;
  next?: string;
  usernameField: string;
  passwordField: string;
  codeField: string;
  signinHost?: string;
}

export interface WebSessionIdentity {
  username: string;
  avatar?: string;
  once?: string;
  cookie?: string;
}

export type SigninResult =
  | { requires2fa: true; once: string; signinHost?: string }
  | { requires2fa: false; session: WebSessionIdentity };

export interface TwoStepSigninParams {
  code: string;
  once: string;
  signinHost?: string;
}

export type TwoStepSigninResult =
  { ok: true; session: WebSessionIdentity } | { ok: false; message: string; nextOnce?: string };

export interface SolanaNonceResponse {
  domain: string;
  uri: string;
  statement: string;
  version: string;
  chainId: string;
  nonce: string;
  issuedAt: string;
  expirationTime: string;
  signinHost: string;
}

export interface SolanaSigninParams {
  publicKey: string;
  message: string;
  signatureHex: string;
  signinHost?: string;
}

export interface TopicActionState {
  supplements?: TopicSupplement[];
  tags?: string[];
  canAppend?: boolean;
  canBoost?: boolean;
  canFade?: boolean;
  canSticky?: boolean;
  once?: string;
  isCollected: boolean;
  isThanked: boolean;
  thankedReplyIds: number[];
  replyThanksMap: Record<number, number>;
}

export interface MemberActionState {
  memberId?: number;
  once?: string;
  isFollowing: boolean;
  isBlocked: boolean;
  dauRank?: number;
  balance?: BalanceInfo;
}

export interface MemberWebProfileMeta {
  dauRank?: number;
  balance?: BalanceInfo;
}

export interface NodeActionState {
  nodeId?: number;
  once?: string;
  isFavorite: boolean;
}

export interface ToggleBlockParams {
  username?: string;
  memberId?: number;
  currentlyBlocked: boolean;
}

export interface CreateTopicParams {
  title: string;
  content: string;
  nodeName: string;
  syntax?: 'default' | 'markdown';
}

export interface CreateTopicResult {
  topicId?: number;
  topic?: TopicDetail;
}

export interface AppendTopicParams {
  content: string;
  syntax?: 'default' | 'markdown';
}

export interface AppendTopicResult {
  supplements: TopicSupplement[];
  canAppend: boolean;
}

export interface BoostTopicResult {
  canBoost: boolean;
  message?: string;
}

export interface FadeTopicResult {
  canFade: boolean;
  message?: string;
}

export interface StickyTopicResult {
  canSticky: boolean;
  message?: string;
}

export type SearchSortMode = 'sumup' | 'created';

export type WebBlacklistListener = (snapshot: {
  blockedMemberIds: number[];
  ignoredTopicIds: number[];
}) => void;

export type WebBalanceListener = (balance: BalanceInfo) => void;

export interface PassiveBalanceEntry {
  balance: BalanceInfo;
  fetchedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

export interface PassiveBlacklistEntry {
  snapshot: WebBlacklistSnapshot;
  fetchedAt: number;
  sessionRef: ReturnType<typeof getWebSession>;
}

export interface TopicReplySubmissionEntry {
  topicId: number;
  page: number;
  bundle: ParsedTopicPageBundle;
  sessionRef: ReturnType<typeof getWebSession>;
  at: number;
}
