// Exercise the real iOS controller against independent stores and a shared,
// version-checked CloudKit record. No network, credentials or wall-clock sleeps.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';

const compiled = new Map();
function load(file, imports = {}) {
  if (!compiled.has(file)) {
    const { outputText } = ts.transpileModule(
      readFileSync(new URL('../src/' + file, import.meta.url), 'utf8'),
      {
        fileName: file,
        compilerOptions: {
          jsx: ts.JsxEmit.ReactJSX,
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          esModuleInterop: true,
        },
      },
    );
    compiled.set(file, new Function('require', 'exports', outputText));
  }
  const result = {};
  compiled.get(file)((name) => {
    assert.ok(name in imports, name);
    return imports[name];
  }, result);
  return result;
}
const tick = () => new Promise((resolve) => setImmediate(resolve));
const theme = 'v2ex_theme_mode',
  img = 'v2ex_imgur_client_id',
  cfg = 'v2pal_icloud_v1',
  history = 'v2ex_browsing_history_v1',
  tabs = 'v2ex_home_tabs::guest';
const react = {
  createContext: () => ({ Provider: true }),
  useState: (v) => [v, () => {}],
  useMemo: (f) => f(),
  useRef: (current) => ({ current }),
  useEffect: () => {},
  useCallback: (f) => f,
  useSyncExternalStore: (_, read) => read(),
};
const jsx = { react: react, 'react/jsx-runtime': { jsx: (t, p) => p.value } };
function server() {
  return {
    tag: '',
    payload: '',
    owner: 'one',
    protected: {},
    reads: 0,
    writes: 0,
    field(key) {
      return JSON.parse(this.payload).fields[key]?.values[0];
    },
    async exchangeV2(owner, tag, payload, keys) {
      if (this.offline) return { error: 'network' };
      if (owner && owner !== this.owner) return { error: 'changed' };
      if (payload === null) {
        this.reads++;
        return {
          owner: this.owner,
          tag: this.tag,
          payload: this.payload,
          ...Object.fromEntries(Object.keys(keys).map((k) => [k, this.protected[k] ?? ''])),
        };
      }
      if (tag !== this.tag) return { error: 'conflict' };
      this.payload = payload;
      Object.assign(this.protected, keys);
      this.tag = 'v' + ++this.writes;
      await this.afterSave?.();
      return { tag: this.tag };
    },
    setImgur(value) {
      this.protected.imgurID = JSON.stringify({ custom: { value, at: 1000 } });
      this.tag = 'v' + ++this.writes;
    },
  };
}
async function device(t, cloud, data = {}, active, enable = true) {
  const secure = new Map(),
    raw = new Map(Object.entries(data)),
    refreshed = [],
    alerts = [];
  const keychain = {
    getItemAsync: async (k) => secure.get(k) ?? null,
    setItemAsync: async (k, v) => secure.set(k, v),
    deleteItemAsync: async (k) => secure.delete(k),
  };
  const storage = {
    getItem: async (k) => raw.get(k) ?? null,
    setItem: async (k, v) => raw.set(k, v),
    multiGet: async (keys) => keys.map((k) => [k, raw.get(k) ?? null]),
    multiSet: async (pairs) => pairs.forEach(([k, v]) => raw.set(k, v)),
    clear: async () => raw.clear(),
  };
  const events = {
    cloudEvents: {},
    refreshGroups: (g) => refreshed.push(...g),
    useCloudRevision: () => 0,
  };
  const rn = {
    Platform: { OS: 'ios' },
    AppState: {
      currentState: 'active',
      addEventListener(_, fn) {
        this.listener = fn;
        return { remove() {} };
      },
    },
    Alert: {
      alert: (title, msg, buttons) => {
        alerts.push({ title, msg, buttons });
        if (title === '发现 iCloud 数据') buttons[rn.choice ?? 0].onPress();
        else if (buttons?.[0]?.text === '合并本机记录') buttons[0].onPress();
      },
    },
  };
  const sources = {
    ...jsx,
    '@react-native-async-storage/async-storage': storage,
    'react-native': rn,
    'expo-secure-store': keychain,
    './cloudEvents': events,
    '@/store/cloudEvents': events,
    expo: { requireOptionalNativeModule: () => cloud },
  };
  const store = load('store/storage.ts', sources);
  sources['@/store/storage'] = store;
  sources['@/store/sessionStorage'] = load('store/sessionStorage.ts');
  const controller = load('services/cloud/sync.ios.ts', {
    ...sources,
    '@/api/config': load('api/config.ts'),
    './merge': load('services/cloud/merge.ts'),
    './secure.ios': load('services/cloud/secure.ios.ts', sources),
  });
  const stop = controller.startCloud(active ? 'user:example' : 'guest', active);
  t.after(stop);
  await tick();
  const status = controller.useCloudStatus;
  const on = async (group) => {
    await controller.configure(group, true);
    if (group !== 'enabled') await controller.synchronize();
    assert.equal(status().error, '');
  };
  if (enable) await on('enabled');
  return {
    rn,
    keychain,
    refreshed,
    raw,
    secure,
    events,
    store,
    storage,
    ...controller,
    stop,
    status,
    on,
    alerts,
    sources,
  };
}
const user = (token) => ({ username: 'example', token, addedAt: 10 });
for (const [group, key] of [
  ['search', 'v2ex_search_history::guest'],
  ['nodes', 'v2ex_recent_publish_nodes_v1::guest'],
]) {
  for (const size of [0, 12])
    test(group + ' 首次合并保留本机记录，云端' + size + '条', async (t) => {
      const row = (k) => (group === 'search' ? k : { name: k, title: k });
      const cloud = server(),
        a = await device(t, cloud);
      await a.on(group);
      await a.store.setPrefItem(
        key,
        JSON.stringify(Array.from({ length: size }, (_, i) => row('cloud' + i))),
      );
      await a.synchronize();
      const b = await device(t, cloud, { [key]: JSON.stringify([row('local')]) });
      await b.on(group);
      assert.deepEqual(JSON.parse(b.raw.get(key))[0], row('local'));
      assert.equal(b.raw.get(key), cloud.field(key));
      assert.ok(JSON.parse(cloud.field(key)).length <= 12);
    });
}
test('上传期间撤销主题和标签编辑，保留最后一次操作', async (t) => {
  const cloud = server(),
    d = await device(t, cloud, { [theme]: 'dark' });
  const save = (items) =>
    d.store.saveHomeTabs('guest', JSON.stringify(items.map((key) => ({ key }))), 'latest');
  await d.store.setPrefItem(theme, 'light');
  await save(['latest', 'hot']);
  cloud.afterSave = async () => {
    cloud.afterSave = null;
    await d.store.setPrefItem(theme, 'dark');
    await save(['latest', 'tech']);
  };
  await d.synchronize();
  await d.synchronize();
  assert.equal(cloud.field(theme), 'dark');
  assert.deepEqual(
    JSON.parse(cloud.field(tabs)).map((i) => i.key),
    ['latest', 'tech'],
  );
});
test('开启并覆盖云端期间发生本地写入，提交已生效且新修改继续同步', async (t) => {
  const cloud = server();
  await device(t, cloud, { [theme]: 'dark' });
  const b = await device(t, cloud, { [theme]: 'light' }, null, false);
  b.rn.choice = 2;
  cloud.afterSave = async () => {
    cloud.afterSave = null;
    await b.store.setPrefItem(theme, 'system');
  };
  await b.on('enabled');
  assert.ok(b.status().config.enabled);
  assert.equal(cloud.field(theme), 'light');
  await b.synchronize();
  assert.equal(cloud.field(theme), 'system');
});
test('离线清空后暂停、重启再开启，不能恢复已删除记录，时钟领先也能清空', async (t) => {
  const cloud = server(),
    d = await device(t, cloud, {
      [history]: JSON.stringify([{ id: 1, viewedAt: Date.now() + 60000 }]),
    });
  await d.on('history');
  cloud.offline = true;
  await d.store.setPrefItem(history, '[]');
  await d.synchronize();
  await d.configure('history', false);
  await d.configure('enabled', false);
  d.stop();
  cloud.offline = false;
  const e = await device(t, cloud, Object.fromEntries(d.raw));
  assert.equal(e.status().config.groups.history, false);
  await e.on('history');
  assert.equal(e.raw.get(history), '[]');
  assert.equal(cloud.field(history), '[]');
});
test('暂停标签后恢复同步，不能复活另一台设备删除的标签', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, { [tabs]: '[{"key":"latest"},{"key":"hot"}]' }),
    b = await device(t, cloud);
  await b.configure('tabs', false);
  await a.store.saveHomeTabs('guest', '[{"key":"latest"}]', 'latest');
  await a.synchronize();
  await b.on('tabs');
  assert.equal(b.raw.get(tabs), '[{"key":"latest"}]');
});
test('写入失败可见并可重试，不能把旧数据当作成功', async (t) => {
  const cloud = server(),
    d = await device(t, cloud, { [theme]: 'dark' }),
    save = d.storage.multiSet;
  d.storage.multiSet = async () => {
    throw Error('mock disk full');
  };
  await d.store.setPrefItem(theme, 'light');
  await d.synchronize();
  assert.ok(d.status().error);
  assert.ok(d.status().config.pending.includes(theme));
  d.storage.multiSet = save;
  await d.synchronize();
  assert.equal(cloud.field(theme), 'light');
});
test('Token 冲突不触发后台上传，其他偏好变化后仍能处理，失败全局提示', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, {}, user('dummyA'));
  await a.on('token');
  const b = await device(t, cloud, {}, user('dummyB'));
  await b.on('token');
  const mod = load('components/CloudStartup.ios.tsx', {
    ...b.sources,
    '@/services/cloud/sync.ios': b,
    '@/store/AuthProvider': {},
    '@/store/BrowsingHistoryProvider': {},
    '@/store/UploadedImagesProvider': {},
    '@/store/HomeTabsProvider': {},
    '@/theme/ThemeProvider': {},
  });
  const before = cloud.reads;
  b.rn.AppState.listener('background');
  await tick();
  assert.equal(cloud.reads, before);
  assert.deepEqual(b.status().config.pending, []);
  let calls = 0;
  mod.promptTokenConflict('user:example', b.status().conflictTag, async () => {
    calls++;
    throw Error('expired');
  });
  const alert = b.alerts.at(-1);
  await b.store.setPrefItem(theme, 'light');
  await b.synchronize();
  await alert.buttons[2].onPress();
  await tick();
  assert.equal(calls, 1);
  assert.notEqual(b.alerts.at(-1), alert);
  await b.synchronize();
  await b.resolveTokenConflict(b.status().conflictTag, 'local', async () => assert.fail());
  assert.match(cloud.protected.apiTokens, /dummyB/);
  assert.doesNotMatch(
    JSON.stringify([...b.raw, ...a.raw, cloud.payload, b.status()]),
    /dummyA|dummyB/,
  );
});
test('读取图床配置期间保存本机 ID，云端旧值不能覆盖新值', async (t) => {
  const cloud = server(),
    d = await device(t, cloud);
  await d.on('imgur');
  cloud.setImgur('CloudOld');
  const provider = load('store/ImgurProvider.tsx', d.sources).ImgurProvider({});
  const gate = Promise.withResolvers(),
    read = Promise.withResolvers(),
    write = Promise.withResolvers();
  d.keychain.getItemAsync = async (k) => {
    const value = d.secure.get(k);
    read.resolve();
    await gate.promise;
    return value;
  };
  d.keychain.setItemAsync = async (k, v) => {
    await write.promise;
    d.secure.set(k, v);
  };
  const sync = d.synchronize();
  await read.promise;
  const save = provider.setClientId('LocalNew');
  gate.resolve();
  await tick();
  write.resolve();
  await Promise.all([save, sync]);
  await d.synchronize();
  assert.equal(d.secure.get(img), 'LocalNew');
  assert.match(cloud.protected.imgurID, /LocalNew/);
});
test('写入 Keychain 期间其他偏好变动，图床时间与界面同步更新', async (t) => {
  const cloud = server(),
    d = await device(t, cloud);
  await d.on('imgur');
  cloud.setImgur('CloudNew');
  let change;
  d.keychain.setItemAsync = async (k, v) => {
    d.secure.set(k, v);
    change = d.store.setPrefItem(theme, 'dark');
  };
  await d.synchronize();
  await change;
  assert.equal(d.status().config.imgurAt, 1000);
  assert.ok(d.refreshed.includes('imgur'));
});
test('重置失效的同步任务不能刷新界面和恢复磁盘配置', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, { [theme]: 'dark' }),
    b = await device(t, cloud);
  await a.store.setPrefItem(theme, 'light');
  await a.synchronize();
  b.refreshed.length = 0;
  let reset;
  const persist = b.storage.multiSet;
  b.storage.multiSet = async (pairs) => {
    await persist(pairs);
    reset = b.store.clearAllStorage();
  };
  await b.synchronize();
  await reset;
  assert.equal(b.raw.has(cfg), false);
  assert.deepEqual(b.refreshed, []);
});

