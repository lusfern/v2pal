import type { BalanceInfo } from '@/api/parsers';
import type { Member } from '@/api/types';

export interface ResolveDrawerProfileInput {
  accountKey: string;
  activeUsername?: string;
  localAvatar?: string;
  member?: Member;
  isMemberError: boolean;
  hasWebSession: boolean;
  webSessionExpired: boolean;
  liveBalance?: BalanceInfo | null;
  cachedBalance?: BalanceInfo | null;
  isBalancePending: boolean;
}

export interface DrawerProfileViewState {
  avatarUri?: string;
  avatarRecyclingKey: string;
  usernameText?: string;
  showUsernameSkeleton: boolean;
  subtitleText?: string;
  subtitleTone: 'secondary' | 'tertiary';
  showSubtitleSkeleton: boolean;
  reserveBalanceSlot: boolean;
  displayBalance: BalanceInfo | null;
  showBalanceSkeleton: boolean;
}

function nonEmptyTrimmed(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

/**
 * 计算抽屉顶部用户资料区的稳定渲染状态：
 * - 始终为副标题（签名 / 第 N 号会员）和网页态余额胶囊保留固定行高槽位，
 *   避免打开抽屉后 `useCurrentMember` / `useMyBalance` 异步返回时撑高头部导致整体下移；
 * - 头像 `recyclingKey` 绑定账号隔离键（而非图片 URL），确保同账号头像刷新不闪灰、切换账号立即清空旧图。
 */
export function resolveDrawerProfileState(
  input: ResolveDrawerProfileInput,
): DrawerProfileViewState {
  const avatarUri = nonEmptyTrimmed(input.member?.avatar) ?? nonEmptyTrimmed(input.localAvatar);
  const avatarRecyclingKey = nonEmptyTrimmed(input.accountKey) ?? 'guest';

  const waitingForMember = !input.member && !input.isMemberError;
  const resolvedUsername =
    nonEmptyTrimmed(input.member?.username) ?? nonEmptyTrimmed(input.activeUsername);
  const showUsernameSkeleton = !resolvedUsername && waitingForMember;
  const usernameText = resolvedUsername ?? (waitingForMember ? undefined : '已登录');

  const bioOrTagline =
    nonEmptyTrimmed(input.member?.tagline) ?? nonEmptyTrimmed(input.member?.bio);
  const memberIdText =
    !bioOrTagline && typeof input.member?.id === 'number' && input.member.id > 0
      ? `第 ${input.member.id} 号会员`
      : undefined;
  const subtitleText = bioOrTagline ?? memberIdText;
  const subtitleTone: 'secondary' | 'tertiary' = bioOrTagline ? 'secondary' : 'tertiary';
  const showSubtitleSkeleton = !subtitleText && waitingForMember;

  const reserveBalanceSlot = input.hasWebSession;
  const displayBalance = reserveBalanceSlot
    ? (input.liveBalance ?? input.cachedBalance ?? null)
    : null;
  const showBalanceSkeleton =
    reserveBalanceSlot && !displayBalance && !input.webSessionExpired && input.isBalancePending;

  return {
    avatarUri,
    avatarRecyclingKey,
    usernameText,
    showUsernameSkeleton,
    subtitleText,
    subtitleTone,
    showSubtitleSkeleton,
    reserveBalanceSlot,
    displayBalance,
    showBalanceSkeleton,
  };
}
