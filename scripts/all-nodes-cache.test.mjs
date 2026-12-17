// Run with node --test scripts/all-nodes-cache.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const fsState = {
  cacheAvailable: true,
  files: new Map(), // uri -> string
  readCalls: 0,
  writeCalls: 0,
  deleteCalls: 0,
  existsChecks: 0,
  textError: null,
  writeError: null,
  deleteError: null,
  pendingRead: null,
  pendingWrite: null,
};

globalThis.__ALL_NODES_TEST_PLATFORM__ = platformState;
globalThis.__ALL_NODES_TEST_FS__ = fsState;

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent('export const Platform = globalThis.__ALL_NODES_TEST_PLATFORM__;'),
      };
    }
    if (name === 'expo-file-system') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Paths = {
              get cache() {
                if (!globalThis.__ALL_NODES_TEST_FS__.cacheAvailable) return null;
                return { uri: 'file:///cache' };
              },
            };
            export class File {
              constructor(...parts) {
                this.uri = parts
                  .map((p) => (typeof p === 'string' ? p : p?.uri || ''))
                  .map((s) => s.replace(/\\/+$/, ''))
                  .filter(Boolean)
                  .join('/');
              }
              get exists() {
                globalThis.__ALL_NODES_TEST_FS__.existsChecks += 1;
                return globalThis.__ALL_NODES_TEST_FS__.files.has(this.uri);
              }
              async text() {
                const s = globalThis.__ALL_NODES_TEST_FS__;
                s.readCalls += 1;
                if (s.pendingRead) {
                  return s.pendingRead();
                }
                if (s.textError) {
                  throw s.textError;
                }
                if (!s.files.has(this.uri)) {
                  throw new Error('ENOENT');
                }
                return s.files.get(this.uri);
              }
              async write(content) {
                const s = globalThis.__ALL_NODES_TEST_FS__;
                s.writeCalls += 1;
                if (s.pendingWrite) {
                  await s.pendingWrite(this.uri, String(content));
                  return;
                }
                if (s.writeError) {
                  throw s.writeError;
                }
                s.files.set(this.uri, String(content));
              }
              delete() {
                const s = globalThis.__ALL_NODES_TEST_FS__;
                s.deleteCalls += 1;
                if (s.deleteError) {
                  throw s.deleteError;
                }
                if (!s.files.has(this.uri)) {
                  throw new Error('ENOENT');
                }
                s.files.delete(this.uri);
              }
            }
          `),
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

const cache = await import('../src/utils/allNodesCache.ts');

const CACHE_FILE_URI = `file:///cache/${cache.ALL_NODES_CACHE_FILENAME}`;

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// Verify lazy loading before beforeEach resets counters: importing allNodesCache.ts must perform 0 disk reads.
const initialReadCallsOnImport = fsState.readCalls;
const initialExistsChecksOnImport = fsState.existsChecks;

beforeEach(() => {
  platformState.OS = 'ios';
  fsState.cacheAvailable = true;
  fsState.files.clear();
  fsState.readCalls = 0;
  fsState.writeCalls = 0;
  fsState.deleteCalls = 0;
  fsState.existsChecks = 0;
  fsState.textError = null;
  fsState.writeError = null;
  fsState.deleteError = null;
  fsState.pendingRead = null;
  fsState.pendingWrite = null;
  cache.resetAllNodesCacheForTests();
  fsState.deleteCalls = 0;
  fsState.existsChecks = 0;
});

after(() => {
  hooks.deregister();
});

test('importing allNodesCache does not eagerly read or touch disk during cold startup', () => {
  assert.equal(initialReadCallsOnImport, 0);
  assert.equal(initialExistsChecksOnImport, 0);
});