test('已退出账号的不同 Token 需要确认，选保留不登录、不覆盖', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, {}, user('dummyCloud'));
  await a.on('token');
  const b = await device(t, cloud);
  await b.on('token');
  const key = b.store.STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS;
  b.secure.set(key, JSON.stringify([user('dummySaved')]));
  b.rn.Alert.alert = (title, msg, buttons) => {
    assert.equal(title, '本机已保存其他 Token');
    buttons[0].onPress();
  };
  assert.equal(await b.restoreToken('user:example', async () => assert.fail()), null);
  assert.match(b.secure.get(key), /dummySaved/);
  assert.match(cloud.protected.apiTokens, /dummyCloud/);
});

async function tokenLoginFixture(t) {
  const d = await device(t, server(), {}, undefined, false);
  const pending = new Map();
  const configured = [];
  const cache = new Map();
  const { loginWithToken, logout } = load('store/AuthProvider.tsx', {
    ...d.sources,
    '@/api/api': {
      auth: {
        tokenInfo: async (token) => ({ token }),
        me: (token) => new Promise((resolve) => pending.set(token, resolve)),
      },
    },
    '@/api/authCookie': {},
    '@/api/client': {
      clearNativeCookies() {},
      configureApiClient: ({ token }) => configured.push(token),
    },
    '@/api/config': {},
    '@/api/queryKeys': {
      v2exKeys: load('api/queryKeys.ts').v2exKeys,
    },
    '@/api/web': {
      clearWebRuntimeCaches() {},
    },
    '@tanstack/react-query': {
      useQueryClient: () => ({
        setQueryData: (key, value) => cache.set(key.at(-1), value),
        invalidateQueries() {},
        cancelQueries() {},
        clear: () => cache.clear(),
      }),
    },
    '@/services/backgroundNotifications': { clearNotificationTrackingState() {} },
    '@/services/world/state': { closeWorld() {} },
    '@/utils/homeSnapshotCache': { clearHomeSnapshot: async () => {} },
    '@/utils/userListsSnapshotCache': { clearUserListsSnapshot: async () => {} },
  }).AuthProvider({});
  return { d, pending, configured, cache, loginWithToken, logout };
}

