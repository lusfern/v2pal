// Run with node --test scripts/notification-display.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name.startsWith('@/api/') || name.startsWith('@/utils/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

const { resolveNotificationDisplay } = await import('../src/utils/notificationDisplay.ts');

after(() => {
  hooks.deregister();
});

test('resolveNotificationDisplay formats collect and thank items cleanly', () => {
  const collectTopic = resolveNotificationDisplay({
    id: 1,
    kind: 'collect',
    targetKind: 'topic',
    actorUsername: 'SerendotyCoisini',
    topicId: 100001,
    topicTitle: '免费开源的 V2EX 客户端上架了',
    summary: 'SerendotyCoisini 收藏了你发布的主题 › 免费开源的 V2EX 客户端上架了',
    created: 0,
    timeText: '2 天前',
    rawText: '',
  });
  assert.deepEqual(collectTopic, {
    actionLabel: '收藏了你的主题',
    bodyText: undefined,
    topicTitle: '免费开源的 V2EX 客户端上架了',
    emphasizeTopicTitle: true,
  });

  const thankReply = resolveNotificationDisplay({
    id: 2,
    kind: 'thank',
    targetKind: 'reply',
    actorUsername: 'Retas',
    topicId: 100002,
    topicTitle: '🎉 V2Pal 发布 v1.8.1，支持 phantom 登录',
    summary: 'Retas 感谢了你在主题 › 🎉 V2Pal 发布 v1.8.1，支持 phantom 登录 里的回复',
    payload: '@Retas 好建议，会在阅读与排版里面加个是否只显示标题的配置。',
    created: 0,
    timeText: '1 天前',
    rawText: '',
  });
  assert.deepEqual(thankReply, {
    actionLabel: '感谢了你的回复',
    bodyText: '@Retas 好建议，会在阅读与排版里面加个是否只显示标题的配置。',
    topicTitle: '🎉 V2Pal 发布 v1.8.1，支持 phantom 登录',
    emphasizeTopicTitle: false,
  });

  const thankTopic = resolveNotificationDisplay({
    id: 3,
    kind: 'thank',
    targetKind: 'topic',
    actorUsername: 'alice',
    topicId: 100003,
    topicTitle: '我的分享帖子',
    summary: 'alice 感谢了你发布的主题 › 我的分享帖子',
    created: 0,
    timeText: '2 天前',
    rawText: '',
  });
  assert.deepEqual(thankTopic, {
    actionLabel: '感谢了你的主题',
    bodyText: undefined,
    topicTitle: '我的分享帖子',
    emphasizeTopicTitle: true,
  });

  const thankReplyWithoutPayload = resolveNotificationDisplay({
    id: 4,
    kind: 'thank',
    targetKind: 'reply',
    actorUsername: 'bob',
    topicId: 100004,
    topicTitle: '无预览回复主题',
    summary: 'bob 感谢了你在主题 › 无预览回复主题 里的回复',
    created: 0,
    rawText: '',
  });
  assert.deepEqual(thankReplyWithoutPayload, {
    actionLabel: '感谢了你的回复',
    bodyText: undefined,
    topicTitle: '无预览回复主题',
    emphasizeTopicTitle: true,
  });
});

