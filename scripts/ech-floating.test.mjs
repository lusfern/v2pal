import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';

import {
  computeFloatingMenuPlacement,
  computeFloatingSnapBounds,
  computeFloatingSnapTarget,
  DEFAULT_FLOATING_ANCHOR,
  DEFAULT_FLOATING_SIZE,
  FLOATING_PILL_METRICS,
  formatFloatingPillLabel,
  isModalPathForEchFloating,
  parseFloatingAnchor,
  parseFloatingSize,
  resolveFloatingPosition,
  serializeFloatingAnchor,
  shouldHideEchFloatingForPath,
} from '../src/services/ech/floatingState.ts';

test('shouldHideEchFloatingForPath hides on viewer and editor while keeping ECH settings visible', () => {
  for (const hidden of ['/image-viewer', '/image-viewer/', '/photo-editor']) {
    assert.equal(shouldHideEchFloatingForPath(hidden), true, `expected ${hidden} to be hidden`);
  }

  for (const visible of [
    '/',
    '/t/123456',
    '/settings',
    '/settings/ech',
    '/settings/ech/',
    '/appearance',
    '/me',
    '',
    null,
    undefined,
  ]) {
    assert.equal(shouldHideEchFloatingForPath(visible), false, `expected ${String(visible)} visible`);
  }
});

test('isModalPathForEchFloating detects native modal routes for iOS overlay re-elevation', () => {
  for (const modalPath of ['/settings/ech', '/settings/ech/', '/create-topic', '/web-signin']) {
    assert.equal(isModalPathForEchFloating(modalPath), true, `expected ${modalPath} to be modal`);
  }
  for (const normalPath of ['/', '/t/123456', '/settings', '/me', null, undefined]) {
    assert.equal(
      isModalPathForEchFloating(normalPath),
      false,
      `expected ${String(normalPath)} non-modal`,
    );
  }
});

test('floating pill defaults to right edge and adapts cleanly across rotation and Duo resize', () => {
  const portraitBounds = computeFloatingSnapBounds({
    width: 393,
    height: 852,
    insets: { top: 59, right: 0, bottom: 34, left: 0 },
    pillWidth: 80,
    pillHeight: 34,
  });

  const portraitPos = resolveFloatingPosition(DEFAULT_FLOATING_ANCHOR, portraitBounds);
  assert.equal(portraitPos.x, 393 - 10 - 80);
  assert.ok(portraitPos.y >= portraitBounds.minY && portraitPos.y <= portraitBounds.maxY);

  // Rotate to landscape / expand to iPhone Duo split-screen
  const duoBounds = computeFloatingSnapBounds({
    width: 820,
    height: 620,
    insets: { top: 24, right: 20, bottom: 20, left: 20 },
    pillWidth: 80,
    pillHeight: 34,
  });

  const duoPos = resolveFloatingPosition(DEFAULT_FLOATING_ANCHOR, duoBounds);
  assert.equal(duoPos.x, 820 - 20 - 10 - 80);
  assert.ok(duoPos.y >= duoBounds.minY && duoPos.y <= duoBounds.maxY);
});

test('computeFloatingSnapTarget snaps to left or right edge with fling velocity and clamps Y', () => {
  const bounds = computeFloatingSnapBounds({
    width: 400,
    height: 800,
    insets: { top: 50, right: 0, bottom: 34, left: 0 },
    pillWidth: 80,
    pillHeight: 34,
  });

  // Near left side -> snaps left and clamps Y above minY
  const leftSnap = computeFloatingSnapTarget({
    currentX: 40,
    currentY: 10,
    velocityX: 0,
    bounds,
  });
  assert.equal(leftSnap.anchor.edge, 'left');
  assert.equal(leftSnap.x, bounds.leftX);
  assert.equal(leftSnap.y, bounds.minY);
  assert.equal(leftSnap.anchor.yRatio, 0);

  // Near center but strong rightward fling -> snaps right and clamps Y below maxY
  const flingRight = computeFloatingSnapTarget({
    currentX: 140,
    currentY: 999,
    velocityX: 1200,
    bounds,
  });
  assert.equal(flingRight.anchor.edge, 'right');
  assert.equal(flingRight.x, bounds.rightX);
  assert.equal(flingRight.y, bounds.maxY);
  assert.equal(flingRight.anchor.yRatio, 1);
});

