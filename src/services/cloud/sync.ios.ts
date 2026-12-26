import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { useSyncExternalStore } from 'react';
import { Alert, AppState } from 'react-native';

import { getDefaultHomeTabs, DEFAULT_HOME_TAB_KEY } from '@/api/config';
import type { SavedTokenAccount } from '@/store/AuthProvider';
import { cloudEvents, refreshGroups, type Group } from '@/store/cloudEvents';
import { scopedPrefKey, STORAGE_KEYS as K } from '@/store/storage';

import {
  threeWay,
  stampList,
  nextTime,
  type Values,
  type Mode,
  type Snapshot,
  type Stamp,
  type ListKind,
  type RemovedListKeys,
} from './merge';
import {
  applyImgur,
  prepareCredentials,
  replaceAccountToken,
  savedTokenDiffers,
  tokenFor,
} from './secure.ios';

interface Bridge {
  subscribeChanges(owner: string): Promise<boolean>;
  pendingChange(): Promise<number>;
  finishChange(id: number, changed: boolean): Promise<void>;
  addListener(
    event: 'onCloudChange',
    listener: (event: { id: number }) => void,
  ): { remove(): void };
  exchangeV2(
    owner: string,
    tag: string,
    payload: string | null,
    secrets: Record<string, string>,
  ): Promise<Record<string, string>>;
}
const native = requireOptionalNativeModule<Bridge>('V2PalCloud');
const configKey = 'v2pal_icloud_v1';
const defaults = {
  appearance: true,
  tabs: true,
  uploadedImages: true,
  draft: true,
  history: false,
  nodes: false,
  imgur: false,
  token: false,
  search: false,
  font: false,
};
interface Config {
  enabled: boolean;
  groups: Record<Group, boolean>;
  owner: string;
  generation: number;
  stamps: Record<string, Stamp>;
  // Coalesced outbox: local preferences and Keychain hold the current values.
  pending: string[];
  base: Record<string, Values>;
  last: number;
  bytes: number;
  imgurAt: number;
}
const initial: Config = {
  enabled: false,
  groups: defaults,
  owner: '',
  generation: 0,
  stamps: {},
  pending: [],
  base: {},
  last: 0,
  bytes: 0,
  imgurAt: 0,
};
let config = initial;
let status = {
  config,
  accounts: [] as string[],
  conflictTag: '',
  pendingCount: 0,
  pushWarning: false,
  busy: false,
  error: '',
  ready: false,
};
// A reset/session change invalidates a task. Ordinary edits invalidate only their field.
let sessionID = 0;
let resetID = 0;
let revision = 0;
const edits = new Map<string, number>();
let conflictValue: string | undefined;
let conflictSequence = 0;
let writes = Promise.resolve();
type Pair = [string, string];
const unsaved = new Map<string, Pair[]>();
const refreshAfterSave = new Set<Group>();

// Never hold this queue across a CloudKit call or user interaction.
function localWrite(task: () => Promise<void>) {
  const result = writes.then(task);
  writes = result.catch(() => {});
  return result;
}
function markEdit(id: string) {
  edits.set(id, ++revision);
}

let subscribedOwner = '';
let subscribing = false;
let pushID = 0;
function subscribeChanges() {
  if (
    !config.enabled ||
    subscribedOwner === config.owner ||
    subscribing ||
    !native?.subscribeChanges
  )
    return;
  const owner = config.owner;
  subscribing = true;
  void native
    .subscribeChanges(owner)
    .then((ok) => {
      if (ok) subscribedOwner = owner;
      publish({ pushWarning: !ok });
    })
    .catch(() => publish({ pushWarning: true }))
    .finally(() => {
      subscribing = false;
    });
}
function finishPush(id: number, changed: boolean) {
  if (!id) return;
  if (pushID <= id) pushID = 0;
  void native?.finishChange(id, changed).catch(() => {});
}
function onPush({ id }: { id: number }) {
  if (!id) return;
  if (!config.enabled) {
    finishPush(id, false);
    return;
  }
  pushID = Math.max(pushID, id);
  schedule(100);
}