test('切换登录方式或新 Token 验证成功后，迟到的结果不能修改凭证或缓存', async (t) => {
  const { d, pending, configured, cache, loginWithToken } = await tokenLoginFixture(t);
  const { TOKEN, SAVED_TOKEN_ACCOUNTS } = d.store.STORAGE_KEYS;
  let mounted = true;
  const abandoned = loginWithToken('closed', undefined, undefined, () => mounted);
  mounted = false;
  pending.get('closed')({ username: 'closed' });
  await assert.rejects(abandoned, /账号已切换/);
  assert.equal(d.secure.has(TOKEN), false);
  assert.equal(d.secure.has(SAVED_TOKEN_ACCOUNTS), false);

  const first = loginWithToken('first');
  const second = loginWithToken('second');
  pending.get('second')({ username: 'bob' });
  await second;
  pending.get('first')({ username: 'alice' });
  await assert.rejects(first, /账号已切换/);
  assert.deepEqual(configured, ['second']);
  assert.equal(d.secure.get(TOKEN), 'second');
  assert.deepEqual(
    JSON.parse(d.secure.get(SAVED_TOKEN_ACCOUNTS)).map((a) => a.token),
    ['second'],
  );
  assert.equal(cache.get('me').username, 'bob');
  assert.equal(cache.get('token').token, 'second');
});

