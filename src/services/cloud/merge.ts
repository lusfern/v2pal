// One value per preference, except the tabs and their default which move together.
export type Mode = 'merge' | 'restore' | 'replace';
export type ListKind = 'history' | 'search' | 'nodes' | 'images';
export type RemovedListKeys = number | string | readonly string[];
export interface Stamp {
  synced?: boolean; // Local only. Excluded from the CloudKit snapshot.
  at: number;
  times?: Record<string, number>;
  removed?: Record<string, number>;
  cleared?: number;
}
export interface Field extends Stamp {
  values: (string | null)[];
}
export interface Snapshot {
  version: 1;
  generation: number;
  fields: Record<string, Field>;
}

type Item =
  | string
  | { id: number; viewedAt: number }
  | { name: string; viewedAt?: number }
  | { url: string; uploadedAt: number };
function entries(raw: string | null) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const items: Item[] = parsed as Item[];
  return items.map((item) => ({
    item,
    key:
      typeof item === 'string'
        ? 'q:' + item
        : 'id' in item
          ? 't:' + item.id
          : 'url' in item
            ? 'u:' + item.url
            : 'n:' + item.name.toLowerCase(),
    stampedAt:
      typeof item !== 'string'
        ? 'viewedAt' in item
          ? item.viewedAt
          : 'uploadedAt' in item
            ? item.uploadedAt
            : undefined
        : undefined,
  }));
}

function normalizeRemovedKeys(removed?: RemovedListKeys): string[] {
  if (typeof removed === 'number') {
    return removed ? ['t:' + removed] : [];
  }
  if (typeof removed === 'string') {
    return removed ? [removed.startsWith('n:') ? removed : 'u:' + removed] : [];
  }
  if (Array.isArray(removed)) {
    return removed.filter(Boolean).map((u) => 'u:' + u);
  }
  return [];
}

// Advance past every observed clock, including remote devices ahead of local time.
export function nextTime(previous: Stamp | undefined, now: number) {
  if (!previous) return now;
  let latest = Math.max(previous.at, previous.cleared ?? 0);
  for (const time of Object.values(previous.times ?? {})) latest = Math.max(latest, time);
  return Math.max(now, latest + 1);
}

// Keep only ordering and deletion metadata locally. Never retain deleted titles or search terms.
export function stampList(
  raw: string | null,
  previous: Stamp | undefined,
  at: number,
  removed?: RemovedListKeys,
): Stamp {
  const rows = entries(raw);
  const removedKeys = normalizeRemovedKeys(removed);
  at = nextTime(previous, at);
  if (!rows.length && removedKeys.length === 0) return { at, cleared: at, times: {}, removed: {} };
  const nextRemoved = { ...previous?.removed };
  const times: Record<string, number> = {};
  for (const [index, { key, stampedAt }] of rows.entries()) {
    const prior = previous?.times?.[key] ?? 0;
    const isNewTopEntry =
      previous && removedKeys.length === 0 && index === 0 && stampedAt && !prior;
    times[key] = stampedAt
      ? Math.max(stampedAt, prior, isNewTopEntry ? at : 0)
      : index === 0
        ? at
        : prior || at - index;
    delete nextRemoved[key];
  }
  // Removing the last visible entry must not erase unseen items on another device.
  for (const key of removedKeys) {
    nextRemoved[key] = at;
  }
  return { at, times, removed: nextRemoved, cleared: previous?.cleared ?? 0 };
}

export function reconcile(
  local: Field,
  remote: Field | undefined,
  kind: ListKind | undefined,
  mode: Mode,
  now: number,
): Field {
  if (mode === 'restore') return remote ?? { at: 0, values: local.values.map(() => null) };
  if (mode === 'replace') {
    now = nextTime(remote, now);
    if (!kind) return { at: now, values: local.values };
    const stamp = stampList(local.values[0], undefined, now);
    // An explicit replacement also invalidates older copies on offline devices.
    return {
      ...stamp,
      cleared: now - 1,
      times: Object.fromEntries(Object.keys(stamp.times ?? {}).map((k) => [k, now])),
      values: local.values,
    };
  }
  if (!remote) return local;
  if (!kind) return local.at > remote.at ? local : remote;
  const cleared = Math.max(local.cleared ?? 0, remote.cleared ?? 0);
  const removed: Record<string, number> = {};
  const byId = new Map<string, { item: Item; time: number }>();
  for (const field of [remote, local]) {
    for (const [key, time] of Object.entries(field.removed ?? {})) {
      if (time > cleared) removed[key] = Math.max(removed[key] ?? 0, time);
    }
    for (const { key, item, stampedAt } of entries(field.values[0])) {
      const time = field.times?.[key] ?? stampedAt ?? field.at;
      if (time > cleared && time > (byId.get(key)?.time ?? 0)) byId.set(key, { item, time });
    }
  }
  const limit = kind === 'history' ? 1000 : kind === 'images' ? 200 : 12;
  const rows = [...byId]
    .filter(([key, row]) => row.time > (removed[key] ?? 0))
    .sort((a, b) => b[1].time - a[1].time)
    .slice(0, limit);
  const times: Record<string, number> = {};
  for (const [key, row] of rows) {
    times[key] = row.time;
    delete removed[key];
  }
  return {
    at: Math.max(remote.at, local.at),
    times,
    removed,
    cleared,
    values: [JSON.stringify(rows.map(([, row]) => row.item))],
  };
}

