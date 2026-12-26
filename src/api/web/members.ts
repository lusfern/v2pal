import { getWebSession, requestWeb, V2exApiError } from '@/api/client';
import { parseWebTopicsAsync } from '@/api/nativeHtmlParser';
import {
  parseBalanceFromHtml,
  parseDailyCheckinAmountFromBalanceHtml,
  parseDailyMissionHtml,
  parseMemberBalanceFromHtml,
  parseMemberDauRankFromHtml,
  parseMemberRepliesHtml,
  parseMyNodesHtml,
  parseOnceFromHtml,
  type BalanceInfo,
  type DailyCheckinResult,
  type DailyCheckinStatus,
  type WebBlacklistSnapshot,
} from '@/api/parsers';
import type { MemberRepliesResult, NodeSummary, PaginatedResult, TopicSummary } from '@/api/types';
import {
  assertActionOnce,
  assertNotCloudflare,
  assertWebLoggedIn,
  captureWebPageMeta,
  emitWebBlacklistIfPresent,
  fetchDailyMissionPageHtml,
  fetchHomePageHtml,
  getActiveSignedInMetaRequest,
  getLatestPassiveBalance,
  getLatestPassiveBlacklist,
  invalidateSessionOnce,
  isRecoverableAuthGateHtml,
  PASSIVE_META_TTL_MS,
  requestSignedInWeb,
  resolveSessionOnce,
  withWebMutationLock,
} from '@/api/web/runtime';
import type {
  MemberActionState,
  MemberWebProfileMeta,
  ToggleBlockParams,
} from '@/api/web/types';