test('Keychain 写入期间退出登录，完成后不会残留活动 Token 或发布已退出的账号', async (t) => {
  const { d, pending, configured, cache, loginWithToken, logout } = await tokenLoginFixture(t);
  const { TOKEN } = d.store.STORAGE_KEYS;
  const set = d.keychain.setItemAsync;
  let release;
  d.keychain.setItemAsync = async (key, value) => {
    if (key === TOKEN) await new Promise((resolve) => (release = resolve));
    await set(key, value);
  };
  const login = loginWithToken('first');
  pending.get('first')({ username: 'alice' });
  await tick();
  const leaving = logout();
  await tick();
  release();
  await assert.rejects(login, /账号已切换/);
  await leaving;
  assert.equal(d.secure.has(TOKEN), false);
  assert.deepEqual(configured, [null]);
  assert.equal(cache.size, 0);
});

test('恢复 Token 时第二次 Keychain 写入失败，保留原账号并且不报告登录成功', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, {}, user('dummyCloud'));
  await a.on('token');
  const b = await device(t, cloud);
  await b.on('token');
  const { TOKEN, SAVED_TOKEN_ACCOUNTS } = b.store.STORAGE_KEYS;
  const old = JSON.stringify([user('dummyLocal')]);
  b.secure.set(SAVED_TOKEN_ACCOUNTS, old);
  b.rn.Alert.alert = (_, __, buttons) => buttons[1].onPress();
  const api = {
    auth: { me: async () => ({ username: 'example' }), tokenInfo: async () => ({}) },
    v2exKeys: { token() {}, me() {}, feeds() {}, notifications() {} },
  };
  let loggedIn = false;
  const { loginWithToken } = load('store/AuthProvider.tsx', {
    ...b.sources,
    react: { ...react, useEffect: (fn) => fn() },
    '@/api/api': {
      auth: api.auth,
    },
    '@/api/authCookie': {},
    '@/api/client': {
      configureApiClient: ({ token }) => {
        if (token) loggedIn = true;
      },
    },
    '@/api/config': {},
    '@/api/queryKeys': {
      v2exKeys: api.v2exKeys,
    },
    '@/api/web': {},
    '@tanstack/react-query': {
      useQueryClient: () => ({ setQueryData() {}, invalidateQueries() {} }),
    },
    '@/services/backgroundNotifications': {},
    '@/services/world/state': { closeWorld() {} },
    '@/utils/homeSnapshotCache': { clearHomeSnapshot: async () => {} },
    '@/utils/userListsSnapshotCache': { clearUserListsSnapshot: async () => {} },
  }).AuthProvider({});
  await tick();
  const set = b.keychain.setItemAsync;
  b.keychain.setItemAsync = async (k, v) => {
    if (k === TOKEN) throw Error('Keychain locked');
    await set(k, v);
  };
  assert.equal(await b.restoreToken('user:example', loginWithToken), false);
  assert.equal(loggedIn, false);
  assert.equal(b.secure.get(SAVED_TOKEN_ACCOUNTS), old);
  assert.equal(b.secure.has(TOKEN), false);
  b.keychain.setItemAsync = set;
  assert.equal(await b.restoreToken('user:example', loginWithToken), true);
  assert.equal(loggedIn, true);
  assert.equal(b.secure.get(TOKEN), 'dummyCloud');
});
test('Token 本身改变后拒绝过时决定，不能覆盖其他设备的新 Token', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, {}, user('dummyA'));
  await a.on('token');
  const b = await device(t, cloud, {}, user('dummyB'));
  await b.on('token');
  const old = b.status().conflictTag;
  cloud.protected.apiTokens = cloud.protected.apiTokens.replace('dummyA', 'dummyC');
  cloud.tag = 'changed';
  assert.ok(await b.resolveTokenConflict(old, 'local', async () => assert.fail()));
  assert.match(cloud.protected.apiTokens, /dummyC/);
  await b.synchronize();
  assert.notEqual(b.status().conflictTag, old);
});
test('删除云端后离线设备不能写回，账户变化不能跨账户上传', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, { [theme]: 'light' }),
    b = await device(t, cloud);
  await b.store.setPrefItem(theme, 'dark');
  await a.synchronize('delete');
  await b.synchronize();
  assert.equal(b.status().config.enabled, false);
  assert.deepEqual(JSON.parse(cloud.payload).fields, {});
  await b.on('enabled');
  cloud.owner = 'two';
  await b.store.setPrefItem(theme, 'light');
  const before = cloud.writes;
  await b.synchronize();
  assert.equal(b.status().config.enabled, false);
  assert.equal(cloud.writes, before);
});
test('重启后恢复待上传操作，保留其他账号的修改且不发送未开启的选项', async (t) => {
  const cloud = server(),
    a = await device(
      t,
      cloud,
      { v2ex_font_size: 'large', v2ex_moderation_v1: 'blocked' },
      user('dummy'),
    );
  await a.store.setPrefItem(theme, 'dark');
  cloud.offline = true;
  await a.synchronize();
  a.stop();
  assert.deepEqual(JSON.parse(a.raw.get(cfg)).pending, [theme]);
  const b = await device(t, cloud, Object.fromEntries(a.raw), undefined, false);
  cloud.offline = false;
  await b.synchronize();
  assert.equal(cloud.field(theme), 'dark');
  assert.doesNotMatch(cloud.payload, /blocked|dummy|large/);
  assert.deepEqual(cloud.protected, {});
});

