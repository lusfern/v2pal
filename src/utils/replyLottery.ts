import * as Crypto from 'expo-crypto';

import { normalizePageRepliesFloors } from '@/api/replySortUtils';
import type { PaginatedResult, Reply, TopicDetail, TopicSupplement } from '@/api/types';

export type LotteryPublishMode = 'reply' | 'append';

export interface LotteryTemplate {
  prefix: string;
  suffix: string;
}

export const DEFAULT_LOTTERY_TEMPLATE: LotteryTemplate = {
  prefix: '恭喜',
  suffix: '，请联系我领奖',
};

export interface LotteryRuleItem {
  title: string;
  description: string;
}

export const LOTTERY_RULES_ITEMS: readonly LotteryRuleItem[] = [
  {
    title: '去重与过滤',
    description:
      '自动统计帖子全部评论页，剔除楼主本人的回复；同一用户多次回复仅计最早一楼，每人仅 1 次中奖机会。',
  },
  {
    title: '真随机抽签',
    description:
      '基于系统级加密安全随机数（iOS SecRandomCopyBytes / Android SecureRandom）配合拒绝采样消除取模偏差，再做 Fisher-Yates 无放回洗牌，确保每人中奖概率相同。',
  },
  {
    title: '开奖即发布',
    description:
      '确认开奖后不预览、不可重抽，直接发布中奖楼层与 @用户名；若附言失败将使用同一份结果自动回退为发表回复。',
  },
];

export interface LotteryCandidate {
  floor: number;
  replyId: number;
  username: string;
}

export type LotteryValidationResult =
  | { ok: true; count: number }
  | { ok: false; error: string };

export interface LotteryCollectProgress {
  loadedPages: number;
  estimatedTotalPages?: number;
}

export interface CollectAllTopicRepliesOptions {
  cachedPages?: readonly PaginatedResult<Reply>[];
  totalRepliesHint?: number;
  fetchPage: (page: number, source: 'web' | 'v2') => Promise<PaginatedResult<Reply>>;
  defaultSource?: 'web' | 'v2';
  pageDelayMs?: number;
  signal?: AbortSignal;
  onProgress?: (progress: LotteryCollectProgress) => void;
}

const MAX_LOTTERY_PAGES = 200;
const DEFAULT_PAGE_DELAY_MS = 150;

export const LOTTERY_TOPIC_KEYWORD = '抽奖';
export const LOTTERY_REPLY_SIGNAL_THRESHOLD = 5;
const LOTTERY_REPLY_SIGNAL_RE = /分子|分母/;

/**
 * 判断帖子页正文下方是否应直接展示「评论开奖」快捷入口：
 * - 主贴（标题 / 正文 / 附言）包含「抽奖」两字；或
 * - 评论中包含「分子」或「分母」的评论数大于 5 条。
 */
export function shouldShowTopicLotteryEntry(params: {
  topic?: Pick<TopicDetail, 'title' | 'content' | 'contentRendered' | 'supplements'> | null;
  supplements?: readonly TopicSupplement[];
  replies?: readonly Pick<Reply, 'content' | 'contentRendered'>[];
}): boolean {
  const { topic, supplements, replies } = params;
  if (topic) {
    if (
      topic.title?.includes(LOTTERY_TOPIC_KEYWORD) ||
      topic.content?.includes(LOTTERY_TOPIC_KEYWORD) ||
      topic.contentRendered?.includes(LOTTERY_TOPIC_KEYWORD)
    ) {
      return true;
    }
  }

  const allSupplements = supplements ?? topic?.supplements ?? [];
  for (const sup of allSupplements) {
    if (
      sup.content?.includes(LOTTERY_TOPIC_KEYWORD) ||
      sup.content_rendered?.includes(LOTTERY_TOPIC_KEYWORD)
    ) {
      return true;
    }
  }

  if (!replies || replies.length === 0) {
    return false;
  }

  let signalCount = 0;
  for (const reply of replies) {
    if (
      (reply.content && LOTTERY_REPLY_SIGNAL_RE.test(reply.content)) ||
      (reply.contentRendered && LOTTERY_REPLY_SIGNAL_RE.test(reply.contentRendered))
    ) {
      signalCount += 1;
      if (signalCount > LOTTERY_REPLY_SIGNAL_THRESHOLD) {
        return true;
      }
    }
  }

  return false;
}

export function isLotteryAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function createAbortError(): Error {
  const err = new Error('已取消开奖');
  err.name = 'AbortError';
  return err;
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(createAbortError());

  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function validateLotteryDrawCount(
  rawInput: string,
  totalReplies?: number,
): LotteryValidationResult {
  if (typeof totalReplies === 'number' && totalReplies <= 0) {
    return { ok: false, error: '当前暂无评论可开奖' };
  }

  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { ok: false, error: '请输入中奖数量' };
  }

  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, error: '请输入大于 0 的整数' };
  }

  const count = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(count) || count <= 0) {
    return { ok: false, error: '请输入大于 0 的整数' };
  }

  if (typeof totalReplies === 'number' && totalReplies > 0 && count > totalReplies) {
    return { ok: false, error: `中奖数量不能超过当前评论数（${totalReplies}）` };
  }

  return { ok: true, count };
}