let account = 'guest';
let activeToken: SavedTokenAccount | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
function publish(change: Partial<typeof status> = {}) {
  status = { ...status, ...change, config, pendingCount: pendingKeys().length };
  if (!config.enabled || !config.groups.token) {
    status.accounts = [];
    status.conflictTag = '';
  }
  if (!status.conflictTag) conflictValue = undefined;
  listeners.forEach((fn) => fn());
}
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export function useCloudStatus() {
  return useSyncExternalStore(subscribe, () => status);
}

interface Spec {
  group: Group;
  keys: string[];
  kind?: ListKind;
}
function fields(scope: string): Spec[] {
  const scoped = (key: string) => scopedPrefKey(key, scope);
  return [
    ...[
      K.THEME_MODE,
      K.ACCENT_COLOR,
      K.VIEW_MODE,
      K.SHOW_TOPIC_PREVIEW,
      K.SHOW_HOT_TOPICS,
      K.HOME_FEED_UPDATE_PROMPT,
      K.HOME_HEADER_ACTIONS,
      K.TAB_BAR_ITEMS,
      K.WEEKLY_HOT_LAYOUT_MODE,
      K.FULL_WIDTH_IMAGES,
      K.LINK_PREVIEW_MODE,
      K.REPLY_QUOTE_MODE,
      K.REPLY_QUICK_SCRUBBER,
      K.REPLY_DEFAULT_SORT,
      K.REPLY_SORT_SCOPE,
      K.EXTERNAL_LINK_MODE,
      K.HAPTICS_ENABLED,
    ].map((key) => ({ group: 'appearance' as const, keys: [key] })),
    { group: 'font', keys: [K.FONT_SIZE] },
    { group: 'history', keys: [K.BROWSING_HISTORY], kind: 'history' },
    { group: 'history', keys: [K.RECENT_VISITED_NODES], kind: 'history' },
    { group: 'uploadedImages', keys: [K.UPLOADED_IMAGES], kind: 'images' },
    { group: 'tabs', keys: [scoped(K.HOME_TABS), scoped(K.HOME_DEFAULT_TAB)] },
    { group: 'nodes', keys: [scoped(K.RECENT_PUBLISH_NODES)], kind: 'nodes' },
    { group: 'draft', keys: [scoped(K.CREATE_TOPIC_DRAFT)] },
    { group: 'search', keys: [scoped(K.SEARCH_HISTORY)], kind: 'search' },
  ];
}
function schedule(delay = 2500) {
  clearTimeout(timer);
  if (config.enabled) timer = setTimeout(() => void synchronize(), delay);
}
function saveConfig() {
  return AsyncStorage.setItem(configKey, JSON.stringify(config));
}
function enqueue(id: string) {
  if (!config.pending.includes(id)) config = { ...config, pending: [...config.pending, id] };
  // Some callers persist inside React state updaters. Notify after the current render.
  queueMicrotask(() => publish());
}