test('computeFloatingMenuPlacement keeps popup inside safe area for both edges and top/bottom', () => {
  const insets = { top: 59, right: 0, bottom: 34, left: 0 };

  // Bottom-right pill -> opens above and aligns to right edge
  const bottomRight = computeFloatingMenuPlacement({
    pillX: 303,
    pillY: 700,
    pillWidth: 80,
    pillHeight: 34,
    edge: 'right',
    menuWidth: 236,
    menuHeight: 260,
    screenWidth: 393,
    screenHeight: 852,
    insets,
  });
  assert.ok(bottomRight.top < 700);
  assert.ok(bottomRight.left >= 12 && bottomRight.left + 236 <= 393 - 12);

  // Top-left pill -> opens below and aligns to left edge
  const topLeft = computeFloatingMenuPlacement({
    pillX: 10,
    pillY: 75,
    pillWidth: 80,
    pillHeight: 34,
    edge: 'left',
    menuWidth: 236,
    menuHeight: 260,
    screenWidth: 393,
    screenHeight: 852,
    insets,
  });
  assert.ok(topLeft.top >= 75 + 34);
  assert.equal(topLeft.left, 12);
});

test('formatFloatingPillLabel shows rounded latency without ms or empty string when unknown', () => {
  assert.equal(formatFloatingPillLabel(null), '');
  assert.equal(formatFloatingPillLabel({}), '');
  assert.equal(formatFloatingPillLabel({ ip: '172.64.229.173', latency: 41.6 }), '42');
});

test('serializeFloatingAnchor and parseFloatingAnchor roundtrip, clamp, and reject invalid input', () => {
  const encoded = serializeFloatingAnchor({ edge: 'left', yRatio: 0.35 });
  assert.deepEqual(parseFloatingAnchor(encoded), { edge: 'left', yRatio: 0.35 });
  assert.deepEqual(parseFloatingAnchor(serializeFloatingAnchor({ edge: 'right', yRatio: 1.8 })), {
    edge: 'right',
    yRatio: 1,
  });
  assert.equal(parseFloatingAnchor(null), null);
  assert.equal(parseFloatingAnchor('{bad'), null);
  assert.equal(parseFloatingAnchor(JSON.stringify({ edge: 'top', yRatio: 0.5 })), null);
  assert.equal(parseFloatingAnchor(JSON.stringify({ edge: 'left', yRatio: 'nan' })), null);
});

test('parseFloatingSize and FLOATING_PILL_METRICS map small/medium/large with medium fallback', () => {
  assert.equal(parseFloatingSize('small'), 'small');
  assert.equal(parseFloatingSize('medium'), 'medium');
  assert.equal(parseFloatingSize('large'), 'large');
  assert.equal(parseFloatingSize(null), DEFAULT_FLOATING_SIZE);
  assert.equal(parseFloatingSize('huge'), DEFAULT_FLOATING_SIZE);
  assert.ok(FLOATING_PILL_METRICS.small.diameter < FLOATING_PILL_METRICS.medium.diameter);
  assert.ok(FLOATING_PILL_METRICS.medium.diameter < FLOATING_PILL_METRICS.large.diameter);
});