/**
 * 构建开奖候选人列表：
 * - 按楼层号升序整理并去重同一条回复
 * - 过滤楼主本人的回复（忽略用户名大小写）
 * - 过滤重复刷楼用户（每位用户仅保留最早回复的楼层）
 */
export function buildLotteryCandidates(
  allReplies: readonly Reply[],
  opUsername?: string,
): LotteryCandidate[] {
  const byReplyId = new Map<number, Reply>();
  for (const item of allReplies) {
    const existing = byReplyId.get(item.id);
    if (!existing || (existing.floor === undefined && item.floor !== undefined)) {
      byReplyId.set(item.id, item);
    }
  }

  const validReplies = Array.from(byReplyId.values())
    .filter(
      (item): item is Reply & { floor: number } =>
        typeof item.floor === 'number' &&
        Number.isInteger(item.floor) &&
        item.floor > 0 &&
        Boolean(item.member?.username?.trim()),
    )
    .sort((a, b) => a.floor - b.floor || a.id - b.id);

  const normalizedOp = opUsername?.trim().toLowerCase() ?? '';
  const seenUsers = new Set<string>();
  const candidates: LotteryCandidate[] = [];

  for (const reply of validReplies) {
    const username = reply.member.username.trim();
    const normalizedUser = username.toLowerCase();
    if (normalizedOp && normalizedUser === normalizedOp) {
      continue;
    }
    if (seenUsers.has(normalizedUser)) {
      continue;
    }
    seenUsers.add(normalizedUser);
    candidates.push({
      floor: reply.floor,
      replyId: reply.id,
      username,
    });
  }

  return candidates;
}

/**
 * 基于 expo-crypto 的无偏随机整数生成器（拒绝采样消除取模偏差）。
 */
export function createCryptoRandomIndex(): (maxExclusive: number) => number {
  return (maxExclusive: number) => {
    if (!Number.isInteger(maxExclusive) || maxExclusive <= 0) {
      throw new RangeError(`maxExclusive must be a positive integer, got ${maxExclusive}`);
    }
    if (maxExclusive === 1) return 0;

    try {
      const range = 0x100000000;
      const limit = Math.floor(range / maxExclusive) * maxExclusive;
      const buf = new Uint32Array(1);
      while (true) {
        Crypto.getRandomValues(buf);
        const value = buf[0];
        if (value < limit) {
          return value % maxExclusive;
        }
      }
    } catch {
      return Math.floor(Math.random() * maxExclusive);
    }
  };
}

/**
 * 从候选人中无放回随机抽取指定数量的中奖者，并按楼层号升序返回。
 */
export function drawLotteryWinners(
  candidates: readonly LotteryCandidate[],
  count: number,
  randomIndex: (maxExclusive: number) => number = createCryptoRandomIndex(),
): LotteryCandidate[] {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error('请输入大于 0 的中奖数量');
  }
  if (candidates.length === 0) {
    throw new Error('过滤楼主和重复用户后暂无有效参与评论');
  }
  if (count > candidates.length) {
    throw new Error(
      `过滤楼主和重复用户后仅 ${candidates.length} 位有效用户，不足 ${count} 人`,
    );
  }

  const pool = [...candidates];
  for (let i = 0; i < count; i += 1) {
    const remaining = pool.length - i;
    const offset = randomIndex(remaining);
    const pickIndex = i + Math.max(0, Math.min(remaining - 1, offset));
    const tmp = pool[i];
    pool[i] = pool[pickIndex];
    pool[pickIndex] = tmp;
  }

  return pool.slice(0, count).sort((a, b) => a.floor - b.floor);
}

export function parseLotteryTemplate(raw: string | null | undefined): LotteryTemplate {
  if (!raw) return { ...DEFAULT_LOTTERY_TEMPLATE };
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (
      parsed &&
      typeof parsed === 'object' &&
      typeof (parsed as { prefix?: unknown }).prefix === 'string' &&
      typeof (parsed as { suffix?: unknown }).suffix === 'string'
    ) {
      return {
        prefix: (parsed as { prefix: string }).prefix,
        suffix: (parsed as { suffix: string }).suffix,
      };
    }
  } catch {
    // Fall back to default template when stored JSON is malformed.
  }
  return { ...DEFAULT_LOTTERY_TEMPLATE };
}

export function serializeLotteryTemplate(template: LotteryTemplate): string {
  return JSON.stringify({
    prefix: template.prefix,
    suffix: template.suffix,
  });
}

const PREVIEW_SAMPLE_WINNERS: readonly LotteryCandidate[] = [
  { floor: 3, replyId: 0, username: 'xxx' },
  { floor: 12, replyId: 0, username: 'yyy' },
];