function pendingKeys() {
  if (!config.enabled) return [];
  return config.pending.filter((key) => {
    if (key === 'imgur') return config.groups.imgur;
    if (key.startsWith('token::'))
      return config.groups.token && key === 'token::' + account && !!activeToken;
    const spec = fields(key.split('::')[1] ?? account).find((f) => f.keys[0] === key);
    return spec && config.groups[spec.group];
  });
}
async function flushUnsaved() {
  if (!unsaved.size) return;
  const reset = resetID;
  const pairs = [...unsaved.values()].flat();
  try {
    await AsyncStorage.multiSet([...pairs, [configKey, JSON.stringify(config)]]);
    if (reset !== resetID) return;
    unsaved.clear();
    if (refreshAfterSave.size) {
      refreshGroups(new Set(refreshAfterSave));
      refreshAfterSave.clear();
    }
  } catch {
    throw new Error('本机数据未保存，将在下次同步时重试。');
  }
}
function writePreferences(pairs: Pair[], removedKeys?: RemovedListKeys) {
  const [key, value] = pairs[0];
  const spec = fields(key.split('::')[1] ?? account).find((f) => f.keys[0] === key);
  if (!spec) return;
  const id = spec.keys[0];
  const reset = resetID;
  markEdit(id);
  return localWrite(async () => {
    if (reset !== resetID) return;
    const prior = config.stamps[id];
    const selected = config.enabled && config.groups[spec.group];
    const hasItemTimestamps = spec.kind === 'history' || spec.kind === 'images';
    // Clearing a never-synced local draft must not become an instruction to erase
    // a remote draft when draft sync is later enabled.
    if (spec.group === 'draft' && value === '' && !selected && !prior?.synced && !config.base[id]) {
      if (prior) {
        const stamps = { ...config.stamps };
        delete stamps[id];
        config = { ...config, stamps };
        unsaved.set(id, pairs);
        try {
          await flushUnsaved();
        } catch (error) {
          if (reset === resetID) publish({ error: '本机数据未保存，将在下次同步时重试。' });
          throw error;
        }
      } else {
        await AsyncStorage.multiSet(pairs);
      }
      return;
    }
    // Track ordering even before a list is first selected. Clearing a never-synced
    // local list must not become an instruction to delete a remote list.
    const known = !!prior || !!config.base[id];
    const needsDates =
      (spec.kind && !hasItemTimestamps && value !== '[]') ||
      (spec.group === 'draft' && value !== '');
    if (!selected && !known && !status.busy && !needsDates) {
      await AsyncStorage.multiSet(pairs);
      return;
    }
    const stamp = spec.kind
      ? stampList(value, prior, Date.now(), removedKeys)
      : { at: nextTime(prior, Date.now()) };
    if (spec.kind && !selected && !prior?.synced) {
      delete stamp.cleared;
      delete stamp.removed;
    }
    if (prior?.synced) stamp.synced = true;
    config = { ...config, stamps: { ...config.stamps, [id]: stamp } };
    if (selected || prior?.synced || config.base[id] || status.busy) enqueue(id);
    unsaved.set(id, pairs);
    try {
      await flushUnsaved();
    } catch (error) {
      if (reset === resetID) publish({ error: '本机数据未保存，将在下次同步时重试。' });
      throw error;
    } finally {
      if (selected && reset === resetID) schedule();
    }
  });
}
function writeImgur(value: string) {
  const reset = resetID;
  markEdit('imgur');
  return localWrite(async () => {
    if (reset !== resetID) return;
    await applyImgur(value);
    if (reset !== resetID) return;
    config = { ...config, imgurAt: Math.max(config.imgurAt + 1, Date.now()) };
    if (config.groups.imgur && config.enabled) {
      enqueue('imgur');
      schedule();
    }
    try {
      await saveConfig();
    } catch {
      if (reset !== resetID) return;
      unsaved.set(configKey, []);
      publish({ error: '图床 ID 已保存在本机，同步状态保存失败。' });
    }
  });
}