test('trimNodeForCache and serializeAllNodesCache keep list fields, drop footer/url/extras, dedupe, and preserve order', () => {
  const input = [
    {
      id: 90,
      name: 'python',
      title: 'Python',
      header: 'Welcome to Python',
      footer: 'Long footer HTML or text to discard',
      avatar: 'https://cdn.example/python.png',
      topics: 20000,
      stars: 1200,
      url: 'https://www.v2ex.com/go/python',
      parentNodeName: 'tech',
      extraField: 'should be stripped',
    },
    // Duplicate (case-insensitive) should be ignored even if second has different counts
    {
      id: 999,
      name: 'PYTHON',
      title: 'Duplicate Python',
      topics: 1,
    },
    // Lower topic count preserved after higher? Preserves input order without re-sorting!
    {
      id: 1,
      name: 'apple',
      title: '  ',
      header: '<b>HTML stays untouched</b>',
      topics: 99999,
      footer: 'footer',
      url: 'https://www.v2ex.com/go/apple',
    },
    null,
    { name: '   ', title: 'Invalid' },
  ];

  const serialized = cache.serializeAllNodesCache(input, 1_750_000_000_000);
  assert.ok(serialized);

  const rawParsed = JSON.parse(serialized);
  assert.equal(rawParsed.version, 1);
  assert.equal(rawParsed.savedAt, 1_750_000_000_000);
  assert.equal(rawParsed.items.length, 2);

  // Order preserved without sorting, footer/url/extraField dropped
  assert.deepEqual(rawParsed.items[0], {
    id: 90,
    name: 'python',
    title: 'Python',
    header: 'Welcome to Python',
    avatar: 'https://cdn.example/python.png',
    topics: 20000,
    stars: 1200,
    parentNodeName: 'tech',
  });
  assert.equal('footer' in rawParsed.items[0], false);
  assert.equal('url' in rawParsed.items[0], false);
  assert.equal('extraField' in rawParsed.items[0], false);

  // Blank title falls back to name; header is not run through stripHtml
  assert.deepEqual(rawParsed.items[1], {
    id: 1,
    name: 'apple',
    title: 'apple',
    header: '<b>HTML stays untouched</b>',
    topics: 99999,
  });

  // Empty array or invalid savedAt returns null
  assert.equal(cache.serializeAllNodesCache([], 1_750_000_000_000), null);
  assert.equal(cache.serializeAllNodesCache(input, 0), null);
  assert.equal(cache.serializeAllNodesCache(input, Number.NaN), null);
});

test('parseAllNodesCache enforces version, 24h freshness boundary, 7d max age, future skew, and JSON tolerance', () => {
  const now = 1_750_000_000_000;
  const items = [{ name: 'qna', title: '问与答', topics: 500 }];

  // Exact 24h boundary -> fresh
  const freshPayload = cache.serializeAllNodesCache(items, now - cache.ALL_NODES_FRESH_TTL_MS);
  const freshParsed = cache.parseAllNodesCache(freshPayload, now);
  assert.ok(freshParsed);
  assert.equal(freshParsed.isFresh, true);
  assert.equal(freshParsed.items[0].name, 'qna');

  // 24h + 1ms -> stale (still usable for SWR within 7d)
  const stalePayload = cache.serializeAllNodesCache(items, now - cache.ALL_NODES_FRESH_TTL_MS - 1);
  const staleParsed = cache.parseAllNodesCache(stalePayload, now);
  assert.ok(staleParsed);
  assert.equal(staleParsed.isFresh, false);

  // Exact 7d boundary -> still usable stale
  const edgeMaxPayload = cache.serializeAllNodesCache(items, now - cache.ALL_NODES_MAX_AGE_MS);
  assert.equal(cache.parseAllNodesCache(edgeMaxPayload, now)?.isFresh, false);

  // > 7d -> rejected
  const expiredPayload = cache.serializeAllNodesCache(items, now - cache.ALL_NODES_MAX_AGE_MS - 1);
  assert.equal(cache.parseAllNodesCache(expiredPayload, now), null);

  // Future clock skew > 5m -> rejected
  const futurePayload = cache.serializeAllNodesCache(items, now + cache.MAX_FUTURE_SKEW_MS + 1);
  assert.equal(cache.parseAllNodesCache(futurePayload, now), null);

  // Version mismatch, corrupt JSON, empty items -> rejected
  assert.equal(cache.parseAllNodesCache('{bad-json', now), null);
  assert.equal(cache.parseAllNodesCache('', now), null);
  assert.equal(
    cache.parseAllNodesCache(JSON.stringify({ version: 2, savedAt: now, items }), now),
    null,
  );
  assert.equal(
    cache.parseAllNodesCache(JSON.stringify({ version: 1, savedAt: now, items: [] }), now),
    null,
  );
});