test('transport.native persists floating toggle and anchor across cold start and broadcasts updates', async () => {
  const store = new Map([
    ['v2ex_ech_floating_widget_enabled_v1', '1'],
    ['v2ex_ech_floating_widget_anchor_v1', JSON.stringify({ edge: 'left', yRatio: 0.25 })],
    ['v2ex_ech_floating_widget_size_v1', 'large'],
    ['v2ex_ech_use_custom_routes_v1', '1'],
    ['v2ex_ech_routes_url_v1', 'https://custom.example.com/v1/routes'],
  ]);
  let nativeEnabled = true;
  let nativeFeedUrl = '';
  const nativeStub = {
    enabled: () => nativeEnabled,
    setEnabled: (value) => {
      nativeEnabled = value;
    },
    getFeedUrl: () => nativeFeedUrl,
    setFeedUrl: (url) => {
      nativeFeedUrl = url;
    },
    status: async () => ({
      ip: '172.64.229.173',
      latency: 36,
      nodes: [{ ip: '172.64.229.173', latency: 36 }],
    }),
    selectNode: async (ip) => ({
      ip: ip || '172.64.229.173',
      latency: 28,
      manual: Boolean(ip),
      nodes: [{ ip: '172.64.229.173', latency: 28 }],
    }),
    request: async () => ({ status: 200, url: '', headers: {}, data: '' }),
    cancel: () => {},
  };

  globalThis.__echFloatingStub = nativeStub;
  globalThis.__echFloatingStore = store;

  const hooks = registerHooks({
    resolve(name, _context, next) {
      if (name === 'expo') {
        return {
          shortCircuit: true,
          url:
            'data:text/javascript,' +
            encodeURIComponent(
              'export const requireOptionalNativeModule = n => n === "V2PalEch" ? globalThis.__echFloatingStub : null',
            ),
        };
      }
      if (name === 'react-native') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,export const Platform={OS:"ios",Version:"17.0"}',
        };
      }
      if (name === '@/store/storage') {
        return {
          shortCircuit: true,
          url:
            'data:text/javascript,' +
            encodeURIComponent(
              'export const STORAGE_KEYS={ECH_FLOATING_WIDGET_ENABLED:"v2ex_ech_floating_widget_enabled_v1",ECH_FLOATING_WIDGET_ANCHOR:"v2ex_ech_floating_widget_anchor_v1",ECH_FLOATING_WIDGET_SIZE:"v2ex_ech_floating_widget_size_v1",ECH_USE_CUSTOM_ROUTES:"v2ex_ech_use_custom_routes_v1",ECH_ROUTES_URL:"v2ex_ech_routes_url_v1"};' +
                'export async function getPrefItems(keys){return new Map(keys.map(k=>[k,globalThis.__echFloatingStore.get(k) ?? null]));}' +
                'export async function setPrefItem(k,v){globalThis.__echFloatingStore.set(k,v);}',
            ),
        };
      }
      if (name.startsWith('@/')) {
        return {
          shortCircuit: true,
          url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
        };
      }
      if (name === './request' || name === './floatingState') {
        return {
          shortCircuit: true,
          url: new URL('../src/services/ech/' + name.slice(2) + '.ts', import.meta.url).href,
        };
      }
      return next(name, _context);
    },
  });

  try {
    const mod = await import('../src/services/ech/transport.native.ts?floatingtest');
    let notifications = 0;
    const unsub = mod.subscribeEchState(() => {
      notifications++;
    });

    assert.equal(mod.getEchFloatingEnabled(), false);
    assert.equal(await mod.hydrateEchFloatingEnabled(), true);
    assert.equal(mod.getEchFloatingEnabled(), true);
    assert.deepEqual(mod.getEchFloatingAnchor(), { edge: 'left', yRatio: 0.25 });
    assert.equal(mod.getEchFloatingSize(), 'large');
    assert.equal(mod.getEchUseCustomRoutes(), true);
    assert.equal(mod.getEchCustomRoutesUrl(), 'https://custom.example.com/v1/routes');
    assert.equal(nativeFeedUrl, 'https://custom.example.com/v1/routes');
    assert.ok(notifications >= 1);

    await mod.setEchCustomRoutesUrl('https://mirror.example.com/routes');
    assert.equal(mod.getEchCustomRoutesUrl(), 'https://mirror.example.com/routes');
    assert.equal(nativeFeedUrl, 'https://mirror.example.com/routes');
    assert.equal(store.get('v2ex_ech_routes_url_v1'), 'https://mirror.example.com/routes');

    await mod.setEchUseCustomRoutes(false);
    assert.equal(mod.getEchUseCustomRoutes(), false);
    assert.equal(store.get('v2ex_ech_use_custom_routes_v1'), '0');
    // Saved custom URL stays intact when switching back to default source.
    assert.equal(mod.getEchCustomRoutesUrl(), 'https://mirror.example.com/routes');
    assert.equal(nativeFeedUrl, mod.BUILT_IN_ECH_ROUTES_URL);

    await mod.setEchUseCustomRoutes(true);
    assert.equal(nativeFeedUrl, 'https://mirror.example.com/routes');

    await mod.setEchFloatingAnchor({ edge: 'right', yRatio: 0.6 });
    assert.deepEqual(mod.getEchFloatingAnchor(), { edge: 'right', yRatio: 0.6 });
    assert.deepEqual(
      JSON.parse(store.get('v2ex_ech_floating_widget_anchor_v1')),
      { edge: 'right', yRatio: 0.6 },
    );

    await mod.setEchFloatingSize('small');
    assert.equal(mod.getEchFloatingSize(), 'small');
    assert.equal(store.get('v2ex_ech_floating_widget_size_v1'), 'small');

    await mod.echStatus('read');
    assert.equal(mod.getLastKnownEchNode()?.latency, 36);

    await mod.selectNode('172.64.229.173');
    assert.equal(mod.getLastKnownEchNode()?.manual, true);
    assert.equal(mod.getLastKnownEchNode()?.latency, 28);

    await mod.setEchFloatingEnabled(false);
    assert.equal(mod.getEchFloatingEnabled(), false);
    assert.equal(store.get('v2ex_ech_floating_widget_enabled_v1'), '0');

    mod.setEchEnabled(false);
    assert.equal(mod.getLastKnownEchNode(), null);
    unsub();
  } finally {
    hooks.deregister();
    delete globalThis.__echFloatingStub;
    delete globalThis.__echFloatingStore;
  }
});

