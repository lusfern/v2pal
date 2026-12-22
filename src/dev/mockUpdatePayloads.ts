import type { Reply, TopicSummary } from '@/api/types';

let mockIdSeq = 0;

function nextNegativeMockId(existingIds: ReadonlySet<number>): number {
  let candidate: number;
  do {
    mockIdSeq += 1;
    candidate = -(900_000_000 + mockIdSeq);
  } while (existingIds.has(candidate));
  return candidate;
}

/**
 * Build synthetic incoming topics with unique negative IDs for dev-only update highlight testing.
 * Returned items are ordered newest-first (matching feed head order).
 */
export function buildMockIncomingTopics(
  currentTopics: readonly TopicSummary[],
  count = 3,
  nowSec = Math.floor(Date.now() / 1000),
): TopicSummary[] {
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount === 0) return [];

  const existingIds = new Set<number>();
  for (const topic of currentTopics) {
    existingIds.add(topic.id);
  }

  const sampleNode = currentTopics[0]?.node ?? {
    name: 'dev',
    title: 'Dev Mock',
  };
  const sampleAvatar = currentTopics[0]?.member?.avatar;

  const created: TopicSummary[] = [];
  for (let idx = 0; idx < safeCount; idx += 1) {
    const id = nextNegativeMockId(existingIds);
    existingIds.add(id);
    const ordinal = idx + 1;
    const timestamp = nowSec - idx * 12;
    created.push({
      id,
      title: `[Mock] 模拟新主题 #${ordinal}（用于验证淡入高亮与滚回顶部）`,
      content: `这是开发环境生成的第 ${ordinal} 条模拟更新主题，下次下拉刷新会被真实数据替换。`,
      replies: ordinal * 2,
      created: timestamp,
      lastTouched: timestamp,
      lastReplyBy: `mock_user_${ordinal}`,
      member: {
        username: `dev_mock_${ordinal}`,
        avatar: sampleAvatar,
      },
      node: sampleNode,
    });
  }

  return created;
}

/**
 * Build synthetic incoming replies with unique negative IDs and monotonically increasing floors.
 * Returned items are ordered oldest-to-newest (ascending floor order).
 */
export function buildMockIncomingReplies(
  existingReplies: readonly Reply[],
  count = 2,
  nowSec = Math.floor(Date.now() / 1000),
): Reply[] {
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount === 0) return [];

  const existingIds = new Set<number>();
  let maxFloor = existingReplies.length;
  for (const reply of existingReplies) {
    existingIds.add(reply.id);
    if (typeof reply.floor === 'number' && reply.floor > maxFloor) {
      maxFloor = reply.floor;
    }
  }

  const sampleAvatar = existingReplies[0]?.member?.avatar;
  const created: Reply[] = [];
  for (let idx = 0; idx < safeCount; idx += 1) {
    const id = nextNegativeMockId(existingIds);
    existingIds.add(id);
    const ordinal = idx + 1;
    const floor = maxFloor + ordinal;
    const timestamp = nowSec - (safeCount - ordinal) * 5;
    const text = `[Mock] 模拟新回复 #${ordinal}（#${floor} 楼），用于验证淡入高亮效果。`;
    created.push({
      id,
      content: text,
      contentRendered: `<p>${text}</p>`,
      created: timestamp,
      createdText: '刚刚',
      floor,
      thanks: 0,
      thanked: false,
      member: {
        username: `dev_reply_${ordinal}`,
        avatar: sampleAvatar,
      },
    });
  }

  return created;
}
