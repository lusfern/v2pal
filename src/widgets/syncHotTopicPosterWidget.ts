import { Directory, File } from 'expo-file-system';
import { widgetsDirectory, type WidgetTimelineEntry } from 'expo-widgets';
import { Platform } from 'react-native';

import type { TopicSummary } from '@/api/types';
import { buildTopicImageUrl, loadImageServiceSnapshot } from '@/store/ImageServiceProvider';
import { isTopicModeratedSnapshot } from '@/store/ModerationProvider';

import { HotTopicPosterWidget } from './HotTopicPosterWidget';
import type { HotTopicPosterWidgetProps, WidgetPosterTopic } from './types';

const MAX_POSTER_TOPICS = 6;
const ROTATION_INTERVAL_MS = 15 * 60 * 1000;
const POSTER_FILE_PREFIX = 'hot-poster-';

let latestSyncSeq = 0;
let lastUsedTemplate: string | null = null;
const inFlightDownloads = new Map<string, Promise<string | undefined>>();

function isWidgetPlatform(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

function formatUpdatedAt(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function getPosterFileName(topicId: number): string {
  return `${POSTER_FILE_PREFIX}${topicId}.jpg`;
}

function getFileBasename(uri: string): string {
  const cleaned = uri.split('?')[0];
  const lastSlash = cleaned.lastIndexOf('/');
  return lastSlash >= 0 ? cleaned.slice(lastSlash + 1) : cleaned;
}

function getExistingLocalPosterUri(topicId: number): string | undefined {
  if (!widgetsDirectory) {
    return undefined;
  }
  try {
    const file = new File(widgetsDirectory, getPosterFileName(topicId));
    if (file.exists && file.size > 0) {
      return file.uri;
    }
  } catch {
    // Ignore file lookup failure
  }
  return undefined;
}

function clearAllCachedPosters(): void {
  if (!widgetsDirectory) {
    return;
  }
  try {
    const dir = new Directory(widgetsDirectory);
    if (!dir.exists) {
      return;
    }
    for (const entry of dir.list()) {
      if (entry instanceof File) {
        const name = getFileBasename(entry.uri);
        if (name.startsWith(POSTER_FILE_PREFIX)) {
          try {
            entry.delete();
          } catch {
            // Ignore individual delete failure
          }
        }
      }
    }
  } catch {
    // Ignore directory listing failure
  }
}

function pruneStalePosters(keepTopicIds: Set<number>): void {
  if (!widgetsDirectory) {
    return;
  }
  try {
    const dir = new Directory(widgetsDirectory);
    if (!dir.exists) {
      return;
    }
    for (const entry of dir.list()) {
      if (!(entry instanceof File)) {
        continue;
      }
      const name = getFileBasename(entry.uri);
      const match = /^hot-poster-(\d+)\./.exec(name);
      if (!match) {
        continue;
      }
      const topicId = Number(match[1]);
      if (!keepTopicIds.has(topicId)) {
        try {
          entry.delete();
        } catch {
          // Ignore individual delete failure
        }
      }
    }
  } catch {
    // Ignore directory cleanup failure
  }
}

async function ensureLocalPosterUri(
  topicId: number,
  remoteUrl: string,
): Promise<string | undefined> {
  if (!widgetsDirectory) {
    return undefined;
  }

  const existingUri = getExistingLocalPosterUri(topicId);
  if (existingUri) {
    return existingUri;
  }

  const key = `${topicId}:${remoteUrl}`;
  const inFlight = inFlightDownloads.get(key);
  if (inFlight) {
    return inFlight;
  }

  const targetFile = new File(widgetsDirectory, getPosterFileName(topicId));
  const promise = File.downloadFileAsync(remoteUrl, targetFile, { idempotent: true })
    .then((downloaded) => {
      if (downloaded.exists && downloaded.size > 0) {
        return downloaded.uri;
      }
      try {
        if (downloaded.exists) {
          downloaded.delete();
        }
      } catch {
        // Ignore cleanup failure
      }
      return undefined;
    })
    .catch((error) => {
      if (__DEV__) {
        console.warn('[HotTopicPosterWidget] Failed to cache cover image:', topicId, error);
      }
      // On Android, failed streaming downloads can leave a partial file behind
      if (Platform.OS === 'android') {
        try {
          if (targetFile.exists) {
            targetFile.delete();
          }
        } catch {
          // Ignore cleanup failure
        }
      }
      return undefined;
    })
    .finally(() => {
      if (inFlightDownloads.get(key) === promise) {
        inFlightDownloads.delete(key);
      }
    });

  inFlightDownloads.set(key, promise);
  return promise;
}

function orderTopicsForDisplay(topics: WidgetPosterTopic[]): WidgetPosterTopic[] {
  const withImage: WidgetPosterTopic[] = [];
  const withoutImage: WidgetPosterTopic[] = [];
  for (const topic of topics) {
    if (topic.imageUri) {
      withImage.push(topic);
    } else {
      withoutImage.push(topic);
    }
  }
  return [...withImage, ...withoutImage];
}

function rotateTopics(topics: WidgetPosterTopic[], offset: number): WidgetPosterTopic[] {
  if (topics.length === 0) {
    return [];
  }
  const normalizedOffset = ((offset % topics.length) + topics.length) % topics.length;
  return [topics[normalizedOffset]];
}

function pushPosterWidgetTimeline(
  orderedTopics: WidgetPosterTopic[],
  config: { enabled: boolean; urlTemplate: string },
): void {
  const now = new Date();
  const updatedAt = formatUpdatedAt(now);

  try {
    if (orderedTopics.length === 0) {
      HotTopicPosterWidget.updateSnapshot({
        topics: [],
        totalCount: 0,
        updatedAt,
        imageServiceEnabled: config.enabled,
        imageServiceTemplate: config.urlTemplate,
      });
      return;
    }

    if (Platform.OS === 'ios') {
      const entries: WidgetTimelineEntry<HotTopicPosterWidgetProps>[] = orderedTopics.map(
        (_, offset) => ({
          date: new Date(now.getTime() + offset * ROTATION_INTERVAL_MS),
          props: {
            topics: rotateTopics(orderedTopics, offset),
            totalCount: orderedTopics.length,
            updatedAt,
            imageServiceEnabled: config.enabled,
            imageServiceTemplate: config.urlTemplate,
          },
        }),
      );
      HotTopicPosterWidget.updateTimeline(entries);
      return;
    }

    const slot = Math.floor(now.getTime() / ROTATION_INTERVAL_MS) % orderedTopics.length;
    HotTopicPosterWidget.updateSnapshot({
      topics: rotateTopics(orderedTopics, slot),
      totalCount: orderedTopics.length,
      updatedAt,
      imageServiceEnabled: config.enabled,
      imageServiceTemplate: config.urlTemplate,
    });
  } catch (error) {
    if (__DEV__) {
      console.warn('[HotTopicPosterWidget] Failed to update widget timeline:', error);
    }
  }
}

function toBasePosterTopic(topic: TopicSummary, rank: number): WidgetPosterTopic {
  return {
    id: topic.id,
    rank,
    title: topic.title.trim(),
    nodeName: topic.node?.name?.trim() || undefined,
    nodeTitle: topic.node?.title || topic.node?.name || 'V2EX',
    replies: topic.replies ?? 0,
    username: topic.member?.username ?? '',
  };
}

/**
 * 将今日热议帖子及封面大图同步到「热议画报」桌面小组件，并配置自动轮播时间线。
 */
export async function syncHotTopicPosterWidget(
  topics: TopicSummary[],
  options?: { imageService?: { enabled: boolean; urlTemplate: string } },
): Promise<void> {
  if (!isWidgetPlatform()) {
    return;
  }

  const seq = ++latestSyncSeq;
  const config = options?.imageService ?? (await loadImageServiceSnapshot());
  if (seq !== latestSyncSeq) {
    return;
  }

  const activeTemplate = config.enabled ? config.urlTemplate.trim() : '';
  if (lastUsedTemplate !== null && lastUsedTemplate !== activeTemplate) {
    clearAllCachedPosters();
  }
  lastUsedTemplate = activeTemplate;

  const baseTopics = topics
    .filter(
      (topic) => !isTopicModeratedSnapshot(topic.id, topic.member?.username, topic.member?.id),
    )
    .slice(0, MAX_POSTER_TOPICS)
    .map((topic, index) => toBasePosterTopic(topic, index + 1));

  const keepTopicIds = new Set(baseTopics.map((topic) => topic.id));
  pruneStalePosters(keepTopicIds);

  const canLoadImages = Boolean(activeTemplate && widgetsDirectory);
  const initialTopics: WidgetPosterTopic[] = baseTopics.map((topic) => ({
    ...topic,
    imageUri: canLoadImages ? getExistingLocalPosterUri(topic.id) : undefined,
  }));

  pushPosterWidgetTimeline(orderTopicsForDisplay(initialTopics), {
    enabled: config.enabled,
    urlTemplate: config.urlTemplate,
  });

  if (!canLoadImages || baseTopics.length === 0) {
    return;
  }

  const missingTargets = initialTopics
    .filter((topic) => !topic.imageUri)
    .map((topic) => {
      const remoteUrl = buildTopicImageUrl(activeTemplate, topic.id);
      return remoteUrl ? { topicId: topic.id, remoteUrl } : null;
    })
    .filter((item): item is { topicId: number; remoteUrl: string } => item !== null);

  if (missingTargets.length === 0) {
    return;
  }

  const results = await Promise.allSettled(
    missingTargets.map(async ({ topicId, remoteUrl }) => ({
      topicId,
      localUri: await ensureLocalPosterUri(topicId, remoteUrl),
    })),
  );

  if (seq !== latestSyncSeq) {
    return;
  }

  const downloadedMap = new Map<number, string>();
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value.localUri) {
      downloadedMap.set(result.value.topicId, result.value.localUri);
    }
  }

  if (downloadedMap.size === 0) {
    return;
  }

  const updatedTopics: WidgetPosterTopic[] = initialTopics.map((topic) => ({
    ...topic,
    imageUri: topic.imageUri ?? downloadedMap.get(topic.id),
  }));

  pushPosterWidgetTimeline(orderTopicsForDisplay(updatedTopics), {
    enabled: config.enabled,
    urlTemplate: config.urlTemplate,
  });
}