export function startCloud(scope: string, saved?: SavedTokenAccount) {
  account = scope;
  activeToken = saved;
  publish({ accounts: [], conflictTag: '' });
  const session = ++sessionID;
  let active = true;
  cloudEvents.reset = () => {
    resetID++;
    sessionID++;
    edits.clear();
    unsaved.clear();
    refreshAfterSave.clear();
    clearTimeout(timer);
    config = initial;
    publish({ error: '', ready: true });
    return writes;
  };
  void (async () => {
    if (!status.ready) {
      const raw = await AsyncStorage.getItem(configKey);
      if (!active || session !== sessionID) return;
      let saved: Partial<Config> | null = null;
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            saved = parsed as Partial<Config>;
          }
        } catch {
          saved = null;
        }
      }
      config = saved
        ? {
            ...initial,
            ...saved,
            groups: saved.enabled ? { ...defaults, ...saved.groups } : defaults,
          }
        : initial;
      publish({ ready: true });
    }
    cloudEvents.write = writePreferences;
    cloudEvents.writeImgur = writeImgur;
    if (config.enabled) {
      // Conflict decisions are separate from the outbox. A sign-in is always
      // checked at startup, even after an offline restart.
      const pending = config.pending.filter((key) => !key.startsWith('token::'));
      if (config.groups.token && activeToken) pending.push('token::' + account);
      config = { ...config, pending };
      publish();
      void localWrite(saveConfig).catch(() => publish({ error: '无法保存本机同步状态' }));
      subscribeChanges();
      schedule(pendingKeys().length ? 50 : 500);
    }
    if (native?.pendingChange)
      void native
        .pendingChange()
        .then((id) => {
          if (active) onPush({ id });
        })
        .catch(() => {});
  })().catch(() => publish({ ready: true, error: '无法读取本机同步设置' }));
  const push = native?.subscribeChanges ? native.addListener('onCloudChange', onPush) : undefined;
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      subscribeChanges();
      schedule(500);
    } else if (
      state === 'background' &&
      pendingKeys().some((key) => !key.includes('::') || key.endsWith('::' + account))
    )
      void synchronize();
  });
  return () => {
    active = false;
    activeToken = undefined;
    conflictValue = undefined;
    sessionID++;
    clearTimeout(timer);
    sub.remove();
    push?.remove();
    cloudEvents.writeImgur = undefined;
    cloudEvents.write = undefined;
    cloudEvents.reset = undefined;
  };
}

export async function configure(group: Group | 'enabled', next: boolean) {
  if (status.busy || !status.ready) return;
  if (group === 'enabled' && next) return synchronize('enable');
  const reset = resetID;
  return localWrite(async () => {
    if (reset !== resetID) return;
    const previous = config;
    // Pausing never discards the baseline or tombstones. Only active groups
    // participate in uploads, background flushes and the visible pending count.
    if (group === 'enabled') {
      clearTimeout(timer);
      config = { ...config, enabled: false, groups: defaults };
    } else {
      config = { ...config, groups: { ...config.groups, [group]: next } };
    }
    if (next && group === 'token' && activeToken) enqueue('token::' + account);
    if (next && group === 'imgur') enqueue('imgur');
    publish({ error: '' });
    try {
      await saveConfig();
      if (config.enabled && reset === resetID) schedule(500);
    } catch {
      if (reset !== resetID) return;
      config = previous;
      publish({ error: '无法保存本机同步设置' });
    }
  });
}

function chooseMode() {
  return new Promise<Mode | null>((resolve) =>
    Alert.alert(
      '发现 iCloud 数据',
      '仅处理已勾选的项目和当前 V2EX 账号。合并时保留云端已有的偏好，并合并两端的首页标签和历史记录。',
      [
        { text: '合并数据', onPress: () => resolve('merge') },
        { text: '用 iCloud 恢复本机', onPress: () => resolve('restore') },
        { text: '用本机覆盖云端', style: 'destructive', onPress: () => resolve('replace') },
        { text: '取消', style: 'cancel', onPress: () => resolve(null) },
      ],
    ),
  );
}

const errors: Record<string, string> = {
  account: 'iCloud 不可用，请在系统设置中检查 Apple 账户。',
  changed: 'Apple 账户已切换，请重新开启同步。',
  size: '同步数据过大，请减少同步项目。',
  quota: 'iCloud 空间不足。',
  network: '暂时无法连接 iCloud，请检查网络。',
  conflict: '其他设备刚更新了数据，请重试。',
};
class SyncFailure extends Error {
  constructor(
    readonly reason: string,
    readonly retry = 30,
    code = '',
  ) {
    super(errors[reason] ?? 'iCloud 同步失败，请检查 iCloud 配置。' + code);
  }
}
async function exchange(
  owner: string,
  tag = '',
  payload: string | null = null,
  secrets: Record<string, string> = {},
) {
  if (!native?.exchangeV2) throw new Error('当前安装包未包含 iCloud 模块，请安装新版客户端。');
  const result = await native.exchangeV2(owner, tag, payload, secrets);
  if (result.error) throw new SyncFailure(result.error, Number(result.retry) || 30, result.code);
  return result;
}

