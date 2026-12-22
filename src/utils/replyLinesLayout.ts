import type { Reply } from '@/api';

export const REPLY_LINE_COLORS_LIGHT = [
  '#485cc7',
  '#28845b',
  '#ac6319',
  '#8e5cc7',
  '#217f93',
  '#c64773',
] as const;

export const REPLY_LINE_COLORS_DARK = [
  '#7b8fe8',
  '#4fc08d',
  '#f0a050',
  '#b08be8',
  '#5cc4dd',
  '#e07aa0',
] as const;

export interface ReplyPassThroughLane {
  lane: number;
  convId: number;
  colorIndex: number;
}

export interface ReplyLineRowMeta {
  convId?: number;
  colorIndex?: number;
  stationLane?: number;
  parentRowIndex?: number;
  connectUp: boolean;
  connectDown: boolean;
  cutAbove: boolean;
  cutBelow: boolean;
  passThroughLanes: ReplyPassThroughLane[];
  /** 比站点泳道更靠近头像的贯穿泳道列表，用于在接入横线交叉处绘制微缺口 */
  crossedInnerLanes: number[];
  showJumpBadge: boolean;
  isUnlined: boolean;
}

export interface ReplyLinesLayout {
  totalLanes: number;
  rows: ReplyLineRowMeta[];
}

interface ConvInfo {
  id: number;
  rows: number[];
  next: number;
  color?: number;
  segment: SegmentInfo | null;
}

interface SegmentInfo {
  conv: ConvInfo;
  lane: number;
  rows: number[];
  cutAbove: boolean;
  cutBelow: boolean;
}

/**
 * 1:1 移植 V2EX `combo.js` `drawReplyLines` 地铁图对话连线算法，
 * 将整页连线转换为按行虚拟化切片，供 `LegendList` 高性能渲染。
 */