test('列表摘要偏好随外观同步，关闭时也能覆盖另一台设备的选择', async (t) => {
  const cloud = server();
  const a = await device(t, cloud);
  const b = await device(t, cloud);
  const key = a.store.STORAGE_KEYS.SHOW_TOPIC_PREVIEW;
  for (const value of ['1', '0']) {
    b.refreshed.length = 0;
    await a.store.setPrefItem(key, value);
    await a.synchronize();
    await b.synchronize();
    assert.equal(cloud.field(key), value);
    assert.equal(b.raw.get(key), value);
    assert.deepEqual(b.refreshed, ['appearance']);
  }
});

test('下载落盘失败后重试，补发界面刷新且不反向覆盖远端', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, { [theme]: 'dark' }),
    b = await device(t, cloud);
  await a.store.setPrefItem(theme, 'light');
  await a.synchronize();
  b.refreshed.length = 0;
  const original = b.storage.multiSet;
  b.storage.multiSet = async () => {
    throw Error('mock disk full');
  };
  await b.synchronize();
  assert.ok(b.status().error);
  assert.equal(b.raw.get(theme), 'dark');
  b.storage.multiSet = original;
  await b.synchronize();
  assert.equal(b.raw.get(theme), 'light');
  assert.equal(cloud.field(theme), 'light');
  assert.deepEqual(b.refreshed, ['appearance']);
});
test('同步中切换账号，已上传的全局偏好仍确认，凭据和账号配置不串用', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, {}, user('dummyA'));
  await a.on('token');
  const b = await device(t, cloud, {}, user('dummyB'));
  await b.on('token');
  await b.store.setPrefItem(theme, 'dark');
  cloud.afterSave = async () => {
    cloud.afterSave = null;
    b.stop();
    const stop = b.startCloud('guest');
    t.after(stop);
    await tick();
  };
  await b.synchronize();
  assert.equal(b.status().config.base[theme][0], 'dark');
  assert.equal(b.status().conflictTag, '');
  assert.deepEqual(b.status().accounts, []);
  assert.match(cloud.protected.apiTokens, /dummyA/);
});
test('关闭期间本机写入有实际时间，云端清空只能删除旧搜索，重启后保留新搜索', async (t) => {
  const cloud = server(),
    a = await device(t, cloud),
    b = await device(t, cloud);
  const key = 'v2ex_search_history::guest';
  await a.on('search');
  await a.store.setPrefItem(key, '["old"]');
  await a.synchronize();
  await b.on('search');
  await b.configure('search', false);
  await a.store.setPrefItem(key, '[]');
  await a.synchronize();
  const cleared = JSON.parse(cloud.payload).fields[key].cleared;
  t.mock.method(Date, 'now', () => cleared + 100);
  await b.store.setPrefItem(key, '["new","old"]');
  b.stop();
  const c = await device(t, cloud, Object.fromEntries(b.raw), null, false);
  await c.on('search');
  assert.equal(cloud.field(key), '["new"]');
  assert.equal(c.raw.get(key), '["new"]');
});

