import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeModerationSummaryCount,
  formatImageServiceStatusLabel,
  formatImgurStatusLabel,
  formatNotifySummaryLabel,
  formatReplySortSummaryLabel,
} from '../src/components/settings/settingsSummaryUtils.ts';

test('computeModerationSummaryCount deduplicates synced and local blocks/topics case-insensitively', () => {
  assert.equal(
    computeModerationSummaryCount({
      blockedUsers: [],
      hiddenTopics: [],
      syncedBlockedMemberIds: [],
      syncedIgnoredTopicIds: [],
      blockedMemberProfiles: {},
    }),
    0,
  );

  const count = computeModerationSummaryCount({
    blockedUsers: [{ username: 'Alice' }, { username: 'LocalOnly' }],
    hiddenTopics: [{ id: 10 }, { id: 20 }],
    syncedBlockedMemberIds: [1, 2],
    syncedIgnoredTopicIds: [20, 30],
    blockedMemberProfiles: {
      1: { username: 'alice' },
      2: undefined,
    },
  });
  // 2 synced members + 1 local-only user (LocalOnly) + 3 unique topics (10, 20, 30) = 6
  assert.equal(count, 6);
});

test('formatNotifySummaryLabel formats empty, full, and partial preferences', () => {
  assert.equal(
    formatNotifySummaryLabel({ checkin: false, reply: false, collect: false, hotTopics: false }),
    '已关闭',
  );
  assert.equal(
    formatNotifySummaryLabel({ checkin: true, reply: true, collect: true, hotTopics: true }),
    '已全部开启',
  );
  assert.equal(
    formatNotifySummaryLabel({ checkin: true, reply: false, collect: true, hotTopics: false }),
    '签到 · 收藏',
  );
});

test('formatImageServiceStatusLabel and formatImgurStatusLabel cover all config states', () => {
  assert.equal(
    formatImageServiceStatusLabel({
      enabled: false,
      useCustomServer: false,
      hasBuiltInService: true,
    }),
    '已关闭',
  );
  assert.equal(
    formatImageServiceStatusLabel({
      enabled: true,
      useCustomServer: false,
      hasBuiltInService: true,
    }),
    '默认服务',
  );
  assert.equal(
    formatImageServiceStatusLabel({
      enabled: true,
      useCustomServer: false,
      hasBuiltInService: false,
    }),
    '纯文字模式',
  );
  assert.equal(
    formatImageServiceStatusLabel({
      enabled: true,
      useCustomServer: true,
      urlTemplate: 'https://example.com',
      hasBuiltInService: false,
    }),
    '自定义',
  );
  assert.equal(
    formatImageServiceStatusLabel({
      enabled: true,
      useCustomServer: true,
      urlTemplate: '',
      hasBuiltInService: false,
    }),
    '自定义 · 未配置',
  );

  assert.equal(
    formatImgurStatusLabel({ hasCustomClientId: true, hasDefaultClientIds: false }),
    '已配置',
  );
  assert.equal(
    formatImgurStatusLabel({ hasCustomClientId: false, hasDefaultClientIds: true }),
    '默认图床',
  );
  assert.equal(
    formatImgurStatusLabel({ hasCustomClientId: false, hasDefaultClientIds: false }),
    '未配置',
  );
});

test('formatReplySortSummaryLabel formats default sort rule and persistence scope', () => {
  assert.equal(formatReplySortSummaryLabel('default', 'per_topic'), '默认 · 跟随帖子');
  assert.equal(formatReplySortSummaryLabel('latest', 'per_topic'), '最新 · 跟随帖子');
  assert.equal(formatReplySortSummaryLabel('hot', 'global'), '最热 · 全局');
  assert.equal(formatReplySortSummaryLabel('default', 'global'), '默认 · 全局');
});