type Login = (value: string, username: string, isCurrent: () => boolean) => Promise<unknown>;
export async function restoreToken(scope: string, login: Login) {
  if (!config.enabled || !config.groups.token || !status.accounts.includes(scope) || status.busy)
    return false;
  const session = sessionID;
  publish({ busy: true, error: '' });
  try {
    const cloud = await exchange(config.owner, '', null, { apiTokens: '' });
    const value = tokenFor(cloud.apiTokens, scope);
    if (
      !value ||
      session !== sessionID ||
      JSON.parse(cloud.payload).generation !== config.generation
    )
      return false;
    if (await savedTokenDiffers(scope, value)) {
      if (session !== sessionID) return false;
      const replace = await new Promise<boolean>((resolve) =>
        Alert.alert(
          '本机已保存其他 Token',
          '@' + scope.slice(5) + ' 的本机 Token 和 iCloud 中的不同。登录后将替换本机保存的 Token。',
          [
            { text: '保留本机', style: 'cancel', onPress: () => resolve(false) },
            { text: '替换并登录', style: 'destructive', onPress: () => resolve(true) },
          ],
        ),
      );
      if (!replace) return null;
      const latest = await exchange(config.owner, '', null, { apiTokens: '' });
      if (
        tokenFor(latest.apiTokens, scope) !== value ||
        JSON.parse(latest.payload).generation !== config.generation
      )
        return false;
    }
    if (session !== sessionID) return false;
    await login(value, scope.slice(5), () => session === sessionID);
    return true;
  } catch {
    return false;
  } finally {
    publish({ busy: false });
    schedule(500);
  }
}

// The prompt refers to a specific pair of credentials, not the whole record.
// The cloud value stays in memory and is never included in React state or storage.
function conflictID(value: string | undefined) {
  if (!value) return '';
  if (value !== conflictValue) {
    conflictValue = value;
    conflictSequence++;
  }
  return String(conflictSequence);
}

export async function resolveTokenConflict(tag: string, choice: 'local' | 'cloud', login: Login) {
  const stale = '账号或 Token 已更新，请在 iCloud 同步设置中重新确认。';
  if (!tag || tag !== status.conflictTag || !activeToken || !config.enabled || !config.groups.token)
    return stale;
  if (status.busy) return '正在同步，请稍后在 iCloud 同步设置中重试。';
  const session = sessionID;
  const scope = account;
  const local = activeToken;
  publish({ busy: true, error: '' });
  try {
    const cloud = await exchange(config.owner, '', null, { apiTokens: '' });
    if (session !== sessionID) return stale;
    const value = tokenFor(cloud.apiTokens, scope);
    if (
      !value ||
      value !== conflictValue ||
      !cloud.payload ||
      JSON.parse(cloud.payload).generation !== config.generation
    ) {
      publish({ conflictTag: '', error: stale });
      return stale;
    }
    if (choice === 'local') {
      await exchange(cloud.owner, cloud.tag, cloud.payload, {
        apiTokens: replaceAccountToken(cloud.apiTokens, scope, local),
      });
    } else {
      await login(value, scope.slice(5), () => session === sessionID);
    }
    if (session === sessionID) publish({ conflictTag: '' });
    return '';
  } catch {
    const message = 'Token 处理失败，请检查网络、Token 有效期和本机安全存储后重试。';
    if (session === sessionID) publish({ error: message });
    return message;
  } finally {
    publish({ busy: false });
    schedule(500);
  }
}