test('loadAllNodesWithCache returns 24h fresh disk cache without hitting network, then serves from memory', async () => {
  const now = 1_750_000_000_000;
  const cachedItems = [
    { name: 'python', title: 'Python', topics: 100, footer: 'discard', url: '/go/python' },
  ];
  fsState.files.set(
    CACHE_FILE_URI,
    cache.serializeAllNodesCache(cachedItems, now - 60 * 60 * 1000),
  );

  let fetchCalls = 0;
  const result1 = await cache.loadAllNodesWithCache(
    async () => {
      fetchCalls += 1;
      return [{ name: 'net', title: 'Net', topics: 1 }];
    },
    { now },
  );

  assert.equal(fetchCalls, 0);
  assert.equal(fsState.readCalls, 1);
  assert.deepEqual(result1, [{ name: 'python', title: 'Python', topics: 100 }]);

  // Second call hits in-memory cache without even reading disk again
  const result2 = await cache.loadAllNodesWithCache(
    async () => {
      fetchCalls += 1;
      return [];
    },
    { now },
  );

  assert.equal(fetchCalls, 0);
  assert.equal(fsState.readCalls, 1);
  assert.deepEqual(result2, result1);
});

test('loadAllNodesWithCache implements SWR for 24h-7d stale disk cache, deduplicates background fetch, and updates disk & listener', async () => {
  const now = 1_750_000_000_000;
  const staleItems = [{ name: 'share', title: '分享发现', topics: 50 }];
  const freshItems = [
    { name: 'python', title: 'Python', topics: 999, footer: 'drop', url: 'https://v2ex.com/go/python' },
  ];
  fsState.files.set(
    CACHE_FILE_URI,
    cache.serializeAllNodesCache(staleItems, now - 2 * 24 * 60 * 60 * 1000),
  );

  const gate = deferred();
  let fetchCalls = 0;
  const revalidatedPayloads = [];

  const loadPromise1 = cache.loadAllNodesWithCache(
    async () => {
      fetchCalls += 1;
      return gate.promise;
    },
    {
      now,
      onRevalidated: (items) => revalidatedPayloads.push(items),
    },
  );
  const loadPromise2 = cache.loadAllNodesWithCache(
    async () => {
      fetchCalls += 1;
      return gate.promise;
    },
    {
      now,
      onRevalidated: (items) => revalidatedPayloads.push(items),
    },
  );

  // Immediately resolves with stale disk items before network completes
  const [immediate1, immediate2] = await Promise.all([loadPromise1, loadPromise2]);
  assert.deepEqual(immediate1, staleItems);
  assert.deepEqual(immediate2, staleItems);
  assert.equal(fetchCalls, 1);
  assert.equal(revalidatedPayloads.length, 0);

  gate.resolve(freshItems);
  await new Promise((r) => setTimeout(r, 10));
  await cache.flushAllNodesCacheWritesForTests();

  assert.equal(revalidatedPayloads.length, 2);
  assert.deepEqual(revalidatedPayloads[0], [{ name: 'python', title: 'Python', topics: 999 }]);

  // Disk file and subsequent reads now contain trimmed fresh items
  const parsedOnDisk = cache.parseAllNodesCache(fsState.files.get(CACHE_FILE_URI), now);
  assert.ok(parsedOnDisk);
  assert.equal(parsedOnDisk.isFresh, true);
  assert.deepEqual(parsedOnDisk.items, [{ name: 'python', title: 'Python', topics: 999 }]);

  const afterRevalidate = await cache.loadAllNodesWithCache(
    async () => {
      fetchCalls += 1;
      return [];
    },
    { now },
  );
  assert.equal(fetchCalls, 1);
  assert.deepEqual(afterRevalidate, [{ name: 'python', title: 'Python', topics: 999 }]);
});