test('静默推送触发拉取，完成后只确认一次，不触发重复上传', async (t) => {
  const cloud = server(),
    a = await device(t, cloud, { [theme]: 'light' });
  const acknowledgements = [];
  let push;
  Object.assign(cloud, {
    subscribeChanges: async () => true,
    pendingChange: async () => 0,
    addListener: (event, fn) => {
      assert.equal(event, 'onCloudChange');
      push = fn;
      return { remove() {} };
    },
    finishChange: async (id, changed) => acknowledgements.push([id, changed]),
  });
  const b = await device(t, cloud);
  await a.store.setPrefItem(theme, 'dark');
  await a.synchronize();
  const before = cloud.writes;
  push({ id: 7 });
  await b.synchronize();
  await b.synchronize();
  assert.equal(b.raw.get(theme), 'dark');
  assert.equal(cloud.writes, before);
  assert.deepEqual(acknowledgements, [[7, true]]);
});
test('旧历史遇到云端清空标记，可明确选择只保留云端', async (t) => {
  const cloud = server(),
    key = 'v2ex_search_history::guest',
    a = await device(t, cloud);
  await a.on('search');
  await a.store.setPrefItem(key, '[]');
  await a.synchronize();
  const b = await device(t, cloud, { [key]: '["old"]' });
  let prompted = false;
  b.rn.Alert.alert = (_, __, buttons) => {
    prompted = true;
    buttons[1].onPress();
  };
  await b.on('search');
  assert.ok(prompted);
  assert.equal(b.raw.get(key), '[]');
  assert.equal(cloud.field(key), '[]');
});
test('图床云端恢复正在写入时本机保存优先，写入失败不会虚报成功', async (t) => {
  const cloud = server(),
    d = await device(t, cloud);
  await d.on('imgur');
  cloud.setImgur('CloudOld');
  const provider = load('store/ImgurProvider.tsx', d.sources).ImgurProvider({});
  const entered = Promise.withResolvers(),
    release = Promise.withResolvers();
  d.keychain.setItemAsync = async (k, v) => {
    if (v === 'CloudOld') {
      entered.resolve();
      await release.promise;
    }
    d.secure.set(k, v);
  };
  const sync = d.synchronize();
  await entered.promise;
  const save = provider.setClientId('LocalNew');
  release.resolve();
  await Promise.all([save, sync]);
  await d.synchronize();
  assert.equal(d.secure.get(img), 'LocalNew');
  assert.match(cloud.protected.imgurID, /LocalNew/);
  d.keychain.setItemAsync = async () => {
    throw Error('mock locked');
  };
  await assert.rejects(provider.setClientId('FailTest'));
  await d.synchronize();
  assert.match(cloud.protected.imgurID, /LocalNew/);
});
test('iOS 配置声明 CloudKit、后台推送和原生事件订阅', () => {
  const json = (file) => JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8'));
  const { ios, plugins } = json('app.json').expo;
  assert.ok(ios.infoPlist.UIBackgroundModes.includes('remote-notification'));
  assert.ok(ios.entitlements['com.apple.developer.icloud-services'].includes('CloudKit'));
  assert.deepEqual(ios.entitlements['com.apple.developer.icloud-container-identifiers'], [
    'iCloud.com.lusitong.v2pal',
  ]);
  assert.ok(
    plugins.some(
      ([name, options]) =>
        name === 'expo-notifications' && options?.enableBackgroundRemoteNotifications,
    ),
  );
  const module = json('modules/v2pal-cloud/expo-module.config.json');
  assert.deepEqual(module.platforms, ['apple']);
  assert.ok(module.apple.appDelegateSubscribers.includes('CloudChangeSubscriber'));
});

