export const MAX_TOPIC_BODY_READ_ENTRIES = 300;

/** Max visible height (pt) of a collapsed long topic body (~7–8 lines of text). */
export const COLLAPSED_BODY_MAX_HEIGHT = 180;

/** Minimum full body height (pt) required before a topic is treated as a long post. */
export const COLLAPSIBLE_BODY_MIN_HEIGHT = 420;

/** Distance (pt) into the replies area required to consider a long topic body completely read. */
export const REACHED_REPLIES_VISIBLE_BUFFER = 24;

/** Tolerance (pt) at the bottom of the header when a long topic has no replies yet. */
export const REACHED_EMPTY_REPLIES_BUFFER = 8;

function isValidTopicId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

/**
 * Parses a persisted JSON array of read long-topic IDs (LRU order: oldest -> newest).
 */
export function parseTopicBodyReadEntries(
  raw: string | null,
  maxEntries = MAX_TOPIC_BODY_READ_ENTRIES,
): Set<number> {
  const set = new Set<number>();
  if (!raw) return set;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return set;
  }
  if (!Array.isArray(parsed)) return set;

  for (const item of parsed) {
    if (!isValidTopicId(item)) continue;
    if (set.has(item)) {
      set.delete(item);
    }
    set.add(item);
  }

  trimTopicBodyReadSet(set, maxEntries);
  return set;
}

/**
 * Serializes the LRU set of read long-topic IDs to JSON (`number[]`, oldest -> newest).
 */
export function serializeTopicBodyReadEntries(
  set: ReadonlySet<number>,
  maxEntries = MAX_TOPIC_BODY_READ_ENTRIES,
): string {
  const entries = Array.from(set.values());
  const sliced = entries.length > maxEntries ? entries.slice(entries.length - maxEntries) : entries;
  return JSON.stringify(sliced);
}

/**
 * Evicts the least recently used topic IDs from the front of the Set when exceeding `maxEntries`.
 */
export function trimTopicBodyReadSet(
  set: Set<number>,
  maxEntries = MAX_TOPIC_BODY_READ_ENTRIES,
): void {
  const safeMax = Math.max(0, Math.floor(maxEntries));
  while (set.size > safeMax) {
    const oldestKey = set.values().next().value;
    if (oldestKey === undefined) break;
    set.delete(oldestKey);
  }
}

/**
 * Marks `topicId` as read in the in-memory LRU set (moving it to most-recent).
 * Returns `true` when the set order or membership changed.
 */
export function markTopicBodyReadInSet(
  set: Set<number>,
  topicId: number,
  maxEntries = MAX_TOPIC_BODY_READ_ENTRIES,
): boolean {
  if (!isValidTopicId(topicId)) return false;

  if (set.has(topicId)) {
    // Check if already the most-recent entry to skip redundant persistence.
    let lastKey: number | undefined;
    for (const key of set) {
      lastKey = key;
    }
    if (lastKey === topicId) return false;
    set.delete(topicId);
  }

  set.add(topicId);
  trimTopicBodyReadSet(set, maxEntries);
  return true;
}

export function isLongTopicBody(bodyHeight: number): boolean {
  return Number.isFinite(bodyHeight) && bodyHeight >= COLLAPSIBLE_BODY_MIN_HEIGHT;
}

export interface TopicBodyReadScrollInput {
  isTopicPreview: boolean;
  hasUserScrolled: boolean;
  bodyHeight: number;
  /** Y coordinate where the replies list begins (height of TopicDetailHeader). */
  repliesStartY: number;
  contentOffsetY: number;
  layoutHeight: number;
  hasReplies: boolean;
}

/**
 * Determines whether the user has scrolled past a long topic body into the replies section.
 * Requires user-initiated scroll so programmatic jumps (e.g. reply deep links) do not falsely
 * mark an unread long topic as read.
 */
export function hasScrolledPastTopicBody(input: TopicBodyReadScrollInput): boolean {
  const {
    isTopicPreview,
    hasUserScrolled,
    bodyHeight,
    repliesStartY,
    contentOffsetY,
    layoutHeight,
    hasReplies,
  } = input;

  if (isTopicPreview || !hasUserScrolled) return false;
  if (!isLongTopicBody(bodyHeight)) return false;
  if (repliesStartY <= 0 || layoutHeight <= 0) return false;

  const visibleBottomY = contentOffsetY + layoutHeight;
  if (hasReplies) {
    return visibleBottomY >= repliesStartY + REACHED_REPLIES_VISIBLE_BUFFER;
  }
  return visibleBottomY >= repliesStartY - REACHED_EMPTY_REPLIES_BUFFER;
}

export interface TopicBodyCollapseStateInput {
  wasReadOnEntry: boolean;
  isExpanded: boolean;
}

export interface TopicBodyCollapseState {
  shouldClip: boolean;
  showExpandControl: boolean;
  showCollapseControl: boolean;
}

/**
 * Resolves clipping and toggle controls for a topic body.
 * Purely derived from `(wasReadOnEntry, isExpanded)` — independent of live `onLayout`
 * measurements and preview transitions — so the body can never flash or oscillate after mount.
 * Only long topics (`>= COLLAPSIBLE_BODY_MIN_HEIGHT`) are persisted to the read store.
 */
export function resolveTopicBodyCollapseState({
  wasReadOnEntry,
  isExpanded,
}: TopicBodyCollapseStateInput): TopicBodyCollapseState {
  if (!wasReadOnEntry) {
    return {
      shouldClip: false,
      showExpandControl: false,
      showCollapseControl: false,
    };
  }

  if (!isExpanded) {
    return {
      shouldClip: true,
      showExpandControl: true,
      showCollapseControl: false,
    };
  }

  return {
    shouldClip: false,
    showExpandControl: false,
    showCollapseControl: true,
  };
}
