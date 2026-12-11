import type { WidgetConfigurationEnum } from 'expo-widgets';
import { Platform } from 'react-native';

import type { NodeSummary, TopicSummary } from '@/api/types';
import { isTopicModeratedSnapshot } from '@/store/ModerationProvider';
import { getPrefItem, setPrefItem, STORAGE_KEYS } from '@/store/storage';

import { NodeTopicsWidget } from './NodeTopicsWidget';
import {
  DEFAULT_WIDGET_NODE_NAME,
  DEFAULT_WIDGET_NODES,
  type NodeTopicsWidgetProps,
  type WidgetNodeBucket,
  type WidgetNodeTopic,
} from './types';

const MAX_TOPICS_PER_NODE = 7;
const MAX_CACHED_NODES = 20;
const MAX_PRIORITY_NODES = 16;
const MAX_PICKER_OPTIONS = 200;
const NODE_STALE_MS = 5 * 60 * 1000;

interface CachedNodeEntry {
  bucket: WidgetNodeBucket;
  syncedAt: number;
}

interface PersistedNodeWidgetState {
  defaultNodeName: string;
  priorityNodes: string[];
  entries: Record<string, CachedNodeEntry>;
  nodeTitles: Record<string, string>;
}

function createDefaultTitles(): Record<string, string> {
  return Object.fromEntries(DEFAULT_WIDGET_NODES.map((item) => [item.value, item.name]));
}

const memoryState: PersistedNodeWidgetState = {
  defaultNodeName: DEFAULT_WIDGET_NODE_NAME,
  priorityNodes: [],
  entries: {},
  nodeTitles: createDefaultTitles(),
};

let hydratePromise: Promise<void> | null = null;
let lastPickerSignature = '';

function isWidgetPlatform(): boolean {
  return Platform.OS === 'ios' || Platform.OS === 'android';
}

function normalizeNodeName(nodeName: string): string {
  return nodeName.trim();
}