export const webMembers = {
  /** GET /member/:username/replies?p=:page */
  async replies(username: string, page = 1): Promise<MemberRepliesResult> {
    const html = await requestWeb(`/member/${encodeURIComponent(username)}/replies?p=${page}`);
    return parseMemberRepliesHtml(html, page);
  },

  /** GET /my/topics?p=:page 我收藏的主题 */
  async favoriteTopics(page = 1): Promise<PaginatedResult<TopicSummary>> {
    const html = await requestSignedInWeb(`/my/topics?p=${page}`);
    assertNotCloudflare(html);
    assertWebLoggedIn(html);
    captureWebPageMeta(html);
    return parseWebTopicsAsync(html, page);
  },

  /** GET /my/nodes 我收藏的节点 */
  async favoriteNodes(): Promise<NodeSummary[]> {
    const html = await requestSignedInWeb('/my/nodes');
    assertNotCloudflare(html);
    assertWebLoggedIn(html);
    captureWebPageMeta(html);
    return parseMyNodesHtml(html);
  },

  /** GET /member/:username 解析当前用户对该成员的关注状态、屏蔽状态与 once */
  async actionState(username: string): Promise<MemberActionState> {
    const html = await requestSignedInWeb(`/member/${encodeURIComponent(username)}`);
    assertNotCloudflare(html);
    assertWebLoggedIn(html);
    captureWebPageMeta(html);
    const followMatch = html.match(/\/(un)?follow\/(\d+)\?once=(\d+)/i);
    const blockMatch = html.match(/\/(un)?block\/(\d+)\?(?:once|t)=([^"'&\s]+)/i);
    const memberNumberMatch = html.match(/V2EX\s*第\s*(\d+)/i);
    const isFollowing = Boolean(followMatch?.[1]) || /\/unfollow\/\d+/i.test(html);
    const isBlocked =
      Boolean(blockMatch?.[1]) ||
      /\/unblock\/\d+/i.test(html) ||
      /value=["']\s*unblock\s*["']/i.test(html);
    const memberId = followMatch?.[2]
      ? Number(followMatch[2])
      : blockMatch?.[2]
        ? Number(blockMatch[2])
        : memberNumberMatch?.[1]
          ? Number(memberNumberMatch[1])
          : undefined;
    const once = followMatch?.[3] ?? parseOnceFromHtml(html);
    const dauRank = parseMemberDauRankFromHtml(html);
    const balance = parseMemberBalanceFromHtml(html);
    return {
      memberId,
      once,
      isFollowing,
      isBlocked,
      ...(dauRank !== undefined ? { dauRank } : {}),
      ...(balance ? { balance } : {}),
    };
  },

  /** GET /member/:username 公开解析成员今日活跃度排名与公开余额（无需登录） */
  async profileMeta(username: string): Promise<MemberWebProfileMeta> {
    const html = await requestWeb(`/member/${encodeURIComponent(username)}`);
    assertNotCloudflare(html);
    const dauRank = parseMemberDauRankFromHtml(html);
    const balance = parseMemberBalanceFromHtml(html);
    return {
      ...(dauRank !== undefined ? { dauRank } : {}),
      ...(balance ? { balance } : {}),
    };
  },

  /** GET / 或 /recent 提取当前账号的 blocked 与 ignored_topics 列表 */
  async blacklist(options?: { force?: boolean }): Promise<WebBlacklistSnapshot> {
    const sessionRef = getWebSession();
    const readFreshPassiveBlacklist = (): WebBlacklistSnapshot | null => {
      const latestPassiveBlacklist = getLatestPassiveBlacklist();
      if (
        !options?.force &&
        latestPassiveBlacklist &&
        latestPassiveBlacklist.sessionRef === sessionRef &&
        Date.now() - latestPassiveBlacklist.fetchedAt < PASSIVE_META_TTL_MS
      ) {
        return {
          hasBlacklistMarker: true,
          blockedMemberIds: [...latestPassiveBlacklist.snapshot.blockedMemberIds],
          ignoredTopicIds: [...latestPassiveBlacklist.snapshot.ignoredTopicIds],
        };
      }
      return null;
    };

    const cachedPassive = readFreshPassiveBlacklist();
    if (cachedPassive) {
      return cachedPassive;
    }

    const activeSignedInMetaRequest = getActiveSignedInMetaRequest();
    if (
      !options?.force &&
      activeSignedInMetaRequest &&
      activeSignedInMetaRequest.sessionRef === sessionRef
    ) {
      await activeSignedInMetaRequest.promise;
      const afterInFlight = readFreshPassiveBlacklist();
      if (afterInFlight) {
        return afterInFlight;
      }
    }

    const homeHtml = await fetchHomePageHtml({ bypassCache: options?.force });
    assertNotCloudflare(homeHtml);
    assertWebLoggedIn(homeHtml);
    let snapshot = captureWebPageMeta(homeHtml).blacklist;

    if (!snapshot.hasBlacklistMarker) {
      const recentHtml = await requestSignedInWeb('/recent', { refererPath: '/' });
      assertNotCloudflare(recentHtml);
      assertWebLoggedIn(recentHtml);
      snapshot = captureWebPageMeta(recentHtml).blacklist;
    }

    return snapshot;
  },

  /** GET /block/:memberId?once=:once 或 /unblock/:memberId?once=:once 同步网页端屏蔽状态 */
  async toggleBlock({ username, memberId, currentlyBlocked }: ToggleBlockParams): Promise<boolean> {
    const actionType: 'unblock' | 'block' = currentlyBlocked ? 'unblock' : 'block';
    const expectedBlocked = !currentlyBlocked;

    if (username) {
      const memberPath = `/member/${encodeURIComponent(username)}`;
      const pageHtml = await requestSignedInWeb(memberPath);
      assertNotCloudflare(pageHtml);
      assertWebLoggedIn(pageHtml);

      const hasUnblock = /\/unblock\/\d+/i.test(pageHtml);
      const hasBlock = /\/block\/\d+/i.test(pageHtml);
      if (expectedBlocked && hasUnblock) {
        return true;
      }
      if (!expectedBlocked && hasBlock && !hasUnblock) {
        return false;
      }

      const exactMatch = pageHtml.match(
        new RegExp(`(\\/${actionType}\\/\\d+\\?(?:once|t)=[^"'\\s)]+)`, 'i'),
      );
      const anyBlockMatch = pageHtml.match(/\/(?:un)?block\/(\d+)\?(?:once|t)=([^"'\s)]+)/i);
      const followMatch = pageHtml.match(/\/(?:un)?follow\/(\d+)\?once=(\d+)/i);
      const memberNumberMatch = pageHtml.match(/V2EX\s*第\s*(\d+)/i);

      let requestPath: string;
      if (exactMatch?.[1]) {
        requestPath = exactMatch[1].replace(/&amp;/g, '&');
      } else {
        const resolvedId =
          (anyBlockMatch?.[1] ? Number(anyBlockMatch[1]) : undefined) ??
          (followMatch?.[1] ? Number(followMatch[1]) : undefined) ??
          (memberNumberMatch?.[1] ? Number(memberNumberMatch[1]) : undefined) ??
          memberId;
        const freshOnce = followMatch?.[2] ?? parseOnceFromHtml(pageHtml);
        if (!resolvedId || !freshOnce) {
          throw new V2exApiError('无法获取屏蔽操作凭证，请刷新后重试', 400, 'API_ERROR');
        }
        requestPath = `/${actionType}/${resolvedId}?once=${encodeURIComponent(freshOnce)}`;
      }

      const resHtml = await requestWeb(requestPath, {
        method: 'GET',
        refererPath: memberPath,
      });
      assertNotCloudflare(resHtml);
      assertWebLoggedIn(resHtml);
      emitWebBlacklistIfPresent(resHtml);
      return expectedBlocked;
    }

    if (memberId && memberId > 0) {
      const homeHtml = await requestSignedInWeb('/');
      assertNotCloudflare(homeHtml);
      assertWebLoggedIn(homeHtml);
      const once = parseOnceFromHtml(homeHtml);
      assertActionOnce(homeHtml, once, '无法获取屏蔽操作凭证，请刷新后重试');

      const resHtml = await requestWeb(
        `/${actionType}/${memberId}?once=${encodeURIComponent(once)}`,
        {
          method: 'GET',
          refererPath: '/',
        },
      );
      assertNotCloudflare(resHtml);
      assertWebLoggedIn(resHtml);
      emitWebBlacklistIfPresent(resHtml);
      return expectedBlocked;
    }

    throw new V2exApiError('缺少目标用户信息，无法同步屏蔽状态', 400, 'API_ERROR');
  },

  /** GET /settings/reset/blocked?once=:once 清除 V2EX 账号的全部屏蔽用户 */
  async resetBlocked(): Promise<void> {
    const homeHtml = await requestSignedInWeb('/');
    assertNotCloudflare(homeHtml);
    assertWebLoggedIn(homeHtml);
    const once = parseOnceFromHtml(homeHtml);
    assertActionOnce(homeHtml, once, '无法获取操作凭证，请刷新后重试');

    const resHtml = await requestWeb(`/settings/reset/blocked?once=${encodeURIComponent(once)}`, {
      method: 'GET',
      refererPath: '/settings/block',
    });
    assertNotCloudflare(resHtml);
    assertWebLoggedIn(resHtml);
    emitWebBlacklistIfPresent(resHtml);
  },

  /** GET /follow/:memberId?once=:once 或 /unfollow/:memberId?once=:once 关注/取消关注用户 */
  async toggleFollow(
    username: string,
    currentlyFollowing: boolean,
    memberIdOverride?: number,
    onceOverride?: string,
  ): Promise<boolean> {
    return withWebMutationLock(async () => {
      const memberPath = `/member/${encodeURIComponent(username)}`;
      const expectedFollowing = !currentlyFollowing;
      const actionType: 'unfollow' | 'follow' = currentlyFollowing ? 'unfollow' : 'follow';
      const unfollowRegex = /\/unfollow\/\d+/i;
      const followRegex = /\/follow\/\d+/i;

      const verifyFollowHtml = (resHtml: string): boolean => {
        const nowFollowing = unfollowRegex.test(resHtml);
        const nowUnfollowing = followRegex.test(resHtml) && !nowFollowing;
        return (expectedFollowing && nowFollowing) || (!expectedFollowing && nowUnfollowing);
      };

      const executeFromPageHtml = async (pageHtml: string): Promise<boolean> => {
        const exactMatch = pageHtml.match(new RegExp(`(\\/${actionType}\\/\\d+\\?once=\\d+)`, 'i'));
        const anyFollowMatch = pageHtml.match(/\/(?:un)?follow\/(\d+)\?once=(\d+)/i);

        let requestPath: string;
        if (exactMatch?.[1]) {
          requestPath = exactMatch[1];
        } else {
          const resolvedId = anyFollowMatch?.[1] ? Number(anyFollowMatch[1]) : memberIdOverride;
          const freshOnce = anyFollowMatch?.[2] ?? parseOnceFromHtml(pageHtml);
          if (!resolvedId || !freshOnce) {
            throw new V2exApiError('无法获取关注操作凭证，请刷新后重试', 400, 'API_ERROR');
          }
          requestPath = `/${actionType}/${resolvedId}?once=${encodeURIComponent(freshOnce)}`;
        }

        const resHtml = await requestWeb(requestPath, {
          method: 'GET',
          refererPath: memberPath,
        });
        assertNotCloudflare(resHtml);
        assertWebLoggedIn(resHtml);
        const meta = captureWebPageMeta(resHtml);
        if (!meta.once) {
          invalidateSessionOnce();
        }

        return expectedFollowing;
      };

      const candidateOnce = resolveSessionOnce(onceOverride);
      if (memberIdOverride && candidateOnce) {
        const resHtml = await requestWeb(
          `/${actionType}/${memberIdOverride}?once=${encodeURIComponent(candidateOnce)}`,
          {
            method: 'GET',
            refererPath: memberPath,
          },
        );
        assertNotCloudflare(resHtml);
        if (!isRecoverableAuthGateHtml(resHtml)) {
          assertWebLoggedIn(resHtml);

          if (verifyFollowHtml(resHtml)) {
            const meta = captureWebPageMeta(resHtml);
            if (!meta.once) {
              invalidateSessionOnce();
            }
            return expectedFollowing;
          }

          if (followRegex.test(resHtml) || unfollowRegex.test(resHtml)) {
            return executeFromPageHtml(resHtml);
          }
        } else {
          invalidateSessionOnce();
        }
      }

      const pageHtml = await requestSignedInWeb(memberPath);
      assertNotCloudflare(pageHtml);
      assertWebLoggedIn(pageHtml);
      captureWebPageMeta(pageHtml);
      return executeFromPageHtml(pageHtml);
    });
  },

  /** GET /mission/daily 或 /balance 解析当前账号金/银/铜币余额与未读提醒数 */
  async balance(options?: { force?: boolean }): Promise<BalanceInfo | null> {
    const sessionRef = getWebSession();
    const readFreshPassiveBalance = (): BalanceInfo | null => {
      const latestPassiveBalance = getLatestPassiveBalance();
      if (
        !options?.force &&
        latestPassiveBalance &&
        latestPassiveBalance.sessionRef === sessionRef &&
        Date.now() - latestPassiveBalance.fetchedAt < PASSIVE_META_TTL_MS
      ) {
        return latestPassiveBalance.balance;
      }
      return null;
    };

    const cachedPassive = readFreshPassiveBalance();
    if (cachedPassive) {
      return cachedPassive;
    }

    const activeSignedInMetaRequest = getActiveSignedInMetaRequest();
    if (
      !options?.force &&
      activeSignedInMetaRequest &&
      activeSignedInMetaRequest.sessionRef === sessionRef
    ) {
      await activeSignedInMetaRequest.promise;
      const afterInFlight = readFreshPassiveBalance();
      if (afterInFlight) {
        return afterInFlight;
      }
    }

    const dailyMissionHtml = await fetchDailyMissionPageHtml({ bypassCache: options?.force });
    assertNotCloudflare(dailyMissionHtml);
    assertWebLoggedIn(dailyMissionHtml);
    const fromDailyMission = parseBalanceFromHtml(dailyMissionHtml);
    if (fromDailyMission) {
      return fromDailyMission;
    }

    const balanceHtml = await requestSignedInWeb('/balance');
    assertNotCloudflare(balanceHtml);
    assertWebLoggedIn(balanceHtml);
    captureWebPageMeta(balanceHtml);
    return parseBalanceFromHtml(balanceHtml);
  },

  /** GET /mission/daily 检查当前账号今日签到状态 */
  async checkinStatus(): Promise<DailyCheckinStatus> {
    const html = await requestSignedInWeb('/mission/daily');
    assertNotCloudflare(html);
    assertWebLoggedIn(html);
    captureWebPageMeta(html);
    return parseDailyMissionHtml(html);
  },

  /**
   * 每日签到领取铜币（参考 liaoliao666/v2ex servicies/member.ts checkin）：
   * 1. GET /mission/daily 解析领取链接 `/mission/daily/redeem?once=...`
   * 2. GET /mission/daily/redeem?once=... 验证 `li.fa.fa-ok-sign` / 领取成功标记
   * 3. GET /balance 解析最新一条「每日登录」奖励铜币数与最新余额
   */
  async checkin(): Promise<DailyCheckinResult> {
    const missionHtml = await requestSignedInWeb('/mission/daily');
    assertNotCloudflare(missionHtml);
    assertWebLoggedIn(missionHtml);

    const status = parseDailyMissionHtml(missionHtml);
    if (!status.redeemPath) {
      if (status.checkedIn) {
        return {
          checkedIn: true,
          alreadyCheckedIn: true,
          amount: 0,
          streakDays: status.streakDays,
        };
      }
      throw new V2exApiError('未能获取签到链接，请稍后重试', 400, 'API_ERROR');
    }

    const redeemHtml = await requestWeb(status.redeemPath, {
      method: 'GET',
      refererPath: '/mission/daily',
    });
    assertNotCloudflare(redeemHtml);
    assertWebLoggedIn(redeemHtml);

    const redeemedStatus = parseDailyMissionHtml(redeemHtml);
    if (!redeemedStatus.checkedIn) {
      throw new V2exApiError('签到失败，请稍后重试', 400, 'API_ERROR');
    }

    let amount = 0;
    let balance: BalanceInfo | null = null;
    try {
      const balanceHtml = await requestWeb('/balance', {
        refererPath: '/mission/daily',
      });
      assertNotCloudflare(balanceHtml);
      assertWebLoggedIn(balanceHtml);
      amount = parseDailyCheckinAmountFromBalanceHtml(balanceHtml);
      balance = parseBalanceFromHtml(balanceHtml);
    } catch {
      // 签到已成功，忽略余额页查询异常
    }

    return {
      checkedIn: true,
      alreadyCheckedIn: false,
      amount,
      streakDays: redeemedStatus.streakDays ?? status.streakDays,
      balance,
    };
  },
} as const;