/**
 * 按模板与楼层号 + @用户名 格式化为直接发布的回复/附言内容。
 * 默认输出示例：`恭喜 #3 @xxx #12 @yyy，请联系我领奖`
 */
export function formatLotteryPublishContent(
  winners: readonly LotteryCandidate[],
  template: LotteryTemplate = DEFAULT_LOTTERY_TEMPLATE,
): string {
  const winnersText = winners.map((winner) => `#${winner.floor} @${winner.username}`).join(' ');
  const prefix = template.prefix;
  const suffix = template.suffix;

  let result = winnersText;
  if (prefix.length > 0) {
    result = /\s$/.test(prefix) ? `${prefix}${result}` : `${prefix} ${result}`;
  }
  if (suffix.length > 0) {
    result = /^(?:\s|[，。！？、；：,.:;!?）】》])/.test(suffix)
      ? `${result}${suffix}`
      : `${result} ${suffix}`;
  }
  return result.trim();
}

export function formatLotteryTemplatePreview(template: LotteryTemplate): string {
  return formatLotteryPublishContent(PREVIEW_SAMPLE_WINNERS, template);
}

export interface PublishLotteryResultOutcome<TReply> {
  actualMode: LotteryPublishMode;
  fellBackFromAppend: boolean;
  replyResult?: TReply;
}

/**
 * 发布开奖结果：当选择「添加附言」且附言失败时，使用同一份开奖内容自动回退为「发表回复」。
 */
export async function publishLotteryResult<TReply>(params: {
  publishMode: LotteryPublishMode;
  content: string;
  publishAppend: (content: string) => Promise<void>;
  publishReply: (content: string) => Promise<TReply>;
}): Promise<PublishLotteryResultOutcome<TReply>> {
  if (params.publishMode === 'append') {
    try {
      await params.publishAppend(params.content);
      return { actualMode: 'append', fellBackFromAppend: false };
    } catch {
      const replyResult = await params.publishReply(params.content);
      return { actualMode: 'reply', fellBackFromAppend: true, replyResult };
    }
  }

  const replyResult = await params.publishReply(params.content);
  return { actualMode: 'reply', fellBackFromAppend: false, replyResult };
}

/**
 * 收集主题全部评论页：
 * - 已完整加载的历史页（满页且 hasMore=true）直接复用缓存，避免重复请求；
 * - 尾页及未加载页串行拉取（带短间隔防限流），确保不会漏掉刚发表的新回复。
 */
export async function collectAllTopicRepliesForLottery({
  cachedPages = [],
  totalRepliesHint,
  fetchPage,
  defaultSource = 'web',
  pageDelayMs = DEFAULT_PAGE_DELAY_MS,
  signal,
  onProgress,
}: CollectAllTopicRepliesOptions): Promise<Reply[]> {
  if (signal?.aborted) {
    throw createAbortError();
  }

  let source: 'web' | 'v2' = defaultSource;
  if (cachedPages.some((p) => p.source === 'web')) {
    source = 'web';
  } else if (cachedPages.some((p) => p.source === 'v2')) {
    source = 'v2';
  }

  const pageSize = source === 'v2' ? 20 : 100;
  const reusablePages = new Map<number, PaginatedResult<Reply>>();
  for (const page of cachedPages) {
    if (page.source !== source) continue;
    // 仅复用已满且确定还有下一页的历史页；尾页始终重新拉取以确保包含最新评论。
    if (page.hasMore && page.items.length >= pageSize) {
      reusablePages.set(page.page, {
        ...page,
        items: normalizePageRepliesFloors(page),
      });
    }
  }

  const hintTotalPages =
    typeof totalRepliesHint === 'number' && totalRepliesHint > 0
      ? Math.max(1, Math.ceil(totalRepliesHint / pageSize))
      : undefined;

  const collected: Reply[] = [];
  let fetchedCount = 0;

  for (let pageNum = 1; pageNum <= MAX_LOTTERY_PAGES; pageNum += 1) {
    if (signal?.aborted) {
      throw createAbortError();
    }

    let pageResult = reusablePages.get(pageNum);
    if (!pageResult) {
      if (fetchedCount > 0 && pageDelayMs > 0) {
        await waitAbortable(pageDelayMs, signal);
      }
      const rawPage = await fetchPage(pageNum, source);
      if (signal?.aborted) {
        throw createAbortError();
      }
      fetchedCount += 1;
      pageResult = {
        ...rawPage,
        items: normalizePageRepliesFloors(rawPage),
      };
    }

    collected.push(...pageResult.items);

    const estimatedTotalPages = pageResult.hasMore
      ? Math.max(hintTotalPages ?? 0, pageNum + 1)
      : Math.max(pageNum, hintTotalPages ?? pageNum);
    onProgress?.({
      loadedPages: pageNum,
      estimatedTotalPages,
    });

    if (!pageResult.hasMore) {
      break;
    }
    if (pageNum > 1 && pageResult.items.length === 0) {
      break;
    }
  }

  return collected;
}
