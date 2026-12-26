import { Platform } from 'react-native';

import type { TopicSummary } from '@/api/types';
import { v1 } from '@/api/v1';
import { isTopicModeratedSnapshot } from '@/store/moderationSnapshot';
import { formatUpdatedAt, isWidgetPlatform } from '@/widgets/shared';

import { HotTopicsWidget } from './HotTopicsWidget';
import {
  cacheSharedHotTopicsForWidgets,
  getCachedWidgetInstalled,
  isWidgetInstalledAsync,
} from './installedWidgets';
import { syncHotTopicPosterWidget } from './syncHotTopicPosterWidget';
import {
  HOT_TOPIC_POSTER_WIDGET_NAME,
  HOT_TOPICS_WIDGET_NAME,
  type HotTopicsWidgetTab,
  type WidgetHotTopic,
} from './types';

const SYNC_THROTTLE_MS = 5 * 60 * 1000;
const MAX_WIDGET_TOPICS = 10;

let lastSyncedAt = 0;
let inFlightSync: Promise<void> | null = null;

let cachedHotTopics: WidgetHotTopic[] = [];
let cachedLatestTopics: WidgetHotTopic[] = [];
let cachedHistoryTopics: WidgetHotTopic[] = [];
let cachedActiveTab: HotTopicsWidgetTab = 'hot';
let latestPushSeq = 0;

