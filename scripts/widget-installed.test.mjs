// Run with node --test scripts/widget-installed.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

globalThis.__DEV__ = false;

const platformState = { OS: 'ios' };
const nativeState = {
  available: true,
  installedResult: [],
  throwOnQuery: false,
  queryCalls: 0,
};
const dailyCalls = {
  snapshots: [],
  timelines: [],
  downloadCalls: 0,
};
const hotCalls = {
  snapshots: [],
  timeline: [],
  v1HotCalls: 0,
};
const posterCalls = {
  snapshots: [],
  timelines: [],
  downloadCalls: 0,
};
const appStateListeners = new Set();
const appStateObj = {
  currentState: 'active',
  addEventListener(_event, listener) {
    appStateListeners.add(listener);
    return {
      remove() {
        appStateListeners.delete(listener);
      },
    };
  },
};

globalThis.__WI_PLATFORM__ = platformState;
globalThis.__WI_APP_STATE__ = appStateObj;
globalThis.__WI_NATIVE__ = nativeState;
globalThis.__WI_DAILY__ = dailyCalls;
globalThis.__WI_HOT__ = hotCalls;
globalThis.__WI_POSTER__ = posterCalls;

const syncStoreState = {
  listeners: new Set(),
  subscribeCallCount: 0,
};

