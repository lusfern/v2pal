// Run with node --test scripts/widget-sync.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

globalThis.__DEV__ = false;

const platformState = { OS: 'ios' };
const prefStore = new Map();
const moderatedSet = new Set();
const fsFiles = new Map(); // uri -> { uri }

const dailyCalls = {
  snapshots: [],
  timelines: [],
  throwOnUpdate: false,
  downloadHandler: null,
  downloadCalls: 0,
};
const hotCalls = { snapshots: [], timeline: [], v1HotCalls: 0, v1HotResolvers: [], posterCalls: [] };
const nodeCalls = { snapshots: [], pickerEnums: [] };

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(
            "export const Platform = globalThis.__WT_PLATFORM__; export const AppState = { currentState: 'active' };",
          ),
      };
    }
    if (name === 'expo-widgets') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent("export const widgetsDirectory = 'file:///widgets';"),
      };
    }
    if (name === 'expo-file-system') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export class File {
              constructor(dirOrUri, maybeName) {
                this.uri = maybeName ? dirOrUri + '/' + maybeName : dirOrUri;
              }
              get exists() {
                return globalThis.__WT_FS__.has(this.uri);
              }
              static async downloadFileAsync(url, targetFile) {
                globalThis.__WT_DAILY__.downloadCalls += 1;
                if (globalThis.__WT_DAILY__.downloadHandler) {
                  return globalThis.__WT_DAILY__.downloadHandler(url, targetFile);
                }
                globalThis.__WT_FS__.set(targetFile.uri, { uri: targetFile.uri, url });
                return targetFile;
              }
            }
          `),
      };
    }
    if (name === './DailyCheckinWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const DailyCheckinWidget = {
              updateSnapshot(props) {
                if (globalThis.__WT_DAILY__.throwOnUpdate) throw new Error('widget update failed');
                globalThis.__WT_DAILY__.snapshots.push(props);
              },
              updateTimeline(entries) {
                if (globalThis.__WT_DAILY__.throwOnUpdate) throw new Error('widget timeline failed');
                globalThis.__WT_DAILY__.timelines.push(entries);
              },
            };
          `),
      };
    }
    if (name === './HotTopicsWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const HotTopicsWidget = {
              updateSnapshot(props) { globalThis.__WT_HOT__.snapshots.push(props); },
              async getTimeline() { return globalThis.__WT_HOT__.timeline; },
            };
          `),
      };
    }
    if (name === './syncHotTopicPosterWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export async function syncHotTopicPosterWidget(topics) {
              globalThis.__WT_HOT__.posterCalls.push(topics);
            }
          `),
      };
    }
    if (name === './NodeTopicsWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const NodeTopicsWidget = {
              updateSnapshot(props) { globalThis.__WT_NODE__.snapshots.push(props); },
              setConfigurationParameterEnum(param, options) {
                globalThis.__WT_NODE__.pickerEnums.push({ param, options });
              },
            };
          `),
      };
    }
    if (name === '@/api/v1') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const v1 = {
              topics: {
                hot() {
                  globalThis.__WT_HOT__.v1HotCalls += 1;
                  return new Promise((resolve) => {
                    globalThis.__WT_HOT__.v1HotResolvers.push(resolve);
                  });
                },
              },
            };
          `),
      };
    }
    if (name === '@/store/ModerationProvider' || name === '@/store/moderationSnapshot') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function isTopicModeratedSnapshot(id) {
              return globalThis.__WT_MOD__.has(id);
            }
          `),
      };
    }
    if (name === '@/store/storage') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const STORAGE_KEYS = { NODE_TOPICS_WIDGET_CACHE: 'v2ex_node_topics_widget_cache_v1' };
            export async function getPrefItem(k) { return globalThis.__WT_PREF__.get(k) ?? null; }
            export async function setPrefItem(k, v) { globalThis.__WT_PREF__.set(k, v); }
          `),
      };
    }
    if (name === '../../modules/v2pal-widget-status') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function isWidgetStatusNativeAvailable() { return false; }
            export async function getInstalledWidgetsNative() { return null; }
          `),
      };
    }
    if (name === './installedWidgets') {
      return {
        shortCircuit: true,
        url: new URL('../src/widgets/installedWidgets.ts', import.meta.url).href,
      };
    }
    if (name === './shared') {
      return {
        shortCircuit: true,
        url: new URL('../src/widgets/shared.ts', import.meta.url).href,
      };
    }
    if (name === './types') {
      return {
        shortCircuit: true,
        url: new URL('../src/widgets/types.ts', import.meta.url).href,
      };
    }
    if (name.startsWith('@/')) {
      return {
        shortCircuit: true,
        url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
      };
    }
    return next(name, context);
  },
});

globalThis.__WT_PLATFORM__ = platformState;
globalThis.__WT_FS__ = fsFiles;
globalThis.__WT_DAILY__ = dailyCalls;
globalThis.__WT_HOT__ = hotCalls;
globalThis.__WT_NODE__ = nodeCalls;
globalThis.__WT_MOD__ = moderatedSet;
globalThis.__WT_PREF__ = prefStore;

const { syncDailyCheckinWidget, getNextUtcMidnightDate } = await import(
  '../src/widgets/syncDailyCheckinWidget.ts'
);
const {
  syncHotTopicsToWidget,
  syncLatestTopicsToWidget,
  syncHistoryTopicsToWidget,
  syncHotTopicsFromBackground,
  fetchAndSyncHotTopicsWidget,
  setHotTopicsWidgetActiveTab,
} = await import('../src/widgets/syncHotTopicsWidget.ts');

const nodeMod = await import('../src/widgets/syncNodeTopicsWidget.ts');

const { DEFAULT_WIDGET_NODE_NAME, DEFAULT_WIDGET_NODES } = await import('../src/widgets/types.ts');

function makeTopic(id, overrides = {}) {
  return {
    id,
    title: `Topic ${id} `,
    replies: id % 20,
    created: 1_700_000_000,
    member: { id: id * 10, username: `user${id}` },
    node: { name: 'programmer', title: '程序员' },
    ...overrides,
  };
}

beforeEach(() => {
  platformState.OS = 'ios';
  prefStore.clear();
  moderatedSet.clear();
  fsFiles.clear();
  dailyCalls.snapshots.length = 0;
  dailyCalls.timelines.length = 0;
  dailyCalls.throwOnUpdate = false;
  dailyCalls.downloadHandler = null;
  dailyCalls.downloadCalls = 0;
  hotCalls.snapshots.length = 0;
  hotCalls.timeline = [];
  hotCalls.v1HotCalls = 0;
  hotCalls.v1HotResolvers.length = 0;
  hotCalls.posterCalls.length = 0;
  nodeCalls.snapshots.length = 0;
  nodeCalls.pickerEnums.length = 0;
});

after(() => {
  hooks.deregister();
});

test('getNextUtcMidnightDate rolls day and month/year boundaries accurately', () => {
  const roll = getNextUtcMidnightDate(new Date('2026-12-31T18:30:00.000Z'));
  assert.equal(roll.toISOString(), '2027-01-01T00:00:05.000Z');
});

test('syncDailyCheckinWidget deduplicates signatures, formats iOS timeline vs Android snapshot, and handles logged_out/web', () => {
  platformState.OS = 'web';
  syncDailyCheckinWidget({ status: 'checked_in', streakDays: 5 });
  assert.equal(dailyCalls.timelines.length, 0);
  assert.equal(dailyCalls.snapshots.length, 0);

  platformState.OS = 'ios';
  syncDailyCheckinWidget({
    status: 'checked_in',
    streakDays: 7,
    amount: 25,
    balance: { gold: 1, silver: 2.9, bronze: -3 },
  });
  assert.equal(dailyCalls.timelines.length, 1);
  assert.equal(dailyCalls.timelines[0].length, 2);
  assert.equal(dailyCalls.timelines[0][0].props.status, 'checked_in');
  assert.deepEqual(dailyCalls.timelines[0][0].props.balance, { gold: 1, silver: 2, bronze: 0 });
  assert.equal(dailyCalls.timelines[0][1].props.status, 'not_checked_in');

  // Identical state is deduplicated
  syncDailyCheckinWidget({
    status: 'checked_in',
    streakDays: 7,
    amount: 25,
    balance: { gold: 1, silver: 2, bronze: 0 },
  });
  assert.equal(dailyCalls.timelines.length, 1);

  // Android uses updateSnapshot
  platformState.OS = 'android';
  syncDailyCheckinWidget({ status: 'not_checked_in', streakDays: 7 });
  assert.equal(dailyCalls.snapshots.length, 1);
  assert.equal(dailyCalls.snapshots[0].status, 'not_checked_in');

  // logged_out strips balance and avatar
  syncDailyCheckinWidget({
    status: 'logged_out',
    balance: { gold: 9, silver: 9, bronze: 9 },
    avatarUrl: 'https://example.com/a.png',
  });
  assert.equal(dailyCalls.snapshots.length, 2);
  assert.equal(dailyCalls.snapshots[1].balance, undefined);
  assert.equal(dailyCalls.snapshots[1].avatarUri, undefined);
});

test('syncDailyCheckinWidget handles avatar URL normalization, download dedupe, disk cache, and failure fallback', async () => {
  platformState.OS = 'android';

  // Invalid / blank URLs skip download
  syncDailyCheckinWidget({ status: 'not_checked_in', avatarUrl: '   ', username: 'u1' });
  syncDailyCheckinWidget({ status: 'not_checked_in', avatarUrl: 'ftp://bad/a.png', username: 'u1' });
  assert.equal(dailyCalls.downloadCalls, 0);

  // Protocol-relative URL downloads once even across concurrent syncs (inFlightAvatarDownload dedupe)
  let resolveDl;
  dailyCalls.downloadHandler = (_url, targetFile) =>
    new Promise((resolve) => {
      resolveDl = () => {
        fsFiles.set(targetFile.uri, { uri: targetFile.uri });
        resolve(targetFile);
      };
    });

  syncDailyCheckinWidget({
    status: 'not_checked_in',
    avatarUrl: '//cdn.example.com/avatar.jpeg?v=1',
    username: 'User Name!',
  });
  syncDailyCheckinWidget({
    status: 'checked_in',
    avatarUrl: '//cdn.example.com/avatar.jpeg?v=1',
    username: 'User Name!',
  });
  assert.equal(dailyCalls.downloadCalls, 1);
  resolveDl();
  await new Promise((r) => setTimeout(r, 10));

  const lastWithAvatar = dailyCalls.snapshots[dailyCalls.snapshots.length - 1];
  assert.equal(lastWithAvatar.avatarUri, 'file:///widgets/checkin-avatar-user_name_.jpg');

  // Subsequent sync with same cached URL reuses memory cache without re-downloading
  syncDailyCheckinWidget({
    status: 'not_checked_in',
    avatarUrl: 'https://cdn.example.com/avatar.jpeg?v=1',
    username: 'User Name!',
  });
  assert.equal(dailyCalls.downloadCalls, 1);

  // Pre-existing file on disk for another URL is picked up immediately, and download failure falls back to it
  fsFiles.set('file:///widgets/checkin-avatar-bob.webp', { uri: 'file:///widgets/checkin-avatar-bob.webp' });
  dailyCalls.downloadHandler = async () => {
    throw new Error('download failed');
  };
  syncDailyCheckinWidget({
    status: 'not_checked_in',
    avatarUrl: 'http://cdn.example.com/bob.webp',
    username: 'Bob',
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(
    dailyCalls.snapshots[dailyCalls.snapshots.length - 1].avatarUri,
    'file:///widgets/checkin-avatar-bob.webp',
  );

  // Download failure with no local file resolves undefined cleanly, and updateSnapshot throw is swallowed
  dailyCalls.throwOnUpdate = true;
  syncDailyCheckinWidget({
    status: 'not_checked_in',
    avatarUrl: 'https://cdn.example.com/missing.gif',
  });
  await new Promise((r) => setTimeout(r, 10));
});

test('syncHotTopicsWidget filters moderated items, preserves iOS timeline tab, handles background skip & fetch throttle', async () => {
  // Background sync on Android skips when latest and history are both empty; proceeds once latest exists
  platformState.OS = 'android';
  await syncHotTopicsFromBackground([makeTopic(300)]);
  assert.equal(hotCalls.snapshots.length, 0);
  syncLatestTopicsToWidget([makeTopic(301)]);
  await new Promise((r) => setTimeout(r, 10));
  const snapshotsBeforeBg = hotCalls.snapshots.length;
  assert.equal(snapshotsBeforeBg, 1);
  await syncHotTopicsFromBackground([makeTopic(302)]);
  assert.equal(hotCalls.snapshots.length > snapshotsBeforeBg, true);

  // Web early returns
  platformState.OS = 'web';
  syncHotTopicsToWidget([makeTopic(304)]);
  syncLatestTopicsToWidget([makeTopic(305)]);
  syncHistoryTopicsToWidget([makeTopic(306)]);
  await syncHotTopicsFromBackground([makeTopic(307)]);
  await fetchAndSyncHotTopicsWidget({ force: true });

  platformState.OS = 'ios';
  hotCalls.snapshots.length = 0;
  hotCalls.posterCalls.length = 0;
  moderatedSet.add(2);
  hotCalls.timeline = [
    {
      props: {
        activeTab: 'history',
        historyTopics: [{ id: 99, title: 'Hist', nodeTitle: '节点', replies: 1, username: 'h' }],
      },
    },
  ];
  setHotTopicsWidgetActiveTab('hot');

  const hotList = Array.from({ length: 12 }, (_, idx) => makeTopic(idx + 1));
  syncHotTopicsToWidget(hotList);
  assert.equal(hotCalls.posterCalls.length, 1);

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(hotCalls.snapshots.length, 1);
  const snap = hotCalls.snapshots[0];
  assert.equal(snap.activeTab, 'history');
  assert.equal(snap.topics.length, 10);
  assert.equal(
    snap.topics.some((t) => t.id === 2),
    false,
  );
  assert.equal(snap.historyTopics[0].id, 99);

  // syncHistoryTopicsToWidget updates historyTopics
  syncHistoryTopicsToWidget([makeTopic(88)]);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(hotCalls.snapshots[hotCalls.snapshots.length - 1].historyTopics[0].id, 88);

  // In-flight dedupe (with force to bypass cooldown from syncHotTopicsToWidget) + 5m throttle
  const p1 = fetchAndSyncHotTopicsWidget({ force: true });
  const p2 = fetchAndSyncHotTopicsWidget({ force: true });
  assert.strictEqual(p1, p2);
  assert.equal(hotCalls.v1HotCalls, 1);
  hotCalls.v1HotResolvers.shift()([makeTopic(50)]);
  await Promise.all([p1, p2]);
  await new Promise((r) => setTimeout(r, 10));

  // Throttled immediately after
  await fetchAndSyncHotTopicsWidget();
  assert.equal(hotCalls.v1HotCalls, 1);

  // Force bypasses throttle
  const pForce = fetchAndSyncHotTopicsWidget({ force: true });
  assert.equal(hotCalls.v1HotCalls, 2);
  hotCalls.v1HotResolvers.shift()([]);
  await pForce;

  // Non-empty moderation drop / empty background array skip
  moderatedSet.add(400);
  await syncHotTopicsFromBackground([makeTopic(400)]);
});

test('syncNodeTopicsWidget hydrates safely, prunes non-protected nodes, prioritizes, syncs picker & moderates', async () => {
  // Invalid JSON in storage should not throw and leaves clean defaults
  prefStore.set('v2ex_node_topics_widget_cache_v1', '{bad-json');
  assert.deepEqual(await nodeMod.getNodeTopicsWidgetDefaultNode(), {
    nodeName: DEFAULT_WIDGET_NODE_NAME,
    nodeTitle: '程序员',
  });

  prefStore.clear();

  // Web early returns
  platformState.OS = 'web';
  await nodeMod.syncNodeTopicsToWidget('apple', [makeTopic(1)], 'Apple');
  await nodeMod.markWidgetPriorityNode('apple', 'Apple');
  await nodeMod.updateWidgetNodeTitle('apple', 'Apple');
  await nodeMod.syncNodeWidgetPickerOptions({});
  assert.deepEqual(await nodeMod.getStaleWidgetNodesToRefresh({}), []);
  await nodeMod.resyncNodeTopicsWidgetForModeration();

  platformState.OS = 'ios';
  await nodeMod.markWidgetPriorityNode('apple', 'Apple');
  // Seed protected nodes ('apple', 'programmer') + 20 extra nodes -> total 22 (> MAX_CACHED_NODES 20)
  await nodeMod.syncNodeTopicsToWidget('apple', [makeTopic(1)], 'Apple');
  await nodeMod.syncNodeTopicsToWidget('programmer', [makeTopic(2)], '程序员');
  for (let i = 1; i <= 20; i += 1) {
    // 8 topics -> capped to 7
    const topics = Array.from({ length: 8 }, (_, j) => makeTopic(i * 100 + j));
    await nodeMod.syncNodeTopicsToWidget(`node${i}`, topics, `Node ${i}`);
  }

  const lastSnap = nodeCalls.snapshots[nodeCalls.snapshots.length - 1];
  assert.equal(Object.keys(lastSnap.nodesByName).length, 20);
  // Protected nodes survive pruning and keep at most 7 topics per bucket
  assert.ok(lastSnap.nodesByName.apple);
  assert.ok(lastSnap.nodesByName.programmer);
  assert.equal(lastSnap.nodesByName.node3.topics.length, 7);

  // Picker options deduplicate in priority order & deduplicate identical iOS pushes
  await nodeMod.syncNodeWidgetPickerOptions({
    favoriteNodes: [{ name: 'rust', title: 'Rust', topics: 10 }],
    homeTabNodes: [
      { name: 'rust', title: 'Rust Dup' },
      { name: 'go', title: 'Go' },
    ],
    allNodes: Array.from({ length: 220 }, (_, i) => ({
      name: `extra${i}`,
      title: `Extra ${i}`,
      topics: 1,
    })),
  });
  const enumCallCountAfterFirst = nodeCalls.pickerEnums.length;
  assert.equal(enumCallCountAfterFirst, 1);
  assert.equal(nodeCalls.pickerEnums[0].options.length, 200);
  assert.equal(nodeCalls.pickerEnums[0].options[0].value, 'rust');
  assert.equal(nodeCalls.pickerEnums[0].options[1].value, 'go');

  // Repeating identical options pushes nothing
  await nodeMod.syncNodeWidgetPickerOptions({
    favoriteNodes: [{ name: 'rust', title: 'Rust', topics: 10 }],
    homeTabNodes: [{ name: 'go', title: 'Go' }],
    allNodes: Array.from({ length: 220 }, (_, i) => ({
      name: `extra${i}`,
      title: `Extra ${i}`,
      topics: 1,
    })),
  });
  assert.equal(nodeCalls.pickerEnums.length, 1);

  // Stale refresh skips freshly synced priority/default nodes and never sweeps DEFAULT_WIDGET_NODES
  assert.deepEqual(await nodeMod.getStaleWidgetNodesToRefresh(), []);

  // Adding uncached priority nodes: iOS caps at default 2 while Android only refreshes defaultNodeName
  await nodeMod.markWidgetPriorityNode('rust', 'Rust');
  assert.deepEqual(await nodeMod.getStaleWidgetNodesToRefresh(), ['rust']);

  await nodeMod.markWidgetPriorityNode('go', 'Go');
  await nodeMod.markWidgetPriorityNode('swift', 'Swift');
  assert.deepEqual(await nodeMod.getStaleWidgetNodesToRefresh(), ['swift', 'go']);

  platformState.OS = 'android';
  assert.deepEqual(await nodeMod.getStaleWidgetNodesToRefresh(), ['swift']);
  platformState.OS = 'ios';

  // Moderation resync drops blocked topic IDs from already cached buckets
  moderatedSet.add(1);
  await nodeMod.resyncNodeTopicsWidgetForModeration();
  const snapAfterMod = nodeCalls.snapshots[nodeCalls.snapshots.length - 1];
  assert.equal(snapAfterMod.nodesByName.apple.topics.length, 0);
  assert.ok(DEFAULT_WIDGET_NODES.length > 0);
  assert.equal(
    DEFAULT_WIDGET_NODES.some((item) => item.value === 'ai'),
    false,
  );
});