test('transport.native enables floating widget by default when preference is unset and respects explicit off', async () => {
  const store = new Map();
  let nativeEnabled = false;
  const nativeStub = {
    enabled: () => nativeEnabled,
    setEnabled: (value) => {
      nativeEnabled = value;
    },
    getFeedUrl: () => '',
    setFeedUrl: () => {},
    status: async () => ({ ip: '172.64.229.173', latency: 30, nodes: [] }),
    selectNode: async () => ({ ip: '172.64.229.173', latency: 30, nodes: [] }),
    request: async () => ({ status: 200, url: '', headers: {}, data: '' }),
    cancel: () => {},
  };

  globalThis.__echFloatingDefaultStub = nativeStub;
  globalThis.__echFloatingDefaultStore = store;

  const hooks = registerHooks({
    resolve(name, _context, next) {
      if (name === 'expo') {
        return {
          shortCircuit: true,
          url:
            'data:text/javascript,' +
            encodeURIComponent(
              'export const requireOptionalNativeModule = n => n === "V2PalEch" ? globalThis.__echFloatingDefaultStub : null',
            ),
        };
      }
      if (name === 'react-native') {
        return {
          shortCircuit: true,
          url: 'data:text/javascript,export const Platform={OS:"ios",Version:"17.0"}',
        };
      }
      if (name === '@/store/storage') {
        return {
          shortCircuit: true,
          url:
            'data:text/javascript,' +
            encodeURIComponent(
              'export const STORAGE_KEYS={ECH_FLOATING_WIDGET_ENABLED:"v2ex_ech_floating_widget_enabled_v1",ECH_FLOATING_WIDGET_ANCHOR:"v2ex_ech_floating_widget_anchor_v1",ECH_FLOATING_WIDGET_SIZE:"v2ex_ech_floating_widget_size_v1",ECH_USE_CUSTOM_ROUTES:"v2ex_ech_use_custom_routes_v1",ECH_ROUTES_URL:"v2ex_ech_routes_url_v1"};' +
                'export async function getPrefItems(keys){return new Map(keys.map(k=>[k,globalThis.__echFloatingDefaultStore.get(k) ?? null]));}' +
                'export async function setPrefItem(k,v){globalThis.__echFloatingDefaultStore.set(k,v);}',
            ),
        };
      }
      if (name.startsWith('@/')) {
        return {
          shortCircuit: true,
          url: new URL('../src/' + name.slice(2) + '.ts', import.meta.url).href,
        };
      }
      if (name === './request' || name === './floatingState') {
        return {
          shortCircuit: true,
          url: new URL('../src/services/ech/' + name.slice(2) + '.ts', import.meta.url).href,
        };
      }
      return next(name, _context);
    },
  });

  try {
    const mod = await import('../src/services/ech/transport.native.ts?floatingdefault');
    // Fresh user with ECH off -> floating widget stays off (zero overhead).
    assert.equal(await mod.hydrateEchFloatingEnabled(), false);
    assert.equal(mod.getEchFloatingEnabled(), false);

    // Enabling ECH for the first time automatically turns on the floating widget and persists it.
    mod.setEchEnabled(true);
    assert.equal(mod.getEchFloatingEnabled(), true);
    assert.equal(store.get('v2ex_ech_floating_widget_enabled_v1'), '1');

    // Turning ECH off keeps the floating widget enabled so users can quickly re-enable from it.
    mod.setEchEnabled(false);
    assert.equal(mod.getEchFloatingEnabled(), true);

    // Explicitly turning the floating widget off is persisted and respected across future ECH toggles.
    await mod.setEchFloatingEnabled(false);
    assert.equal(mod.getEchFloatingEnabled(), false);
    assert.equal(store.get('v2ex_ech_floating_widget_enabled_v1'), '0');

    mod.setEchEnabled(true);
    assert.equal(mod.getEchFloatingEnabled(), false);
  } finally {
    hooks.deregister();
    delete globalThis.__echFloatingDefaultStub;
    delete globalThis.__echFloatingDefaultStore;
  }
});
