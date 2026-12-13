import type { Reply } from '@/api';

export interface ReplyTreeGuide {
  /** Visual indentation column level (0 .. visualDepth - 1) */
  level: number;
  /** Reply ID owning this ancestor line (tapping folds that ancestor) */
  ownerId: number;
  /** Whether this ancestor column continues below the current row */
  continuesBelow: boolean;
}

export interface ReplyTreeRow {
  reply: Reply;
  rawDepth: number;
  visualDepth: number;
  isStraight: boolean;
  hasChildren: boolean;
  descendantCount: number;
  isFolded: boolean;
  hasTopDivider: boolean;
  parentOwnerId?: number;
  parentContinuesBelow: boolean;
  ancestorGuides: ReplyTreeGuide[];
}

/**
 * Style `d`（树形缩进）纯布局计算：
 * 1. 单次栈扫描统计每条回复的总子孙数；
 * 2. 完整复刻 V2EX `toggleReplyTree` 折叠过滤逻辑（展开外层时保留内部已单独折叠的子树）；
 * 3. 计算每行的可视缩进、直连标记、祖先贯穿竖线及点击折叠归属。
 */
export function buildReplyTreeRows(
  replies: readonly Reply[],
  collapsedIds: ReadonlySet<number>,
  maxVisualDepth = 5,
): ReplyTreeRow[] {
  const n = replies.length;
  if (n === 0) return [];

  // 1. 统计每条回复的总子孙数
  const descendantCount = new Int32Array(n);
  const countStack: { index: number; depth: number; count: number }[] = [];

  for (let i = 0; i < n; i += 1) {
    const d = Math.max(0, replies[i].threadDepth ?? 0);
    while (countStack.length > 0 && countStack[countStack.length - 1].depth >= d) {
      const popped = countStack.pop()!;
      descendantCount[popped.index] = popped.count;
      if (countStack.length > 0) {
        countStack[countStack.length - 1].count += popped.count + 1;
      }
    }
    countStack.push({ index: i, depth: d, count: 0 });
  }
  while (countStack.length > 0) {
    const popped = countStack.pop()!;
    descendantCount[popped.index] = popped.count;
    if (countStack.length > 0) {
      countStack[countStack.length - 1].count += popped.count + 1;
    }
  }

  // 2. 折叠过滤 & 记录各深度的当前直接祖先 ID
  interface VisibleNode {
    reply: Reply;
    rawDepth: number;
    descendants: number;
    isFolded: boolean;
    ownerByRawDepth: number[];
  }

  const visible: VisibleNode[] = [];
  const activeOwners: number[] = [];
  let foldedDepth = Infinity;

  for (let i = 0; i < n; i += 1) {
    const reply = replies[i];
    const d = Math.max(0, reply.threadDepth ?? 0);
    activeOwners.length = d;
    activeOwners[d] = reply.id;

    if (d > foldedDepth) {
      continue;
    }
    foldedDepth = Infinity;

    const descendants = descendantCount[i];
    const isFolded = descendants > 0 && collapsedIds.has(reply.id);
    if (isFolded) {
      foldedDepth = d;
    }

    visible.push({
      reply,
      rawDepth: d,
      descendants,
      isFolded,
      ownerByRawDepth: activeOwners.slice(0, d + 1),
    });
  }

  // 3. 逆向扫描计算每个祖先深度是否在下方仍有兄弟分支延续
  const vLen = visible.length;
  const maxRawSeen = visible.reduce((m, item) => Math.max(m, item.rawDepth), 0);
  const continuationAtRawLevel = new Array<boolean>(maxRawSeen + 2).fill(false);
  const rawContinuationsPerRow: boolean[][] = new Array(vLen);

  for (let k = vLen - 1; k >= 0; k -= 1) {
    const d = visible[k].rawDepth;
    rawContinuationsPerRow[k] = continuationAtRawLevel.slice(0, d);

    for (let lvl = d; lvl < continuationAtRawLevel.length; lvl += 1) {
      continuationAtRawLevel[lvl] = false;
    }
    if (d > 0) {
      continuationAtRawLevel[d - 1] = true;
    }
  }

  return visible.map((node, index) => {
    const { reply, rawDepth, descendants, isFolded, ownerByRawDepth } = node;
    const visualDepth = Math.min(rawDepth, maxVisualDepth);
    const isStraight = Boolean(reply.isTreeStraight) || rawDepth > maxVisualDepth;
    const rowContinuations = rawContinuationsPerRow[index];

    const parentOwnerId = rawDepth > 0 ? ownerByRawDepth[rawDepth - 1] : undefined;
    const parentContinuesBelow = rawDepth > 0 ? Boolean(rowContinuations[rawDepth - 1]) : false;

    // 合并并保留可见祖先引导线（按可视列去重，优先保留仍在延续的最内层祖先）
    const guidesByVisualLevel = new Map<number, ReplyTreeGuide>();
    const guideMaxRaw = isStraight ? rawDepth : Math.max(0, rawDepth - 1);
    for (let rawLvl = 0; rawLvl < guideMaxRaw; rawLvl += 1) {
      const continues = Boolean(rowContinuations[rawLvl]);
      if (!continues) continue;
      const visualLvl = Math.min(rawLvl, maxVisualDepth);
      if (!isStraight && visualLvl >= visualDepth - 1) continue;
      guidesByVisualLevel.set(visualLvl, {
        level: visualLvl,
        ownerId: ownerByRawDepth[rawLvl],
        continuesBelow: true,
      });
    }

    return {
      reply,
      rawDepth,
      visualDepth,
      isStraight,
      hasChildren: descendants > 0,
      descendantCount: descendants,
      isFolded,
      hasTopDivider: index > 0 && rawDepth === 0,
      parentOwnerId,
      parentContinuesBelow,
      ancestorGuides: Array.from(guidesByVisualLevel.values()).sort((a, b) => a.level - b.level),
    };
  });
}

/**
 * 复刻 V2EX `revealReply`：当跳转到被折叠子树内部的目标回复时，
 * 返回需要依次展开的所有已折叠祖先 ID。
 */
export function findAncestorsToUnfold(
  replies: readonly Reply[],
  targetReplyId: number,
  collapsedIds: ReadonlySet<number>,
): number[] {
  const targetIndex = replies.findIndex((item) => item.id === targetReplyId);
  if (targetIndex <= 0) return [];

  let depth = Math.max(0, replies[targetIndex].threadDepth ?? 0);
  if (depth === 0) return [];

  const toUnfold: number[] = [];
  for (let i = targetIndex - 1; i >= 0 && depth > 0; i -= 1) {
    const d = Math.max(0, replies[i].threadDepth ?? 0);
    if (d < depth) {
      depth = d;
      if (collapsedIds.has(replies[i].id)) {
        toUnfold.unshift(replies[i].id);
      }
    }
  }
  return toUnfold;
}