function formatUpdatedAt(date: Date): string {
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours}:${minutes}`;
}

function toWidgetNodeTopic(topic: TopicSummary): WidgetNodeTopic {
  return {
    id: topic.id,
    title: topic.title.trim(),
    replies: topic.replies ?? 0,
    username: topic.member?.username ?? '',
  };
}

function sanitizePersistedState(raw: unknown): PersistedNodeWidgetState | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }

  const candidate = raw as Partial<PersistedNodeWidgetState>;
  const defaultNodeName =
    typeof candidate.defaultNodeName === 'string' && candidate.defaultNodeName.trim()
      ? candidate.defaultNodeName.trim()
      : DEFAULT_WIDGET_NODE_NAME;

  const priorityNodes = Array.isArray(candidate.priorityNodes)
    ? candidate.priorityNodes
        .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
        .map((item) => item.trim())
        .slice(0, MAX_PRIORITY_NODES)
    : [];

  const nodeTitles: Record<string, string> = {
    ...createDefaultTitles(),
  };
  if (candidate.nodeTitles && typeof candidate.nodeTitles === 'object') {
    for (const [key, value] of Object.entries(candidate.nodeTitles)) {
      const normalizedKey = key.trim();
      if (normalizedKey && typeof value === 'string' && value.trim()) {
        nodeTitles[normalizedKey] = value.trim();
      }
    }
  }

  const entries: Record<string, CachedNodeEntry> = {};
  if (candidate.entries && typeof candidate.entries === 'object') {
    for (const [key, entry] of Object.entries(candidate.entries)) {
      const normalizedKey = key.trim();
      if (!normalizedKey || !entry || typeof entry !== 'object') {
        continue;
      }
      const typedEntry = entry as Partial<CachedNodeEntry>;
      const bucket = typedEntry.bucket;
      if (!bucket || typeof bucket !== 'object' || !Array.isArray(bucket.topics)) {
        continue;
      }
      const topics: WidgetNodeTopic[] = bucket.topics
        .filter(
          (item): item is WidgetNodeTopic =>
            Boolean(item) && typeof item.id === 'number' && typeof item.title === 'string',
        )
        .slice(0, MAX_TOPICS_PER_NODE)
        .map((item) => ({
          id: item.id,
          title: item.title,
          replies: typeof item.replies === 'number' ? item.replies : 0,
          username: typeof item.username === 'string' ? item.username : '',
        }));

      entries[normalizedKey] = {
        bucket: {
          nodeName: normalizedKey,
          nodeTitle:
            typeof bucket.nodeTitle === 'string' && bucket.nodeTitle.trim()
              ? bucket.nodeTitle.trim()
              : (nodeTitles[normalizedKey] ?? normalizedKey),
          topics,
          updatedAt: typeof bucket.updatedAt === 'string' ? bucket.updatedAt : '',
          syncedAt: typeof typedEntry.syncedAt === 'number' ? typedEntry.syncedAt : 0,
        },
        syncedAt: typeof typedEntry.syncedAt === 'number' ? typedEntry.syncedAt : 0,
      };
    }
  }

  return {
    defaultNodeName,
    priorityNodes,
    entries,
    nodeTitles,
  };
}

async function ensureHydrated(): Promise<void> {
  if (hydratePromise) {
    return hydratePromise;
  }

  hydratePromise = (async () => {
    try {
      const saved = await getPrefItem(STORAGE_KEYS.NODE_TOPICS_WIDGET_CACHE);
      if (!saved) {
        return;
      }
      const parsed = sanitizePersistedState(JSON.parse(saved));
      if (!parsed) {
        return;
      }

      if (memoryState.defaultNodeName === DEFAULT_WIDGET_NODE_NAME) {
        memoryState.defaultNodeName = parsed.defaultNodeName;
      }

      const mergedPriority = new Set<string>([
        ...memoryState.priorityNodes,
        ...parsed.priorityNodes,
      ]);
      memoryState.priorityNodes = [...mergedPriority].slice(0, MAX_PRIORITY_NODES);

      memoryState.nodeTitles = {
        ...parsed.nodeTitles,
        ...memoryState.nodeTitles,
      };

      for (const [nodeName, entry] of Object.entries(parsed.entries)) {
        const existing = memoryState.entries[nodeName];
        if (!existing || entry.syncedAt > existing.syncedAt) {
          memoryState.entries[nodeName] = entry;
        }
      }
    } catch {
      // Ignore corrupted persisted cache
    }
  })();

  return hydratePromise;
}

function pruneCachedEntries(): void {
  const keys = Object.keys(memoryState.entries);
  if (keys.length <= MAX_CACHED_NODES) {
    return;
  }

  const protectedSet = new Set<string>([
    DEFAULT_WIDGET_NODE_NAME,
    memoryState.defaultNodeName,
    ...memoryState.priorityNodes,
  ]);

  const sortedEvictable = keys
    .map((key) => ({
      key,
      isProtected: protectedSet.has(key),
      syncedAt: memoryState.entries[key]?.syncedAt ?? 0,
    }))
    .sort((a, b) => {
      if (a.isProtected !== b.isProtected) {
        return a.isProtected ? 1 : -1;
      }
      return a.syncedAt - b.syncedAt;
    });

  const excess = keys.length - MAX_CACHED_NODES;
  for (let i = 0; i < excess; i += 1) {
    const target = sortedEvictable[i];
    if (target) {
      delete memoryState.entries[target.key];
    }
  }
}

function buildWidgetProps(): NodeTopicsWidgetProps {
  const nodesByName: Record<string, WidgetNodeBucket> = {};
  for (const [nodeName, entry] of Object.entries(memoryState.entries)) {
    nodesByName[nodeName] = entry.bucket;
  }

  return {
    defaultNodeName: memoryState.defaultNodeName || DEFAULT_WIDGET_NODE_NAME,
    nodesByName,
    nodeTitles: { ...memoryState.nodeTitles },
  };
}

function pushSnapshotToWidget(): void {
  if (!isWidgetPlatform()) {
    return;
  }

  try {
    NodeTopicsWidget.updateSnapshot(buildWidgetProps());
  } catch (error) {
    if (__DEV__) {
      console.warn('[NodeTopicsWidget] Failed to update widget snapshot:', error);
    }
  }
}

async function persistState(): Promise<void> {
  try {
    await setPrefItem(STORAGE_KEYS.NODE_TOPICS_WIDGET_CACHE, JSON.stringify(memoryState));
  } catch {
    // Ignore persistence errors
  }
}

/**
 * 将某个节点的最新主题写入小组件多节点缓存并刷新桌面小组件。
 */
export async function syncNodeTopicsToWidget(
  rawNodeName: string,
  topics: TopicSummary[],
  explicitNodeTitle?: string,
): Promise<void> {
  if (!isWidgetPlatform()) {
    return;
  }

  const nodeName = normalizeNodeName(rawNodeName);
  if (!nodeName) {
    return;
  }

  await ensureHydrated();

  const filteredTopics = topics
    .filter(
      (topic) => !isTopicModeratedSnapshot(topic.id, topic.member?.username, topic.member?.id),
    )
    .slice(0, MAX_TOPICS_PER_NODE)
    .map(toWidgetNodeTopic);

  const inferredTitle =
    explicitNodeTitle?.trim() ||
    topics.find((item) => item.node?.title?.trim())?.node?.title?.trim() ||
    memoryState.nodeTitles[nodeName] ||
    nodeName;

  memoryState.nodeTitles[nodeName] = inferredTitle;

  const now = new Date();
  const syncedAt = now.getTime();
  memoryState.entries[nodeName] = {
    bucket: {
      nodeName,
      nodeTitle: inferredTitle,
      topics: filteredTopics,
      updatedAt: formatUpdatedAt(now),
      syncedAt,
    },
    syncedAt,
  };

  pruneCachedEntries();
  pushSnapshotToWidget();
  await persistState();
}

/**
 * 获取当前节点桌面小组件的默认节点名称与展示标题。
 */
export async function getNodeTopicsWidgetDefaultNode(): Promise<{
  nodeName: string;
  nodeTitle: string;
}> {
  await ensureHydrated();
  const nodeName = memoryState.defaultNodeName || DEFAULT_WIDGET_NODE_NAME;
  const nodeTitle =
    memoryState.entries[nodeName]?.bucket.nodeTitle || memoryState.nodeTitles[nodeName] || nodeName;
  return { nodeName, nodeTitle };
}

/**
 * 将用户从小组件进入或明确关注的节点提升为高优先级，以便后续优先自动刷新。
 */
export async function markWidgetPriorityNode(
  rawNodeName: string,
  nodeTitle?: string,
): Promise<void> {
  if (!isWidgetPlatform()) {
    return;
  }

  const nodeName = normalizeNodeName(rawNodeName);
  if (!nodeName) {
    return;
  }

  await ensureHydrated();

  memoryState.priorityNodes = [
    nodeName,
    ...memoryState.priorityNodes.filter((item) => item !== nodeName),
  ].slice(0, MAX_PRIORITY_NODES);
  memoryState.defaultNodeName = nodeName;

  if (nodeTitle?.trim()) {
    memoryState.nodeTitles[nodeName] = nodeTitle.trim();
    const existingEntry = memoryState.entries[nodeName];
    if (existingEntry) {
      existingEntry.bucket = {
        ...existingEntry.bucket,
        nodeTitle: nodeTitle.trim(),
      };
    }
  }

  pushSnapshotToWidget();
  await persistState();
}

/**
 * 仅更新节点名称标题（例如节点详情加载完成时）。
 */
export async function updateWidgetNodeTitle(rawNodeName: string, nodeTitle: string): Promise<void> {
  if (!isWidgetPlatform()) {
    return;
  }

  const nodeName = normalizeNodeName(rawNodeName);
  const trimmedTitle = nodeTitle.trim();
  if (!nodeName || !trimmedTitle) {
    return;
  }

  await ensureHydrated();

  if (
    memoryState.nodeTitles[nodeName] === trimmedTitle &&
    memoryState.entries[nodeName]?.bucket.nodeTitle === trimmedTitle
  ) {
    return;
  }

  memoryState.nodeTitles[nodeName] = trimmedTitle;
  const existingEntry = memoryState.entries[nodeName];
  if (existingEntry) {
    existingEntry.bucket = {
      ...existingEntry.bucket,
      nodeTitle: trimmedTitle,
    };
  }

  pushSnapshotToWidget();
  await persistState();
}

export interface SyncNodeWidgetPickerOptionsInput {
  favoriteNodes?: NodeSummary[];
  homeTabNodes?: { name: string; title: string }[];
  allNodes?: NodeSummary[];
}

/**
 * 下发 iOS 系统「编辑小组件 -> 节点」动态可选列表（收藏节点 > 首页标签 > 常用节点 > 热门节点 > 全站节点）。
 */
export async function syncNodeWidgetPickerOptions(
  input: SyncNodeWidgetPickerOptionsInput,
): Promise<void> {
  if (!isWidgetPlatform()) {
    return;
  }

  await ensureHydrated();

  const seen = new Set<string>();
  const options: WidgetConfigurationEnum[] = [];
  const nextTitles: Record<string, string> = {
    ...memoryState.nodeTitles,
  };

  const pushOption = (rawValue: string, rawName: string, subtitle?: string) => {
    if (options.length >= MAX_PICKER_OPTIONS) {
      return;
    }
    const value = normalizeNodeName(rawValue);
    if (!value || seen.has(value)) {
      return;
    }
    const name = rawName.trim() || nextTitles[value] || value;
    seen.add(value);
    nextTitles[value] = name;
    options.push({
      name,
      value,
      ...(subtitle ? { subtitle } : {}),
    });
  };

  for (const node of input.favoriteNodes ?? []) {
    pushOption(node.name, node.title || node.name, `收藏 · /${node.name}`);
  }

  for (const node of input.homeTabNodes ?? []) {
    pushOption(node.name, node.title || node.name, `首页标签 · /${node.name}`);
  }

  for (const nodeName of memoryState.priorityNodes) {
    pushOption(nodeName, nextTitles[nodeName] || nodeName, `常用 · /${nodeName}`);
  }

  for (const node of DEFAULT_WIDGET_NODES) {
    pushOption(node.value, node.name, `热门 · /${node.value}`);
  }

  for (const node of input.allNodes ?? []) {
    pushOption(node.name, node.title || node.name, `/${node.name}`);
  }

  let titlesChanged = false;
  for (const [key, value] of Object.entries(nextTitles)) {
    if (memoryState.nodeTitles[key] !== value) {
      memoryState.nodeTitles[key] = value;
      titlesChanged = true;
    }
  }

  if (Platform.OS === 'ios') {
    const signature = JSON.stringify(options);
    if (signature !== lastPickerSignature) {
      lastPickerSignature = signature;
      try {
        NodeTopicsWidget.setConfigurationParameterEnum('node', options);
      } catch (error) {
        if (__DEV__) {
          console.warn('[NodeTopicsWidget] Failed to set picker options:', error);
        }
      }
    }
  }

  if (titlesChanged) {
    pushSnapshotToWidget();
    await persistState();
  }
}

/**
 * 返回当前需要主动刷新（未缓存或超过过期阈值）的节点列表。
 */
export async function getStaleWidgetNodesToRefresh(options: {
  homeTabNodeNames?: string[];
  favoriteNodeNames?: string[];
  maxCount?: number;
}): Promise<string[]> {
  if (!isWidgetPlatform()) {
    return [];
  }

  await ensureHydrated();

  const maxCount = options.maxCount ?? 6;
  const now = Date.now();
  const ordered: string[] = [];
  const seen = new Set<string>();

  const addCandidate = (rawName: string) => {
    const name = normalizeNodeName(rawName);
    if (!name || seen.has(name)) {
      return;
    }
    seen.add(name);
    ordered.push(name);
  };

  for (const name of memoryState.priorityNodes) {
    addCandidate(name);
  }
  addCandidate(DEFAULT_WIDGET_NODE_NAME);
  for (const name of options.favoriteNodeNames ?? []) {
    addCandidate(name);
  }
  for (const name of options.homeTabNodeNames ?? []) {
    addCandidate(name);
  }
  for (const item of DEFAULT_WIDGET_NODES) {
    addCandidate(item.value);
  }

  const stale: string[] = [];
  for (const nodeName of ordered) {
    if (stale.length >= maxCount) {
      break;
    }
    const entry = memoryState.entries[nodeName];
    if (!entry || entry.bucket.topics.length === 0 || now - entry.syncedAt >= NODE_STALE_MS) {
      stale.push(nodeName);
    }
  }

  return stale;
}

/**
 * 当屏蔽用户/隐藏主题规则变化时，立刻对已缓存的小组件节点重新过滤并推送。
 */
export async function resyncNodeTopicsWidgetForModeration(): Promise<void> {
  if (!isWidgetPlatform()) {
    return;
  }

  await ensureHydrated();

  let changed = false;
  for (const entry of Object.values(memoryState.entries)) {
    const nextTopics = entry.bucket.topics.filter(
      (topic) => !isTopicModeratedSnapshot(topic.id, topic.username),
    );
    if (nextTopics.length !== entry.bucket.topics.length) {
      entry.bucket = {
        ...entry.bucket,
        topics: nextTopics,
      };
      changed = true;
    }
  }

  if (changed) {
    pushSnapshotToWidget();
    await persistState();
  }
}