test('发帖草稿在双设备间双向同步并支持清空，且按开关与 V2EX 账号隔离', async (t) => {
  const cloud = server();
  const draftKey = 'v2ex_create_topic_draft_v1::user:example';
  const guestDraftKey = 'v2ex_create_topic_draft_v1::guest';
  const a = await device(t, cloud, {}, user('tokenA'));
  const b = await device(t, cloud, {}, user('tokenB'));
  assert.equal(a.status().config.groups.draft, true);
  assert.equal(b.status().config.groups.draft, true);

  // 关闭草稿同步的设备（guest）不会上传草稿
  const c = await device(t, cloud);
  await c.configure('draft', false);
  await c.store.setScopedPrefItem(
    'v2ex_create_topic_draft_v1',
    'guest',
    '{"title":"GuestDraft","content":"local"}',
  );
  await c.synchronize();
  assert.equal(cloud.field(guestDraftKey), undefined);

  // 设备 A 编辑草稿，同步到设备 B 并触发 draft 刷新
  const draftPayload = JSON.stringify({
    title: '草稿标题',
    content: '草稿正文',
    node: { name: 'apple', title: 'Apple' },
  });
  await a.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', draftPayload);
  await a.synchronize();
  assert.equal(cloud.field(draftKey), draftPayload);

  b.refreshed.length = 0;
  await b.synchronize();
  assert.equal(b.raw.get(draftKey), draftPayload);
  assert.ok(b.refreshed.includes('draft'));

  // 设备 B 发布或放弃草稿（写入空字符串）后，同步清空设备 A
  await b.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', '');
  await b.synchronize();
  assert.equal(cloud.field(draftKey), '');

  a.refreshed.length = 0;
  await a.synchronize();
  assert.equal(a.raw.get(draftKey), '');
  assert.ok(a.refreshed.includes('draft'));
});

test('未开启草稿同步时写入保留时间戳不被云端旧空值覆盖，清空未同步草稿也不误删云端', async (t) => {
  const cloud = server();
  const key = 'v2ex_create_topic_draft_v1::user:example';
  const a = await device(t, cloud, {}, user('tokenA'));
  await a.on('draft');
  await a.store.setScopedPrefItem(
    'v2ex_create_topic_draft_v1',
    'user:example',
    '{"title":"Old","content":"body"}',
  );
  await a.synchronize();
  await a.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', '');
  await a.synchronize();
  const cloudAt = JSON.parse(cloud.payload).fields[key].at;

  // 设备 B 在未开启同步期间新建草稿，随后开启同步，不应被云端更早的空草稿覆盖
  t.mock.method(Date, 'now', () => cloudAt + 100);
  const b = await device(t, cloud, {}, user('tokenB'), false);
  const localDraft = JSON.stringify({ title: 'LocalNew', content: 'keep me' });
  await b.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', localDraft);
  await b.on('enabled');
  assert.equal(b.raw.get(key), localDraft);
  assert.equal(cloud.field(key), localDraft);

  // 设备 C 在未开启同步期间写过草稿后又清空，再开启同步不能把云端已有草稿清空
  const c = await device(t, cloud, {}, user('tokenC'), false);
  await c.store.setScopedPrefItem(
    'v2ex_create_topic_draft_v1',
    'user:example',
    '{"title":"Temp","content":"1"}',
  );
  await c.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', '');
  await c.on('enabled');
  assert.equal(cloud.field(key), localDraft);
  assert.equal(c.raw.get(key), localDraft);
});

test('升级前的无时间戳本地旧草稿首次合并不会被云端空草稿擦除', async (t) => {
  const cloud = server();
  const key = 'v2ex_create_topic_draft_v1::user:example';
  const a = await device(t, cloud, {}, user('tokenA'));
  await a.on('draft');
  await a.store.setScopedPrefItem(
    'v2ex_create_topic_draft_v1',
    'user:example',
    '{"title":"Temp","content":"x"}',
  );
  await a.synchronize();
  await a.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', '');
  await a.synchronize();
  assert.equal(cloud.field(key), '');

  const legacyDraft = JSON.stringify({ title: 'LegacyDraft', content: 'from old version' });
  const b = await device(t, cloud, { [key]: legacyDraft }, user('tokenB'), false);
  await b.on('enabled');
  assert.equal(b.raw.get(key), legacyDraft);
  assert.equal(cloud.field(key), legacyDraft);
});

test('已同步草稿在暂停期间被清空，重新开启后能同步清空云端草稿', async (t) => {
  const cloud = server();
  const key = 'v2ex_create_topic_draft_v1::user:example';
  const a = await device(t, cloud, {}, user('tokenA'));
  await a.on('draft');
  const draft = JSON.stringify({ title: 'Synced', content: 'hello' });
  await a.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', draft);
  await a.synchronize();
  assert.equal(cloud.field(key), draft);

  await a.configure('draft', false);
  await a.store.setScopedPrefItem('v2ex_create_topic_draft_v1', 'user:example', '');
  await a.on('draft');
  assert.equal(cloud.field(key), '');
  assert.equal(a.raw.get(key), '');
});