test('SWR silently swallows background network failures and preserves valid stale disk cache', async () => {
  const now = 1_750_000_000_000;
  const staleItems = [{ name: 'qna', title: '问与答', topics: 80 }];
  const staleSerialized = cache.serializeAllNodesCache(staleItems, now - 3 * 24 * 60 * 60 * 1000);
  fsState.files.set(CACHE_FILE_URI, staleSerialized);

  let revalidatedCalled = false;
  const items = await cache.loadAllNodesWithCache(
    async () => {
      throw new Error('network down');
    },
    {
      now,
      onRevalidated: () => {
        revalidatedCalled = true;
      },
    },
  );

  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(items, staleItems);
  assert.equal(revalidatedCalled, false);
  assert.equal(fsState.files.get(CACHE_FILE_URI), staleSerialized);
});

test('expired (>7d), corrupted JSON, and file read/write failures fall back cleanly to network', async () => {
  const now = 1_750_000_000_000;

  // 1) Corrupted JSON on disk
  fsState.files.set(CACHE_FILE_URI, '{not valid json');
  const netItems1 = [{ name: 'create', title: '分享创造', topics: 300 }];
  const res1 = await cache.loadAllNodesWithCache(async () => netItems1, { now });
  await cache.flushAllNodesCacheWritesForTests();
  assert.deepEqual(res1, netItems1);
  assert.ok(cache.parseAllNodesCache(fsState.files.get(CACHE_FILE_URI), now));

  // 2) >7d expired disk cache
  cache.resetAllNodesCacheForTests();
  fsState.files.set(
    CACHE_FILE_URI,
    cache.serializeAllNodesCache([{ name: 'old', title: 'Old', topics: 1 }], now - 8 * 24 * 60 * 60 * 1000),
  );
  const netItems2 = [{ name: 'fresh', title: 'Fresh', topics: 400 }];
  const res2 = await cache.loadAllNodesWithCache(async () => netItems2, { now });
  await cache.flushAllNodesCacheWritesForTests();
  assert.deepEqual(res2, netItems2);

  // 3) file.text() throws & file.write() throws
  cache.resetAllNodesCacheForTests();
  fsState.files.set(CACHE_FILE_URI, cache.serializeAllNodesCache(netItems1, now));
  fsState.textError = new Error('disk read failure');
  fsState.writeError = new Error('disk full');
  const netItems3 = [{ name: 'fallback', title: 'Fallback', topics: 500 }];
  const res3 = await cache.loadAllNodesWithCache(async () => netItems3, { now });
  await cache.flushAllNodesCacheWritesForTests();
  assert.deepEqual(res3, netItems3);
});

test('force refresh bypasses fresh cache, persists updated list, and preserves valid cache on error', async () => {
  const now = 1_750_000_000_000;
  const cachedItems = [{ name: 'python', title: 'Python', topics: 100 }];
  const freshSerialized = cache.serializeAllNodesCache(cachedItems, now - 60_000);
  fsState.files.set(CACHE_FILE_URI, freshSerialized);

  // Warm memory cache
  assert.deepEqual(await cache.loadAllNodesWithCache(async () => [], { now }), cachedItems);

  // Failed force refresh throws and keeps existing cache intact
  await assert.rejects(
    () =>
      cache.loadAllNodesWithCache(
        async () => {
          throw new Error('upstream 502');
        },
        { force: true, now },
      ),
    /upstream 502/,
  );
  assert.equal(fsState.files.get(CACHE_FILE_URI), freshSerialized);

  // Successful force refresh updates disk + memory
  const updatedItems = [{ name: 'macos', title: 'macOS', topics: 250 }];
  const forced = await cache.loadAllNodesWithCache(async () => updatedItems, { force: true, now });
  await cache.flushAllNodesCacheWritesForTests();
  assert.deepEqual(forced, updatedItems);
  assert.deepEqual(await cache.loadAllNodesWithCache(async () => [], { now }), updatedItems);
});