// Baselines are local only. Lists already track per-item timestamps and deletions.
export type Values = Field['values'];
function same(a: Values, b: Values) {
  return a.length === b.length && a.every((v, i) => (v ?? '') === (b[i] ?? ''));
}

export function threeWay(
  local: Field,
  remote: Field | undefined,
  base: Values | undefined,
  kind: ListKind | undefined,
  mode: Mode,
  now: number,
  tabs = false,
): Field {
  if (mode !== 'merge' || kind || !remote) return reconcile(local, remote, kind, mode, now);
  if (same(local.values, remote.values) || (base && same(local.values, base))) return remote;
  if (base && same(remote.values, base)) return { ...local, at: Math.max(local.at, remote.at + 1) };
  if (tabs && local.values[0] && remote.values[0]) {
    const [first, second] = local.at > remote.at ? [local, remote] : [remote, local];
    return { at: first.at, values: mergeTabValues(first.values, second.values, base) };
  }
  return reconcile(local, remote, kind, mode, now);
}

type Tab = { key: string };
function tabMap(raw: string | null | undefined) {
  const list: Tab[] = JSON.parse(raw || '[]');
  if (!Array.isArray(list) || list.some((t) => !t || typeof t.key !== 'string'))
    throw new Error('首页标签格式无效');
  return new Map(list.map((tab) => [tab.key, tab]));
}

// A tab deleted on either side stays deleted. Merge relative order separately
// from membership and the default, so adding a tab never resets a remote reorder.
export function mergeTabValues(
  first: Values,
  second: Values,
  base?: Values,
): [string, string | null] {
  const a = tabMap(first[0]),
    b = tabMap(second[0]),
    original = tabMap(base?.[0]);
  const keys = [...new Set([...a.keys(), ...b.keys()])].filter(
    (k) => k === 'latest' || !original.has(k) || (a.has(k) && b.has(k)),
  );
  const positions = [a, b, original].map((map) => new Map([...map.keys()].map((k, i) => [k, i])));
  const edges = new Map(keys.map((k) => [k, new Set<string>()]));
  const degree = new Map(keys.map((k) => [k, 0]));
  for (const [i, x] of keys.entries()) {
    for (const y of keys.slice(i + 1)) {
      const [left, right, prior] = positions.map((pos) =>
        pos.has(x) && pos.has(y) ? pos.get(x)! < pos.get(y)! : undefined,
      );
      // If the preferred side preserved the old order, take the other side's edit.
      const before = left === prior ? (right ?? left) : (left ?? right);
      if (before === undefined) continue;
      const [from, to] = before ? [x, y] : [y, x];
      edges.get(from)!.add(to);
      degree.set(to, degree.get(to)! + 1);
    }
  }
  const order: string[] = [];
  const remaining = new Set(keys);
  while (remaining.size) {
    // Incompatible moves can form a cycle. Break ties in the preferred side's order.
    const next = remaining.has('latest')
      ? 'latest'
      : ([...remaining].find((k) => degree.get(k) === 0) ?? [...remaining][0]);
    remaining.delete(next);
    order.push(next);
    for (const child of edges.get(next)!) degree.set(child, degree.get(child)! - 1);
  }
  const tabs = order.map((k) => {
    const current = a.get(k),
      other = b.get(k);
    return other && JSON.stringify(current) === JSON.stringify(original.get(k))
      ? other
      : (current ?? other);
  });
  const defaults = [first[1], second[1]];
  if (defaults[0] === base?.[1]) defaults.reverse();
  const selected =
    defaults.find((k) => k && order.includes(k)) ??
    (order.includes('tab:all') ? 'tab:all' : (order[0] ?? null));
  return [JSON.stringify(tabs), selected];
}