function isValidTab(value: unknown): value is HotTopicsWidgetTab {
  return value === 'hot' || value === 'history' || value === 'latest';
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

function toWidgetTopicList(topics: TopicSummary[]): WidgetHotTopic[] {
  return topics
    .filter(
      (topic) => !isTopicModeratedSnapshot(topic.id, topic.member?.username, topic.member?.id),
    )
    .slice(0, MAX_WIDGET_TOPICS)
    .map(toWidgetTopic);
}

/**
 * 记录用户在桌面小组件上切换的标签，避免后续同步时被旧状态覆盖。
 */
export function setHotTopicsWidgetActiveTab(tab: HotTopicsWidgetTab): void {
  cachedActiveTab = tab;
}

interface StoredWidgetState {
  activeTab: HotTopicsWidgetTab;
  topics?: WidgetHotTopic[];
  latestTopics?: WidgetHotTopic[];
  historyTopics?: WidgetHotTopic[];
}

async function resolveStoredWidgetState(): Promise<StoredWidgetState> {
  if (Platform.OS === 'ios') {
    try {
      const timeline = await HotTopicsWidget.getTimeline();
      const storedProps = timeline?.[0]?.props;
      const storedTab = storedProps?.activeTab;
      const activeTab = isValidTab(storedTab) ? storedTab : cachedActiveTab;
      if (isValidTab(storedTab)) {
        cachedActiveTab = storedTab;
      }
      const topics = Array.isArray(storedProps?.topics) ? storedProps.topics : undefined;
      const latestTopics = Array.isArray(storedProps?.latestTopics)
        ? storedProps.latestTopics
        : undefined;
      const historyTopics = Array.isArray(storedProps?.historyTopics)
        ? storedProps.historyTopics
        : undefined;
      return { activeTab, topics, latestTopics, historyTopics };
    } catch {
      // Fall back to in-memory state if timeline lookup fails
    }
  }
  return { activeTab: cachedActiveTab };
}

function pushMergedHotTopicsWidget(): Promise<void> {
  if (!isWidgetPlatform()) {
    return Promise.resolve();
  }

  const installed = getCachedWidgetInstalled(HOT_TOPICS_WIDGET_NAME);
  if (installed === false) {
    return Promise.resolve();
  }

  const seq = ++latestPushSeq;
  const hotSnapshot = cachedHotTopics;
  const historySnapshot = cachedHistoryTopics;
  const latestSnapshot = cachedLatestTopics;

  const checkReady =
    installed === true ? Promise.resolve(true) : isWidgetInstalledAsync(HOT_TOPICS_WIDGET_NAME);

  return checkReady
    .then((isInstalled) => {
      if (!isInstalled || seq !== latestPushSeq) {
        return null;
      }
      return resolveStoredWidgetState();
    })
    .then((stored) => {
      if (!stored || seq !== latestPushSeq) {
        return;
      }
      const now = new Date();
      const mergedTopics = hotSnapshot.length > 0 ? hotSnapshot : (stored.topics ?? []);
      const mergedHistory =
        historySnapshot.length > 0 ? historySnapshot : (stored.historyTopics ?? []);
      const mergedLatest = latestSnapshot.length > 0 ? latestSnapshot : (stored.latestTopics ?? []);
      try {
        HotTopicsWidget.updateSnapshot({
          topics: mergedTopics,
          historyTopics: mergedHistory,
          latestTopics: mergedLatest,
          activeTab: stored.activeTab,
          updatedAt: formatUpdatedAt(now),
        });
      } catch (error) {
        if (__DEV__) {
          console.warn('[HotTopicsWidget] Failed to update widget snapshot:', error);
        }
      }
    })
    .catch((error) => {
      if (__DEV__) {
        console.warn('[HotTopicsWidget] Failed to resolve active widget tab:', error);
      }
    });
}

/**
 * 将热帖数据同步到 iOS / Android 桌面小组件（同时同步热议画报小组件）。
 */
export function syncHotTopicsToWidget(topics: TopicSummary[]): void {
  if (!isWidgetPlatform()) {
    return;
  }

  cachedHotTopics = toWidgetTopicList(topics);
  lastSyncedAt = Date.now();
  cacheSharedHotTopicsForWidgets(cachedHotTopics as unknown as Record<string, unknown>[]);
  void pushMergedHotTopicsWidget();

  void syncHotTopicPosterWidget(topics);
}

/**
 * 后台热帖检查后轻量同步「今日热帖」小组件（保留已存的最新/历史标签，不触发画报图片下载）。
 */
export async function syncHotTopicsFromBackground(topics: TopicSummary[]): Promise<void> {
  if (!isWidgetPlatform()) {
    return;
  }

  if (!(await isWidgetInstalledAsync(HOT_TOPICS_WIDGET_NAME))) {
    return;
  }

  const filtered = toWidgetTopicList(topics);
  if (filtered.length === 0) {
    return;
  }

  if (
    Platform.OS === 'android' &&
    cachedLatestTopics.length === 0 &&
    cachedHistoryTopics.length === 0
  ) {
    return;
  }

  cachedHotTopics = filtered;
  lastSyncedAt = Date.now();
  await pushMergedHotTopicsWidget();
}

/**
 * 将最新主题数据同步到桌面小组件的「最新」标签页。
 */
export function syncLatestTopicsToWidget(topics: TopicSummary[]): void {
  if (!isWidgetPlatform()) {
    return;
  }

  cachedLatestTopics = toWidgetTopicList(topics);
  pushMergedHotTopicsWidget();
}

/**
 * 将浏览历史同步到桌面小组件的「历史」标签页。
 */
export function syncHistoryTopicsToWidget(topics: TopicSummary[]): void {
  if (!isWidgetPlatform()) {
    return;
  }

  cachedHistoryTopics = toWidgetTopicList(topics);
  pushMergedHotTopicsWidget();
}

/**
 * 从 V2EX API (/api/topics/hot.json) 获取今日热帖并更新桌面小组件。
 */
export function fetchAndSyncHotTopicsWidget(options?: { force?: boolean }): Promise<void> {
  if (!isWidgetPlatform()) {
    return Promise.resolve();
  }

  const hotInstalled = getCachedWidgetInstalled(HOT_TOPICS_WIDGET_NAME);
  const posterInstalled = getCachedWidgetInstalled(HOT_TOPIC_POSTER_WIDGET_NAME);
  if (hotInstalled === false && posterInstalled === false) {
    return Promise.resolve();
  }

  const force = options?.force ?? false;
  if (!force && lastSyncedAt > 0 && Date.now() - lastSyncedAt < SYNC_THROTTLE_MS) {
    return Promise.resolve();
  }

  if (inFlightSync) {
    return inFlightSync;
  }

  const runFetch = () =>
    v1.topics.hot().then((items) => {
      if (items.length > 0) {
        syncHotTopicsToWidget(items);
      }
    });

  const task =
    hotInstalled === true || posterInstalled === true
      ? runFetch()
      : Promise.all([
          isWidgetInstalledAsync(HOT_TOPICS_WIDGET_NAME),
          isWidgetInstalledAsync(HOT_TOPIC_POSTER_WIDGET_NAME),
        ]).then(([hasHot, hasPoster]) => {
          if (!hasHot && !hasPoster) {
            return;
          }
          return runFetch();
        });

  const wrapped = task
    .catch((error) => {
      if (__DEV__) {
        console.warn('[HotTopicsWidget] Failed to fetch hot topics for widget:', error);
      }
    })
    .finally(() => {
      if (inFlightSync === wrapped) {
        inFlightSync = null;
      }
    });

  inFlightSync = wrapped;
  return wrapped;
}
