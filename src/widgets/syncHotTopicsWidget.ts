import { Platform } from 'react-native';

import type { TopicSummary } from '@/api/types';
import { v1 } from '@/api/v1';
import { isTopicModeratedSnapshot } from '@/store/ModerationProvider';

import { HotTopicsWidget } from './HotTopicsWidget';
import type { WidgetHotTopic } from './types';

const SYNC_THROTTLE_MS = 5 * 60 * 1000;
const MAX_WIDGET_TOPICS = 10;

let lastSyncedAt = 0;
let inFlightSync: Promise<void> | null = null;

function isWidgetPlatform(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

function formatUpdatedAt(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function toWidgetTopic(topic: TopicSummary): WidgetHotTopic {
  return {
    id: topic.id,
    title: topic.title.trim(),
    nodeName: topic.node?.name?.trim() || undefined,
    nodeTitle: topic.node?.title || topic.node?.name || 'V2EX',
    replies: topic.replies ?? 0,
    username: topic.member?.username ?? '',
  };
}

/**
 * 将热帖数据同步到 iOS / Android 桌面小组件。
 */
export function syncHotTopicsToWidget(topics: TopicSummary[]): void {
  if (!isWidgetPlatform()) {
    return;
  }

  const widgetTopics = topics
    .filter((topic) => !isTopicModeratedSnapshot(topic.id, topic.member?.username))
    .slice(0, MAX_WIDGET_TOPICS)
    .map(toWidgetTopic);
  const now = new Date();

  try {
    HotTopicsWidget.updateSnapshot({
      topics: widgetTopics,
      updatedAt: formatUpdatedAt(now),
    });
    lastSyncedAt = now.getTime();
  } catch (error) {
    if (__DEV__) {
      console.warn('[HotTopicsWidget] Failed to update widget snapshot:', error);
    }
  }
}

/**
 * 从 V2EX API (/api/topics/hot.json) 获取今日热帖并更新桌面小组件。
 */
export function fetchAndSyncHotTopicsWidget(options?: { force?: boolean }): Promise<void> {
  if (!isWidgetPlatform()) {
    return Promise.resolve();
  }

  const force = options?.force ?? false;
  if (!force && lastSyncedAt > 0 && Date.now() - lastSyncedAt < SYNC_THROTTLE_MS) {
    return Promise.resolve();
  }

  if (inFlightSync) {
    return inFlightSync;
  }

  inFlightSync = v1.topics
    .hot()
    .then((items) => {
      if (items.length > 0) {
        syncHotTopicsToWidget(items);
      }
    })
    .catch((error) => {
      if (__DEV__) {
        console.warn('[HotTopicsWidget] Failed to fetch hot topics for widget:', error);
      }
    })
    .finally(() => {
      inFlightSync = null;
    });

  return inFlightSync;
}