test('已上传图库默认开启同步，跨账号共享并双向合并，支持单删、批删与清空', async (t) => {
  const cloud = server();
  const galleryKey = 'v2ex_uploaded_images_v1';
  const a = await device(t, cloud, {}, user('tokenA'));
  assert.equal(a.status().config.groups.uploadedImages, true);

  const b = await device(t, cloud);
  assert.equal(b.status().config.groups.uploadedImages, true);

  const img1 = { url: 'https://i.imgur.com/One111.png', uploadedAt: 100 };
  const img2 = { url: 'https://i.imgur.com/Two222.png', uploadedAt: 200 };
  const img3 = { url: 'https://i.imgur.com/Three3.png', uploadedAt: 300 };

  await a.store.setPrefItem(galleryKey, JSON.stringify([img2, img1]));
  await a.synchronize();
  assert.equal(cloud.field(galleryKey), JSON.stringify([img2, img1]));

  // guest 账号（设备 B）能同步同一份已上传图库，并合入本地新图
  b.refreshed.length = 0;
  await b.synchronize();
  assert.deepEqual(JSON.parse(b.raw.get(galleryKey)), [img2, img1]);
  assert.ok(b.refreshed.includes('uploadedImages'));

  await b.store.setPrefItem(galleryKey, JSON.stringify([img3, img2, img1]));
  await b.synchronize();

  // 设备 A 离线删除 img1，再同步后 img1 从云端和设备 B 移除，但不误删 img3
  await a.store.setPrefItem(galleryKey, JSON.stringify([img2]), img1.url);
  await a.synchronize();
  assert.deepEqual(JSON.parse(cloud.field(galleryKey)), [img3, img2]);
  await b.synchronize();
  assert.deepEqual(JSON.parse(b.raw.get(galleryKey)), [img3, img2]);

  // 批量删除 img2 和 img3
  await b.store.setPrefItem(galleryKey, JSON.stringify([]), [img2.url, img3.url]);
  await b.synchronize();
  assert.deepEqual(JSON.parse(cloud.field(galleryKey)), []);

  // 再次上传后清空图库，清空状态会同步到另一台设备
  const img4 = { url: 'https://i.imgur.com/Four44.png', uploadedAt: 500 };
  await a.store.setPrefItem(galleryKey, JSON.stringify([img4]));
  await a.synchronize();
  await b.synchronize();
  assert.deepEqual(JSON.parse(b.raw.get(galleryKey)), [img4]);

  await a.store.setPrefItem(galleryKey, JSON.stringify([]));
  await a.synchronize();
  await b.synchronize();
  assert.deepEqual(JSON.parse(b.raw.get(galleryKey)), []);

  // 从未开启同步的设备 C 本地清空，随后开启同步不会误删云端已有图库
  await a.store.setPrefItem(galleryKey, JSON.stringify([img4]));
  await a.synchronize();
  const c = await device(t, cloud, {}, user('tokenC'), false);
  await c.store.setPrefItem(galleryKey, JSON.stringify([]));
  await c.on('enabled');
  assert.deepEqual(JSON.parse(c.raw.get(galleryKey)), [img4]);
  assert.deepEqual(JSON.parse(cloud.field(galleryKey)), [img4]);
});

test('已登录账号默认包含关注标签，一端移除关注且另一端新增节点后合并保持移除', async (t) => {
  const cloud = server();
  const userTabsKey = 'v2ex_home_tabs::user:example';
  const defaultTabs = load('api/config.ts').getDefaultHomeTabs('user:example');
  const a = await device(t, cloud, {}, user('tokenA'));
  const b = await device(t, cloud, {}, user('tokenB'));

  // 设备 A 从未自定义过的默认列表出发，手动移除「关注」
  const withoutFollowing = defaultTabs.filter((tab) => tab.key !== 'tab:members');
  await a.store.saveHomeTabs('user:example', JSON.stringify(withoutFollowing), 'tab:all');
  await a.synchronize();

  // 设备 B 在同一默认基线（含「关注」）上新增节点 python，再同步
  const withPython = [
    ...defaultTabs,
    { key: 'node:python', label: 'Python', type: 'node', nodeName: 'python' },
  ];
  await b.store.saveHomeTabs('user:example', JSON.stringify(withPython), 'tab:all');
  await b.synchronize();
  await a.synchronize();

  const mergedA = JSON.parse(a.raw.get(userTabsKey)).map((tab) => tab.key);
  const mergedB = JSON.parse(b.raw.get(userTabsKey)).map((tab) => tab.key);
  assert.equal(mergedA.includes('tab:members'), false);
  assert.equal(mergedA.includes('node:python'), true);
  assert.deepEqual(mergedA, mergedB);
});