globalThis.__WI_SYNC_STORE__ = syncStoreState;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function useSyncExternalStore(subscribe, getSnapshot) {
              const state = globalThis.__WI_SYNC_STORE__;
              if (!state.unsub) {
                state.subscribeCallCount += 1;
                state.unsub = subscribe(() => {
                  for (const fn of state.listeners) fn();
                });
              }
              return getSnapshot();
            }
          `),
      };
    }
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Platform = globalThis.__WI_PLATFORM__;
            export const AppState = globalThis.__WI_APP_STATE__;
          `),
      };
    }
    if (name === 'expo-widgets') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent("export const widgetsDirectory = 'file:///widgets';"),
      };
    }
    if (name === 'expo-file-system') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export class Directory {
              constructor(uri) { this.uri = uri; }
              get exists() { return false; }
              list() { return []; }
            }
            export class File {
              constructor(dirOrUri, maybeName) {
                this.uri = maybeName ? dirOrUri + '/' + maybeName : dirOrUri;
              }
              get exists() { return false; }
              get size() { return 0; }
              static async downloadFileAsync(url, targetFile) {
                if (targetFile.uri.includes('checkin-avatar-')) {
                  globalThis.__WI_DAILY__.downloadCalls += 1;
                } else {
                  globalThis.__WI_POSTER__.downloadCalls += 1;
                }
                return targetFile;
              }
            }
          `),
      };
    }
    if (name === '../../modules/v2pal-widget-status') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function isWidgetStatusNativeAvailable() {
              return globalThis.__WI_NATIVE__.available;
            }
            export async function getInstalledWidgetsNative() {
              globalThis.__WI_NATIVE__.queryCalls += 1;
              if (globalThis.__WI_NATIVE__.throwOnQuery) {
                return null;
              }
              return globalThis.__WI_NATIVE__.installedResult;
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
              updateSnapshot(props) { globalThis.__WI_DAILY__.snapshots.push(props); },
              updateTimeline(entries) { globalThis.__WI_DAILY__.timelines.push(entries); },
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
              updateSnapshot(props) { globalThis.__WI_HOT__.snapshots.push(props); },
              async getTimeline() { return globalThis.__WI_HOT__.timeline; },
            };
          `),
      };
    }
    if (name === './HotTopicPosterWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const HotTopicPosterWidget = {
              updateSnapshot(props) { globalThis.__WI_POSTER__.snapshots.push(props); },
              updateTimeline(entries) { globalThis.__WI_POSTER__.timelines.push(entries); },
              async getTimeline() { return []; },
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
                async hot() {
                  globalThis.__WI_HOT__.v1HotCalls += 1;
                  return [{
                    id: 101,
                    title: 'Hot Topic',
                    replies: 5,
                    created: 1700000000,
                    member: { id: 1, username: 'alice' },
                    node: { name: 'programmer', title: '程序员' },
                  }];
                },
              },
            };
          `),
      };
    }
    if (name === '@/store/ImageServiceProvider') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export async function loadImageServiceSnapshot() {
              return { enabled: true, urlTemplate: 'https://img.example.com/{id}.jpg' };
            }
            export function buildTopicImageUrl(template, id) {
              return template.replace('{id}', String(id));
            }
          `),
      };
    }
    if (name === '@/store/ModerationProvider' || name === '@/store/moderationSnapshot') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export function isTopicModeratedSnapshot() {
              return false;
            }
          `),
      };
    }
    if (name === '@/utils/date') {
      return {
        shortCircuit: true,
        url: new URL('../src/utils/date.ts', import.meta.url).href,
      };
    }
    if (
      name.startsWith('./') &&
      !name.endsWith('.ts') &&
      context.parentURL?.includes('/src/widgets/')
    ) {
      return {
        shortCircuit: true,
        url: new URL('../src/widgets/' + name.slice(2) + '.ts', import.meta.url).href,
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

const installedMod = await import('../src/widgets/installedWidgets.ts');
const { syncDailyCheckinWidget } = await import('../src/widgets/syncDailyCheckinWidget.ts');
const {
  fetchAndSyncHotTopicsWidget,
  syncHotTopicsFromBackground,
  syncHotTopicsToWidget,
} = await import('../src/widgets/syncHotTopicsWidget.ts');
const { syncHotTopicPosterWidget } = await import('../src/widgets/syncHotTopicPosterWidget.ts');
const {
  DAILY_CHECKIN_WIDGET_NAME,
  HOT_TOPIC_POSTER_WIDGET_NAME,
  HOT_TOPICS_WIDGET_NAME,
  NODE_TOPICS_WIDGET_NAME,
} = await import('../src/widgets/types.ts');

function makeTopic(id) {
  return {
    id,
    title: `Topic ${id}`,
    replies: 3,
    created: 1_700_000_000,
    member: { id: id * 10, username: `user${id}` },
    node: { name: 'programmer', title: '程序员' },
  };
}

beforeEach(() => {
  platformState.OS = 'ios';
  appStateObj.currentState = 'active';
  appStateListeners.clear();
  nativeState.available = true;
  nativeState.installedResult = [];
  nativeState.throwOnQuery = false;
  nativeState.queryCalls = 0;
  dailyCalls.snapshots.length = 0;
  dailyCalls.timelines.length = 0;
  dailyCalls.downloadCalls = 0;
  hotCalls.snapshots.length = 0;
  hotCalls.timeline = [];
  hotCalls.v1HotCalls = 0;
  posterCalls.snapshots.length = 0;
  posterCalls.timelines.length = 0;
  posterCalls.downloadCalls = 0;
  syncStoreState.unsub?.();
  syncStoreState.unsub = null;
  syncStoreState.listeners.clear();
  syncStoreState.subscribeCallCount = 0;
  installedMod.resetInstalledWidgetsForTests();
});

after(() => {
  hooks.deregister();
});

test('falls back to assuming widgets are installed when native module is unavailable', async () => {
  nativeState.available = false;

  assert.equal(installedMod.getCachedWidgetInstalled(HOT_TOPICS_WIDGET_NAME), true);
  assert.equal(installedMod.getCachedWidgetInstalled(HOT_TOPIC_POSTER_WIDGET_NAME), true);
  assert.equal(installedMod.getCachedWidgetInstalled(DAILY_CHECKIN_WIDGET_NAME), true);
  assert.equal(installedMod.getCachedWidgetInstalled(NODE_TOPICS_WIDGET_NAME), true);
  assert.equal(await installedMod.isWidgetInstalledAsync(HOT_TOPICS_WIDGET_NAME), true);
  assert.equal(nativeState.queryCalls, 0);

  syncDailyCheckinWidget({
    status: 'not_checked_in',
    avatarUrl: 'https://cdn.example.com/a.png',
    username: 'u1',
  });
  assert.equal(dailyCalls.snapshots.length, 1);
  assert.equal(dailyCalls.downloadCalls, 1);

  await syncHotTopicsFromBackground([makeTopic(1)]);
  await syncHotTopicPosterWidget([makeTopic(2)]);
  assert.equal(hotCalls.snapshots.length, 1);
  assert.equal(posterCalls.timelines.length, 1);
  assert.equal(posterCalls.downloadCalls, 1);
});

test('skips widget syncs, fetches, and media downloads when no widgets are installed', async () => {
  nativeState.available = true;
  nativeState.installedResult = [];

  const state = await installedMod.refreshInstalledWidgets();
  assert.equal(state.status, 'known');
  assert.equal(installedMod.getCachedWidgetInstalled(HOT_TOPICS_WIDGET_NAME), false);
  assert.equal(installedMod.getCachedWidgetInstalled(HOT_TOPIC_POSTER_WIDGET_NAME), false);
  assert.equal(installedMod.getCachedWidgetInstalled(DAILY_CHECKIN_WIDGET_NAME), false);
  assert.equal(installedMod.getCachedWidgetInstalled(NODE_TOPICS_WIDGET_NAME), false);

  syncDailyCheckinWidget({
    status: 'checked_in',
    streakDays: 3,
    avatarUrl: 'https://cdn.example.com/avatar.png',
    username: 'alice',
  });
  syncHotTopicsToWidget([makeTopic(10)]);
  await syncHotTopicsFromBackground([makeTopic(11)]);
  await fetchAndSyncHotTopicsWidget({ force: true });
  await syncHotTopicPosterWidget([makeTopic(12)]);
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(dailyCalls.timelines.length, 0);
  assert.equal(dailyCalls.snapshots.length, 0);
  assert.equal(dailyCalls.downloadCalls, 0);
  assert.equal(hotCalls.snapshots.length, 0);
  assert.equal(hotCalls.v1HotCalls, 0);
  assert.equal(posterCalls.timelines.length, 0);
  assert.equal(posterCalls.snapshots.length, 0);
  assert.equal(posterCalls.downloadCalls, 0);
});

test('only syncs selectively installed widgets while skipping uninstalled ones', async () => {
  nativeState.available = true;
  nativeState.installedResult = [HOT_TOPICS_WIDGET_NAME];

  await installedMod.refreshInstalledWidgets();
  assert.equal(installedMod.getCachedWidgetInstalled(HOT_TOPICS_WIDGET_NAME), true);
  assert.equal(installedMod.getCachedWidgetInstalled(HOT_TOPIC_POSTER_WIDGET_NAME), false);
  assert.equal(installedMod.getCachedWidgetInstalled(DAILY_CHECKIN_WIDGET_NAME), false);

  syncDailyCheckinWidget({
    status: 'not_checked_in',
    avatarUrl: 'https://cdn.example.com/avatar2.png',
    username: 'bob',
  });
  await fetchAndSyncHotTopicsWidget({ force: true });
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(hotCalls.v1HotCalls, 1);
  assert.equal(hotCalls.snapshots.length, 1);
  assert.equal(posterCalls.timelines.length, 0);
  assert.equal(posterCalls.downloadCalls, 0);
  assert.equal(dailyCalls.snapshots.length, 0);
  assert.equal(dailyCalls.downloadCalls, 0);
});

test('updates snapshot on widget install transition and preserves known state on transient error', async () => {
  nativeState.available = true;
  nativeState.installedResult = [];

  const first = await installedMod.refreshInstalledWidgets();
  assert.equal(first.status, 'known');
  assert.equal(first.nodeTopics, false);
  assert.equal(first.hotTopicPoster, false);

  const same = await installedMod.refreshInstalledWidgets();
  assert.strictEqual(same, first);

  nativeState.installedResult = [NODE_TOPICS_WIDGET_NAME, HOT_TOPIC_POSTER_WIDGET_NAME];
  const updated = await installedMod.refreshInstalledWidgets();
  assert.equal(updated.status, 'known');
  assert.equal(updated.nodeTopics, true);
  assert.equal(updated.hotTopicPoster, true);
  assert.equal(updated.hotTopics, false);

  nativeState.throwOnQuery = true;
  const afterTransientError = await installedMod.refreshInstalledWidgets();
  assert.strictEqual(afterTransientError, updated);
  assert.equal(afterTransientError.status, 'known');
  assert.equal(afterTransientError.nodeTopics, true);
});

test('falls back to unavailable (true) when initial native query fails', async () => {
  nativeState.available = true;
  nativeState.throwOnQuery = true;

  assert.equal(installedMod.getCachedWidgetInstalled(NODE_TOPICS_WIDGET_NAME), null);
  const resolved = await installedMod.refreshInstalledWidgets();
  assert.equal(resolved.status, 'unavailable');
  assert.equal(resolved.nodeTopics, true);
  assert.equal(installedMod.getCachedWidgetInstalled(NODE_TOPICS_WIDGET_NAME), true);
  assert.equal(await installedMod.isWidgetInstalledAsync(DAILY_CHECKIN_WIDGET_NAME), true);
});

test('web platform always reports false without calling native module', async () => {
  platformState.OS = 'web';
  nativeState.available = true;
  nativeState.installedResult = [HOT_TOPICS_WIDGET_NAME];

  const snapshot = await installedMod.refreshInstalledWidgets();
  assert.equal(snapshot.hotTopics, false);
  assert.equal(installedMod.getCachedWidgetInstalled(HOT_TOPICS_WIDGET_NAME), false);
  assert.equal(await installedMod.isWidgetInstalledAsync(HOT_TOPICS_WIDGET_NAME), false);
  assert.equal(nativeState.queryCalls, 0);
});

test('useInstalledWidgets subscribes to foreground resume, notifies only on changes, and resets cleanly', async () => {
  nativeState.available = true;
  nativeState.installedResult = [];
  let notifyCount = 0;
  syncStoreState.listeners.add(() => {
    notifyCount += 1;
  });

  const initial = installedMod.useInstalledWidgets();
  assert.equal(initial.status, 'idle');
  assert.equal(initial.hotTopics, false);
  await new Promise((r) => setTimeout(r, 15));

  assert.equal(nativeState.queryCalls, 1);
  assert.equal(notifyCount, 1);
  assert.equal(installedMod.useInstalledWidgets().status, 'known');

  // Foreground resume with same widgets does not re-notify listeners
  appStateObj.currentState = 'background';
  for (const listener of appStateListeners) listener('background');
  appStateObj.currentState = 'active';
  for (const listener of appStateListeners) listener('active');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(nativeState.queryCalls, 2);
  assert.equal(notifyCount, 1);

  // Foreground resume after adding HotTopicsWidget notifies listeners
  nativeState.installedResult = [HOT_TOPICS_WIDGET_NAME];
  appStateObj.currentState = 'background';
  for (const listener of appStateListeners) listener('background');
  appStateObj.currentState = 'active';
  for (const listener of appStateListeners) listener('active');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(nativeState.queryCalls, 3);
  assert.equal(notifyCount, 2);
  assert.equal(installedMod.useInstalledWidgets().hotTopics, true);
});