async function confirmLegacyMerge(kind: ListKind) {
  if (AppState.currentState !== 'active') throw new Error('需要在前台确认历史记录合并。');
  return new Promise<boolean>((resolve) =>
    Alert.alert(
      kind === 'search' ? '合并搜索历史？' : '合并最近发帖节点？',
      'iCloud 中有清空记录，本机旧数据没有时间信息。合并会重新上传这些记录，两端最多保留 12 条。',
      [
        { text: '合并本机记录', onPress: () => resolve(true) },
        { text: '仅使用云端记录', style: 'destructive', onPress: () => resolve(false) },
      ],
    ),
  );
}
type Action = 'sync' | 'enable' | 'delete';
export async function synchronize(action: Action = 'sync') {
  if (!status.ready || (action === 'sync' && !config.enabled)) return;
  if (status.busy) {
    if (action === 'sync') schedule(500);
    return;
  }
  const notification = pushID;
  let changed = false;
  clearTimeout(timer);
  publish({ busy: true, error: '' });
  const session = sessionID;
  const scope = account;
  const reset = resetID;
  let mode: Mode | null = action === 'enable' ? null : 'merge';
  try {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await localWrite(flushUnsaved);
        if (session !== sessionID || (action === 'sync' && !config.enabled)) return;
        const requested: Record<string, string> = {};
        if (action !== 'delete') {
          if (config.groups.imgur) requested.imgurID = '';
          if (config.groups.token) requested.apiTokens = '';
        }
        const cloud = await exchange(action === 'enable' ? '' : config.owner, '', null, requested);
        if (session !== sessionID) return;
        if (action === 'sync' && !cloud.tag && config.last) {
          config = initial;
          await saveConfig();
          publish({ error: '未找到原有的云端数据，已停止同步。' });
          return;
        }
        const doc: Snapshot = cloud.payload
          ? JSON.parse(cloud.payload)
          : { version: 1, generation: 0, fields: {} };
        if (doc.version !== 1 || !doc.fields) throw new Error('请更新 V2Pal 后再同步。');
        if (action === 'delete') {
          const empty: Snapshot = { version: 1, generation: Date.now(), fields: {} };
          await exchange(cloud.owner, cloud.tag, JSON.stringify(empty), {
            apiTokens: '',
            imgurID: '',
          });
          if (reset === resetID) {
            config = initial;
            await saveConfig();
            publish({ error: '已删除云端数据，本机数据已保留。' });
          }
          return;
        }
        if (action === 'sync' && doc.generation !== config.generation) {
          config = initial;
          await saveConfig();
          publish({ error: '云端数据已重置，已停止同步。' });
          return;
        }

        // Never reuse a paused baseline for another iCloud owner or after deletion.
        const fresh =
          action === 'enable' &&
          config.owner &&
          (cloud.owner !== config.owner || doc.generation !== config.generation);
        const start = revision;
        await localWrite(flushUnsaved);
        if (session !== sessionID) return;
        const selected = fields(scope).filter((f) => config.groups[f.group]);
        const keys = selected.flatMap((f) => f.keys);
        const legacy =
          account === 'guest'
            ? keys.filter((k) => k.endsWith('::guest')).map((k) => k.split('::')[0])
            : [];
        const stored = new Map(
          keys.length ? await AsyncStorage.multiGet([...keys, ...legacy]) : [],
        );
        const read = (key: string) =>
          stored.get(key) ?? (account === 'guest' ? stored.get(key.split('::')[0]) : null) ?? null;
        if (session !== sessionID) return;
        if (!mode) {
          const both =
            (selected.some((f) => doc.fields[f.keys[0]]) && keys.some((k) => read(k) !== null)) ||
            Boolean(cloud.imgurID || (cloud.apiTokens && activeToken));
          mode = both ? await chooseMode() : 'merge';
          if (!mode) return;
        }
        if (session !== sessionID) return;
        if (start !== revision) break;
        const changes = new Map<string, Pair[]>();
        const stamps: Config['stamps'] = fresh ? {} : { ...config.stamps };
        const base: Config['base'] = fresh ? {} : { ...config.base };
        const original = new Map<string, Values>();
        const now = Date.now();
        for (const { keys: fieldKeys, group, kind } of selected) {
          const id = fieldKeys[0];
          const values = fieldKeys.map(read);
          const remote = doc.fields[id];
          original.set(id, values);
          if (group === 'tabs' && !values[0] && !remote) {
            base[id] = [JSON.stringify(getDefaultHomeTabs(scope)), DEFAULT_HOME_TAB_KEY];
          }
          if (!remote && values.every((v) => v === null) && mode !== 'replace') continue;
          let stamp = stamps[id];
          let fieldMode: Mode = mode;
          if (!stamp && kind && values[0] && values[0] !== '[]') {
            const hasItemTimestamps = kind === 'history' || kind === 'images';
            // Old clients had no per-item dates for searches or recent nodes.
            // Unknown dates must not silently undo a clear or discard an entire list.
            if (!hasItemTimestamps && remote?.cleared && mode === 'merge') {
              if (!(await confirmLegacyMerge(kind))) fieldMode = 'restore';
              if (session !== sessionID) return;
            }
            stamp = stampList(
              values[0],
              undefined,
              hasItemTimestamps ? now : nextTime(remote, now) + 12,
            );
          } else if (
            !stamp &&
            !base[id] &&
            group === 'draft' &&
            values[0] &&
            remote &&
            !remote.values[0] &&
            mode === 'merge'
          ) {
            // A pre-existing local draft with no timestamp must not be wiped by an empty cloud draft.
            stamp = { at: nextTime(remote, now) };
          }
          const { synced: _localOnly, ...metadata } = stamp ?? { at: 1 };
          // Missing stored tabs mean the built-in list, not deletion of every tab.
          const localValues = group === 'tabs' && !values[0] && base[id] ? base[id] : values;
          const merged = threeWay(
            { ...metadata, values: localValues },
            remote,
            base[id],
            kind,
            fieldMode,
            now,
            group === 'tabs',
          );
          if (!kind) base[id] = merged.values;
          if (merged.values.length !== fieldKeys.length) throw new Error('云端数据格式不兼容');
          const { values: next, ...meta } = merged;
          stamps[id] = { ...meta, synced: true };
          const updates: Pair[] = [];
          if (mode !== 'restore' || remote) doc.fields[id] = merged;
          fieldKeys.forEach((key, i) => {
            if ((next[i] ?? (kind ? '[]' : '')) !== (values[i] ?? (kind ? '[]' : ''))) {
              // Empty strings override legacy guest defaults without deleting unrelated keys.
              updates.push([key, next[i] ?? (kind ? '[]' : '')]);
              changes.set(id, updates);
            }
          });
        }
        if (session !== sessionID) return;
        const secure = await prepareCredentials(
          cloud,
          account,
          activeToken,
          fresh ? 0 : config.imgurAt,
          mode,
        );
        if (session !== sessionID) return;
        if (start !== revision) break;
        const payload = JSON.stringify(doc);
        const uploading =
          (payload !== cloud.payload || Object.keys(secure.changes).length > 0) &&
          mode !== 'restore';
        if (uploading) await exchange(cloud.owner, cloud.tag, payload, secure.changes);
        // A successful save is a commit. Preserve any edits made during the
        // network round trip and acknowledge only the snapshot that was sent.
        await localWrite(async () => {
          if (reset !== resetID || (!uploading && session !== sessionID)) return;
          const groups = new Set<Group>();
          const updates: Pair[] = [];
          const pending = new Set(fresh ? [] : config.pending);
          const dirty = (id: string) => (edits.get(id) ?? 0) > start;
          for (const {
            keys: [id],
            group,
            kind,
          } of selected) {
            if (dirty(id)) {
              pending.add(id);
              if (config.stamps[id]) stamps[id] = config.stamps[id];
              if (!kind) {
                // Rebase a later edit on what this device actually saw, so a
                // concurrent addition from another device is still merged.
                if (uploading) base[id] = original.get(id)!;
                else if (config.base[id]) base[id] = config.base[id];
                else delete base[id];
              }
              continue;
            }
            pending.delete(id);
            const pairs = changes.get(id);
            if (pairs) {
              updates.push(...pairs);
              groups.add(group);
            }
          }
          for (const [id, stamp] of Object.entries(config.stamps)) {
            if (dirty(id)) stamps[id] = stamp;
          }
          const imgurAt = dirty('imgur') ? config.imgurAt : secure.imgurAt;
          if (config.groups.imgur && !dirty('imgur')) {
            if (secure.imgurUpdate !== undefined) {
              await applyImgur(secure.imgurUpdate);
              if (reset !== resetID) return;
              groups.add('imgur');
            }
            pending.delete('imgur');
          }
          if (session === sessionID) pending.delete('token::' + scope);
          const synced: Config = {
            ...config,
            enabled: true,
            owner: cloud.owner,
            generation: doc.generation,
            stamps,
            base,
            pending: [...pending],
            last: Date.now(),
            imgurAt,
            bytes: new TextEncoder().encode(
              payload +
                (secure.changes.imgurID ?? cloud.imgurID ?? '') +
                (secure.changes.apiTokens ?? cloud.apiTokens ?? ''),
            ).length,
          };
          changed = groups.size > 0 || secure.conflict || secure.accounts.length > 0;
          updates.push([configKey, JSON.stringify(synced)]);
          try {
            await AsyncStorage.multiSet(updates);
          } catch {
            if (reset !== resetID) return;
            // Retry the exact local commit before any subsequent merge.
            if (changes.size) {
              for (const [id, pairs] of changes) if (!dirty(id)) unsaved.set(id, pairs);
            }
            for (const group of groups) if (group !== 'imgur') refreshAfterSave.add(group);
            unsaved.set(configKey, []);
            config = synced;
            if (groups.has('imgur')) refreshGroups(new Set(['imgur']));
            schedule(30000);
            throw new Error('本机同步结果保存失败，将自动重试。');
          }
          if (reset !== resetID) return;
          // Account-specific keys are scoped to the original account. Never
          // present an earlier account's credentials to a newer session.
          if (session !== sessionID) {
            synced.pending = [
              ...new Set([
                ...synced.pending.filter((key) => !key.startsWith('token::')),
                ...config.pending.filter((key) => key.startsWith('token::')),
              ]),
            ];
            config = synced;
            publish();
            schedule(100);
          } else {
            config = synced;
            const conflictTag = conflictID(
              secure.conflict ? tokenFor(cloud.apiTokens, scope) : undefined,
            );
            publish({ accounts: secure.accounts, conflictTag });
          }
          subscribeChanges();
          refreshGroups(groups);
          if (start !== revision) schedule();
        });
        return;
      } catch (error) {
        if (
          error instanceof SyncFailure &&
          error.reason === 'conflict' &&
          attempt < 2 &&
          action === 'sync' &&
          mode === 'merge'
        )
          continue;
        throw error;
      }
    }
    if (action === 'enable') publish({ error: '本机数据已变化，请重新开启同步。' });
    schedule();
  } catch (error) {
    if (session !== sessionID) return;
    if (error instanceof SyncFailure) {
      if (error.reason === 'changed') {
        config = initial;
        await saveConfig().catch(() => {});
      }
      if (action === 'sync' && ['network', 'conflict'].includes(error.reason))
        schedule(error.retry * 1000);
    }
    publish({ error: error instanceof Error ? error.message : '同步失败，请稍后重试。' });
  } finally {
    finishPush(notification, changed);
    publish({ busy: false });
  }
}