export function buildReplyLinesLayout(replies: readonly Reply[], maxLanes = 5): ReplyLinesLayout {
  const n = replies.length;
  if (n === 0) {
    return { totalLanes: 0, rows: [] };
  }

  const rowByReplyId = new Map<number, number>();
  for (let i = 0; i < n; i += 1) {
    rowByReplyId.set(replies[i].id, i);
  }

  const parent: number[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const pid = replies[i].parentId;
    const pIdx = pid !== undefined ? rowByReplyId.get(pid) : undefined;
    parent[i] = pIdx !== undefined && pIdx !== i ? pIdx : -1;
  }

  const root: number[] = new Array(n).fill(-1);
  const findRoot = (idx: number): number => {
    if (root[idx] >= 0) return root[idx];
    const path: number[] = [];
    const seen = new Set<number>();
    let cur = idx;
    while (cur >= 0 && root[cur] < 0 && !seen.has(cur)) {
      seen.add(cur);
      path.push(cur);
      cur = parent[cur];
    }
    const resolved = cur >= 0 && root[cur] >= 0 ? root[cur] : path[path.length - 1];
    for (const node of path) {
      root[node] = resolved;
    }
    return resolved;
  };

  const stationsOf = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const r = findRoot(i);
    const list = stationsOf.get(r);
    if (list) {
      list.push(i);
    } else {
      stationsOf.set(r, [i]);
    }
  }

  const convs: ConvInfo[] = [];
  for (const rows of stationsOf.values()) {
    if (rows.length > 1) {
      convs.push({ id: convs.length, rows, next: 0, segment: null });
    }
  }

  const convOf = new Map<number, ConvInfo>();
  for (const conv of convs) {
    for (const rowIdx of conv.rows) {
      convOf.set(rowIdx, conv);
    }
  }

  const holder: (ConvInfo | null)[] = new Array(maxLanes).fill(null);
  const segments: SegmentInfo[] = [];
  const lastUsed = [0, 0, 0, 0, 0, 0];
  const live = new Set<ConvInfo>();
  let clock = 0;

  for (let t = 0; t < n; t += 1) {
    const conv = convOf.get(t);
    if (!conv) continue;

    if (conv.color === undefined) {
      const drawn = new Set<number>();
      for (const h of holder) {
        if (h?.color !== undefined) drawn.add(h.color);
      }
      const taken = new Set<number>();
      for (const c of live) {
        if (c.color !== undefined) taken.add(c.color);
      }
      const order = [0, 1, 2, 3, 4, 5].sort(
        (a, b) =>
          Number(drawn.has(a)) - Number(drawn.has(b)) ||
          Number(taken.has(a)) - Number(taken.has(b)) ||
          lastUsed[a] - lastUsed[b],
      );
      conv.color = order[0];
      lastUsed[conv.color] = ++clock;
      live.add(conv);
    }

    if (!conv.segment) {
      let lane = 0;
      while (lane < maxLanes && holder[lane]) {
        lane += 1;
      }
      if (lane === maxLanes) {
        lane = 0;
        for (let l = 1; l < maxLanes; l += 1) {
          const curHolder = holder[l]!;
          const bestHolder = holder[lane]!;
          if (curHolder.rows[curHolder.next] > bestHolder.rows[bestHolder.next]) {
            lane = l;
          }
        }
        holder[lane]!.segment!.cutBelow = true;
        holder[lane]!.segment = null;
      }
      holder[lane] = conv;
      conv.segment = {
        conv,
        lane,
        rows: [],
        cutAbove: conv.next > 0,
        cutBelow: false,
      };
      segments.push(conv.segment);
    }

    conv.segment.rows.push(t);
    conv.next += 1;

    if (conv.next === conv.rows.length) {
      holder[conv.segment.lane] = null;
      conv.segment = null;
      live.delete(conv);
    }
  }

  let totalLanes = 0;
  const before = new Map<number, number>();
  const after = new Map<number, number>();
  const stationSegmentByRow = new Map<number, { segment: SegmentInfo; posInSegment: number }>();

  for (const s of segments) {
    if (s.lane + 1 > totalLanes) totalLanes = s.lane + 1;
    for (let k = 0; k < s.rows.length; k += 1) {
      const rowIdx = s.rows[k];
      stationSegmentByRow.set(rowIdx, { segment: s, posInSegment: k });
      if (k > 0) {
        before.set(rowIdx, s.rows[k - 1]);
      }
      if (k + 1 < s.rows.length) {
        after.set(rowIdx, s.rows[k + 1]);
      }
    }
  }

  // 为每一行统计严格贯穿该行的泳道（startRow < i < endRow，或 cutAbove/cutBelow 延续到相邻半段）
  const passThroughByRow: ReplyPassThroughLane[][] = Array.from({ length: n }, () => []);
  for (const s of segments) {
    const startRow = s.rows[0];
    const endRow = s.rows[s.rows.length - 1];
    const colorIndex = s.conv.color ?? 0;
    const stationSet = new Set(s.rows);

    for (let i = startRow + 1; i < endRow; i += 1) {
      if (!stationSet.has(i)) {
        passThroughByRow[i].push({
          lane: s.lane,
          convId: s.conv.id,
          colorIndex,
        });
      }
    }
  }

  const rows: ReplyLineRowMeta[] = new Array(n);
  for (let i = 0; i < n; i += 1) {
    const entry = stationSegmentByRow.get(i);
    const conv = convOf.get(i);
    const parentIdx = parent[i];
    const isUnlined = Boolean(replies[i].parentId) && parentIdx < 0;
    const adjacentParent = parentIdx < i ? before.get(i) : after.get(i);
    const showJumpBadge = parentIdx >= 0 && adjacentParent !== parentIdx;
    const passThroughLanes = passThroughByRow[i];

    if (!entry || !conv) {
      rows[i] = {
        connectUp: false,
        connectDown: false,
        cutAbove: false,
        cutBelow: false,
        passThroughLanes,
        crossedInnerLanes: [],
        showJumpBadge,
        isUnlined,
      };
      continue;
    }

    const { segment, posInSegment } = entry;
    const isFirst = posInSegment === 0;
    const isLast = posInSegment === segment.rows.length - 1;
    const crossedInnerLanes =
      segment.lane > 0
        ? passThroughLanes.filter((p) => p.lane < segment.lane).map((p) => p.lane)
        : [];

    rows[i] = {
      convId: conv.id,
      colorIndex: conv.color ?? 0,
      stationLane: segment.lane,
      parentRowIndex: parentIdx >= 0 ? parentIdx : undefined,
      connectUp: !isFirst,
      connectDown: !isLast,
      cutAbove: isFirst && segment.cutAbove,
      cutBelow: isLast && segment.cutBelow,
      passThroughLanes,
      crossedInnerLanes,
      showJumpBadge,
      isUnlined,
    };
  }

  return { totalLanes, rows };
}