test('resolveNotificationDisplay sanitizes legacy cached snapshots missing targetKind', () => {
  const legacyCollect = resolveNotificationDisplay({
    id: 10,
    kind: 'collect',
    actorUsername: 'ufan0',
    topicId: 100001,
    topicTitle: '免费开源的 V2EX 客户端上架了',
    summary: 'ufan0 收藏了你发布的主题 › 免费开源的 V2EX 客户端上架了 3 天前 删除',
    created: 0,
    timeText: '3 天前',
    rawText:
      '<a href="/member/ufan0">ufan0</a> 收藏了你发布的主题 › <a href="/t/100001">免费开源的 V2EX 客户端上架了</a> <span class="snow">3 天前</span> <a onclick="deleteNotification(10, 1)">删除</a>',
  });
  assert.deepEqual(legacyCollect, {
    actionLabel: '收藏了你的主题',
    bodyText: undefined,
    topicTitle: '免费开源的 V2EX 客户端上架了',
    emphasizeTopicTitle: true,
  });

  const legacyThankReply = resolveNotificationDisplay({
    id: 11,
    kind: 'thank',
    actorUsername: 'Retas',
    topicId: 100002,
    topicTitle: '回复大家',
    summary:
      'Retas 感谢了你在主题 › 回复大家 里的回复 1 天前 删除 @Retas 好建议，会在阅读与排版里面加个是否只显示标题的配置。',
    payload: '@Retas 好建议，会在阅读与排版里面加个是否只显示标题的配置。',
    created: 0,
    timeText: '1 天前',
    rawText: '',
  });
  assert.deepEqual(legacyThankReply, {
    actionLabel: '感谢了你的回复',
    bodyText: '@Retas 好建议，会在阅读与排版里面加个是否只显示标题的配置。',
    topicTitle: '回复大家',
    emphasizeTopicTitle: false,
  });

  const legacyThankTopicWithReplyKeywordInTitle = resolveNotificationDisplay({
    id: 12,
    kind: 'thank',
    actorUsername: 'carol',
    topicId: 100009,
    topicTitle: '如何回复大家的问题',
    summary: 'carol 感谢了你发布的主题 › 如何回复大家的问题 2 天前 删除',
    created: 0,
    timeText: '2 天前',
    rawText: '',
  });
  assert.deepEqual(legacyThankTopicWithReplyKeywordInTitle, {
    actionLabel: '感谢了你的主题',
    bodyText: undefined,
    topicTitle: '如何回复大家的问题',
    emphasizeTopicTitle: true,
  });
});

test('resolveNotificationDisplay preserves reply, mention, and other notifications cleanly', () => {
  const replyItem = resolveNotificationDisplay({
    id: 20,
    kind: 'reply',
    actorUsername: 'Retas',
    topicId: 100002,
    topicTitle: '🎉 V2Pal 发布 v1.8.1，支持 phantom 登录',
    summary: 'Retas 在 🎉 V2Pal 发布 v1.8.1，支持 phantom 登录 里回复了你 1 天前 删除 感谢分享',
    payload: '感谢分享，性能很赞。',
    created: 0,
    timeText: '1 天前',
    rawText: '',
  });
  assert.deepEqual(replyItem, {
    actionLabel: undefined,
    bodyText: '感谢分享，性能很赞。',
    topicTitle: '🎉 V2Pal 发布 v1.8.1，支持 phantom 登录',
    emphasizeTopicTitle: false,
  });

  const legacyReplyWithoutPayload = resolveNotificationDisplay({
    id: 21,
    kind: 'mention',
    actorUsername: 'eve',
    topicId: 100010,
    topicTitle: '测试帖子',
    summary: 'eve 在回复中提到了你 4 小时前 删除',
    created: 0,
    timeText: '4 小时前',
    rawText: '',
  });
  assert.deepEqual(legacyReplyWithoutPayload, {
    actionLabel: undefined,
    bodyText: 'eve 在回复中提到了你',
    topicTitle: '测试帖子',
    emphasizeTopicTitle: false,
  });

  const otherWithPayload = resolveNotificationDisplay({
    id: 22,
    kind: 'other',
    actorUsername: 'system',
    topicId: 100011,
    topicTitle: '系统公告',
    summary: '系统通知内容 5 分钟前 删除',
    payload: '补充详情',
    created: 0,
    timeText: '5 分钟前',
    rawText: '',
  });
  assert.deepEqual(otherWithPayload, {
    actionLabel: undefined,
    bodyText: '系统通知内容',
    quoteText: '补充详情',
    topicTitle: '系统公告',
    emphasizeTopicTitle: false,
  });
});