test('concurrent reads deduplicate and concurrent writes coalesce without overlapping file writes', async () => {
  const now = 1_750_000_000_000;
  fsState.files.set(
    CACHE_FILE_URI,
    cache.serializeAllNodesCache([{ name: 'go', title: 'Go', topics: 10 }], now),
  );

  const readGate = deferred();
  fsState.pendingRead = () => readGate.promise;

  const r1 = cache.readAllNodesDiskCache(now);
  const r2 = cache.readAllNodesDiskCache(now);
  readGate.resolve(fsState.files.get(CACHE_FILE_URI));
  const [entry1, entry2] = await Promise.all([r1, r2]);
  assert.equal(fsState.readCalls, 1);
  assert.deepEqual(entry1?.items, [{ name: 'go', title: 'Go', topics: 10 }]);
  assert.deepEqual(entry2?.items, entry1?.items);

  // Concurrent writes coalesce while write is in-flight
  fsState.pendingRead = null;
  const writeGate = deferred();
  let activeWrites = 0;
  let maxConcurrentWrites = 0;
  fsState.pendingWrite = async (uri, content) => {
    activeWrites += 1;
    maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWrites);
    if (fsState.writeCalls === 1) {
      await writeGate.promise;
    }
    fsState.files.set(uri, content);
    activeWrites -= 1;
  };

  const w1 = cache.writeAllNodesDiskCache([{ name: 'n1', title: 'N1', topics: 1 }], now);
  const w2 = cache.writeAllNodesDiskCache([{ name: 'n2', title: 'N2', topics: 2 }], now);
  const w3 = cache.writeAllNodesDiskCache([{ name: 'n3', title: 'N3', topics: 3 }], now);
  writeGate.resolve();
  await Promise.all([w1, w2, w3]);

  assert.equal(maxConcurrentWrites, 1);
  assert.equal(fsState.writeCalls, 2);
  const latestOnDisk = cache.parseAllNodesCache(fsState.files.get(CACHE_FILE_URI), now);
  assert.deepEqual(latestOnDisk?.items, [{ name: 'n3', title: 'N3', topics: 3 }]);
});

test('clearAllNodesCache deletes disk file and prevents in-flight fetch or write from resurrecting cleared cache', async () => {
  const now = 1_750_000_000_000;
  fsState.files.set(
    CACHE_FILE_URI,
    cache.serializeAllNodesCache([{ name: 'initial', title: 'Initial', topics: 5 }], now),
  );

  // Start a slow write, clear while write is still in flight, then let write complete
  const writeGate = deferred();
  fsState.pendingWrite = async (uri, content) => {
    await writeGate.promise;
    fsState.files.set(uri, content);
  };
  const writePromise = cache.writeAllNodesDiskCache(
    [{ name: 'stale-write', title: 'StaleWrite', topics: 9 }],
    now,
  );
  cache.clearAllNodesCache();
  assert.equal(fsState.files.has(CACHE_FILE_URI), false);
  writeGate.resolve();
  await writePromise;
  assert.equal(fsState.files.has(CACHE_FILE_URI), false);

  // Start a slow fetch, clear while fetch is still in flight, then let fetch resolve
  fsState.pendingWrite = null;
  const netGate = deferred();
  let fetchCalls = 0;
  const fetchPromise = cache.loadAllNodesWithCache(
    async () => {
      fetchCalls += 1;
      return netGate.promise;
    },
    { now },
  );

  cache.clearAllNodesCache();
  netGate.resolve([{ name: 'late', title: 'Late', topics: 100 }]);
  await fetchPromise;
  await cache.flushAllNodesCacheWritesForTests();

  assert.equal(fetchCalls, 1);
  assert.equal(fsState.files.has(CACHE_FILE_URI), false);
});

test('Web platform skips disk reads and writes cleanly', async () => {
  platformState.OS = 'web';
  const res = await cache.loadAllNodesWithCache(async () => [
    { name: 'web', title: 'Web', topics: 1 },
  ]);
  await cache.flushAllNodesCacheWritesForTests();
  assert.deepEqual(res, [{ name: 'web', title: 'Web', topics: 1 }]);
  assert.equal(fsState.readCalls, 0);
  assert.equal(fsState.writeCalls, 0);
  assert.equal(fsState.files.size, 0);
});
