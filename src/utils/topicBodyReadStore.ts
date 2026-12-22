import AsyncStorage from '@react-native-async-storage/async-storage';

import { STORAGE_KEYS } from '@/store/storage';
import {
  markTopicBodyReadInSet,
  parseTopicBodyReadEntries,
  serializeTopicBodyReadEntries,
} from '@/utils/topicBodyReadState';

const readTopicIds = new Set<number>();
/** Topics marked read before hydration completes are preserved ahead of disk entries. */
const dirtyBeforeHydrate = new Set<number>();

let hydrated = false;
let hydratePromise: Promise<void> | null = null;

export function isTopicBodyReadStoreHydrated(): boolean {
  return hydrated;
}

export function isTopicBodyRead(topicId: number): boolean {
  return topicId > 0 && readTopicIds.has(topicId);
}

/**
 * Lazily hydrates persisted read long-topic IDs from AsyncStorage once per session.
 */
export function hydrateTopicBodyReadStore(): Promise<void> {
  if (hydrated) return Promise.resolve();
  if (hydratePromise) return hydratePromise;

  hydratePromise = AsyncStorage.getItem(STORAGE_KEYS.TOPIC_BODY_READ)
    .then((raw) => {
      const diskSet = parseTopicBodyReadEntries(raw);
      if (dirtyBeforeHydrate.size > 0) {
        const recentIds = Array.from(readTopicIds.values());
        readTopicIds.clear();
        for (const id of diskSet) {
          if (!dirtyBeforeHydrate.has(id)) {
            readTopicIds.add(id);
          }
        }
        for (const id of recentIds) {
          readTopicIds.add(id);
        }
      } else {
        readTopicIds.clear();
        for (const id of diskSet) {
          readTopicIds.add(id);
        }
      }
    })
    .catch((err) => {
      console.warn('[topicBodyReadStore] Failed to hydrate:', err);
    })
    .finally(() => {
      hydrated = true;
      dirtyBeforeHydrate.clear();
      hydratePromise = null;
    });

  return hydratePromise;
}

/**
 * Marks `topicId` as completely read in memory immediately and persists asynchronously.
 */
export function markTopicBodyRead(topicId: number): void {
  if (!hydrated) {
    dirtyBeforeHydrate.add(topicId);
  }
  const changed = markTopicBodyReadInSet(readTopicIds, topicId);
  if (!changed) return;

  const serialized = serializeTopicBodyReadEntries(readTopicIds);
  void AsyncStorage.setItem(STORAGE_KEYS.TOPIC_BODY_READ, serialized).catch((err) => {
    console.warn('[topicBodyReadStore] Failed to persist:', err);
  });
}
