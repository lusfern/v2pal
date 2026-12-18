// Run with node --test scripts/widget-node-hydration.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, test } from 'node:test';

globalThis.__DEV__ = false;

const platformState = { OS: 'ios' };
const moderatedSet = new Set();
const nodeCalls = { snapshots: [], pickerEnums: [] };

const persistedPayload = JSON.stringify({
  defaultNodeName: 'python',
  priorityNodes: ['python', '  ', 123],
  nodeTitles: {
    python: 'Python',
    rust: 'Rust',
    '  ': 'ignored',
  },
  entries: {
    python: {
      syncedAt: Date.now() - 10 * 60 * 1000, // stale
      bucket: {
        nodeName: 'python',
        nodeTitle: 'Python',
        updatedAt: '10:00',
        topics: Array.from({ length: 9 }, (_, i) => ({
          id: i + 1,
          title: `Py ${i + 1}`,
          replies: i === 0 ? 'bad' : i,
          username: i === 0 ? null : `u${i}`,
        })),
      },
    },
    brokenEntry: null,
    brokenBucket: { bucket: { topics: 'not-array' } },
  },
});

const prefStore = new Map([['v2ex_node_topics_widget_cache_v1', persistedPayload]]);

globalThis.__WH_PLATFORM__ = platformState;
globalThis.__WH_MOD__ = moderatedSet;
globalThis.__WH_NODE__ = nodeCalls;
globalThis.__WH_PREF__ = prefStore;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent('export const Platform = globalThis.__WH_PLATFORM__;'),
      };
    }
    if (name === 'expo-widgets') {
      return {
        shortCircuit: true,
        url: 'data:text/javascript,' + encodeURIComponent('export {};'),
      };
    }
    if (name === './NodeTopicsWidget') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const NodeTopicsWidget = {
              updateSnapshot(props) { globalThis.__WH_NODE__.snapshots.push(props); },
              setConfigurationParameterEnum(param, options) {
                globalThis.__WH_NODE__.pickerEnums.push({ param, options });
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
              return globalThis.__WH_MOD__.has(id);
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
            export async function getPrefItem(k) { return globalThis.__WH_PREF__.get(k) ?? null; }
            export async function setPrefItem(k, v) { globalThis.__WH_PREF__.set(k, v); }
          `),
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

const nodeMod = await import('../src/widgets/syncNodeTopicsWidget.ts');

after(() => {
  hooks.deregister();
});

test('syncNodeTopicsWidget hydrates persisted state, slices topics, updates titles, and refreshes stale nodes', async () => {
  assert.deepEqual(await nodeMod.getNodeTopicsWidgetDefaultNode(), {
    nodeName: 'python',
    nodeTitle: 'Python',
  });

  // Hydrated stale python bucket is returned first
  const stale = await nodeMod.getStaleWidgetNodesToRefresh({ maxCount: 2 });
  assert.equal(stale[0], 'python');

  // updateWidgetNodeTitle updates existing bucket and skips redundant updates
  await nodeMod.updateWidgetNodeTitle('python', 'Python 3');
  assert.equal(nodeCalls.snapshots.length, 1);
  assert.equal(nodeCalls.snapshots[0].nodesByName.python.nodeTitle, 'Python 3');
  assert.equal(nodeCalls.snapshots[0].nodesByName.python.topics.length, 7);

  // Calling with same title is a no-op
  await nodeMod.updateWidgetNodeTitle('python', 'Python 3');
  assert.equal(nodeCalls.snapshots.length, 1);

  // Empty name or title is ignored
  await nodeMod.updateWidgetNodeTitle(' ', 'Title');
  await nodeMod.updateWidgetNodeTitle('python', ' ');
  assert.equal(nodeCalls.snapshots.length, 1);

  // Moderation drops topic 1 from hydrated python bucket
  moderatedSet.add(1);
  await nodeMod.resyncNodeTopicsWidgetForModeration();
  assert.equal(nodeCalls.snapshots.length, 2);
  assert.equal(nodeCalls.snapshots[1].nodesByName.python.topics.length, 6);

  // Syncing with empty nodeName is a no-op
  await nodeMod.syncNodeTopicsToWidget('  ', []);
  assert.equal(nodeCalls.snapshots.length, 2);
});
