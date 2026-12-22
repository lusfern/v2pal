import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';

import { parseV2exInternalLink } from '../src/components/rich-content/v2exLink.ts';
import {
  buildWorldBootstrapScript,
  buildWorldPauseScript,
  closeWorld,
  getWorldFloatingAnchor,
  getWorldKeepAudioWhenMinimized,
  getWorldMode,
  minimizeWorld,
  openWorld,
  resetWorldStateForTests,
  setWorldFloatingAnchor,
  shouldPauseWorldAudio,
  shouldPauseWorldRender,
  subscribeWorldMode,
  WORLD_PAUSE_BOOTSTRAP_JS,
  WORLD_URL,
} from '../src/services/world/state.ts';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function readRepoFile(relativePath) {
  return readFileSync(path.join(REPO_ROOT, relativePath), 'utf8');
}

test('world icon asset exists at assets/images/world.webp', () => {
  assert.equal(existsSync(path.join(REPO_ROOT, 'assets/images/world.webp')), true);
});

test('world state machine transitions cleanly and deduplicates no-op notifications', () => {
  resetWorldStateForTests();
  const seen = [];
  const unsubscribe = subscribeWorldMode(() => {
    seen.push(getWorldMode());
  });

  assert.equal(getWorldMode(), 'closed');

  // minimize from closed is a no-op
  minimizeWorld();
  assert.equal(getWorldMode(), 'closed');
  assert.deepEqual(seen, []);

  // open -> expanded
  openWorld();
  assert.equal(getWorldMode(), 'expanded');
  openWorld(); // deduped
  assert.deepEqual(seen, ['expanded']);

  // minimize -> minimized (keep audio choice)
  minimizeWorld(false);
  assert.equal(getWorldMode(), 'minimized');
  assert.equal(getWorldKeepAudioWhenMinimized(), false);
  minimizeWorld(true); // deduped
  assert.deepEqual(seen, ['expanded', 'minimized']);

  // reopen from minimized -> expanded (keep-alive resume)
  openWorld();
  assert.equal(getWorldMode(), 'expanded');
  minimizeWorld(true);
  assert.equal(getWorldMode(), 'minimized');
  assert.equal(getWorldKeepAudioWhenMinimized(), true);
  openWorld();

  // close -> closed (unmount WebView)
  closeWorld();
  assert.equal(getWorldMode(), 'closed');
  assert.equal(getWorldKeepAudioWhenMinimized(), true);
  closeWorld(); // deduped
  assert.deepEqual(seen, ['expanded', 'minimized', 'expanded', 'minimized', 'expanded', 'closed']);

  unsubscribe();
  openWorld();
  assert.deepEqual(seen, ['expanded', 'minimized', 'expanded', 'minimized', 'expanded', 'closed']);
  resetWorldStateForTests();
});

test('shouldPauseWorldRender, shouldPauseWorldAudio, and buildWorldPauseScript handle mode and appState boundaries', () => {
  assert.equal(WORLD_URL, 'https://edge.v2ex.com/world/');
  assert.equal(shouldPauseWorldRender('expanded', 'active'), false);
  assert.equal(shouldPauseWorldRender('minimized', 'active'), true);
  assert.equal(shouldPauseWorldRender('closed', 'active'), true);
  assert.equal(shouldPauseWorldRender('expanded', 'background'), true);
  assert.equal(shouldPauseWorldRender('expanded', 'inactive'), true);

  // App 内挂机看帖时支持选择是否继续听声音
  assert.equal(shouldPauseWorldAudio('expanded', 'active', true), false);
  assert.equal(shouldPauseWorldAudio('expanded', 'active', false), false);
  assert.equal(shouldPauseWorldAudio('minimized', 'active', true), false);
  assert.equal(shouldPauseWorldAudio('minimized', 'active', false), true);
  assert.equal(shouldPauseWorldAudio('closed', 'active', true), true);
  assert.equal(shouldPauseWorldAudio('expanded', 'background', true), true);
  assert.equal(shouldPauseWorldAudio('minimized', 'background', true), true);
  assert.equal(shouldPauseWorldAudio('minimized', 'inactive', true), true);

  assert.match(buildWorldPauseScript(true, false), /__v2palWorldSetPaused\(true, false\)/);
  assert.match(buildWorldPauseScript(true, true), /__v2palWorldSetPaused\(true, true\)/);
  assert.match(buildWorldPauseScript(false), /__v2palWorldSetPaused\(false, false\)/);
  assert.match(WORLD_PAUSE_BOOTSTRAP_JS, /requestAnimationFrame/);
  assert.match(WORLD_PAUSE_BOOTSTRAP_JS, /cancelAnimationFrame/);
  assert.match(WORLD_PAUSE_BOOTSTRAP_JS, /__v2palWorldInstalled/);
});

test('drawer registers V2EX World entry with world.webp icon above App 讨论 using openWorld', () => {
  const source = readRepoFile('src/components/AppDrawerContent.tsx');

  assert.match(source, /const WORLD_ICON = require\('@\/assets\/images\/world\.webp'\);/);
  assert.match(
    source,
    /<DrawerMenuRow\s+iconSource=\{WORLD_ICON\}\s+label="V2EX World"[\s\S]*?onPress=\{\(\) => closeAndRun\(openWorld\)\}\s*\/>\s*<DrawerMenuRow\s+icon="chatbubbles-outline"\s+label="App 讨论"/,
  );
  assert.match(source, /worldMode === 'minimized'/);
  assert.match(source, /iconSource\?: React\.ComponentProps<typeof Image>\['source'\];/);
});

test('root layout mounts global WorldHost and removes replaced /world route', () => {
  const source = readRepoFile('src/app/_layout.tsx');

  assert.match(source, /<WorldHost \/>/);
  assert.doesNotMatch(source, /<Stack\.Screen\s+name="world"/);
  assert.equal(existsSync(path.join(REPO_ROOT, 'src/app/world.tsx')), false);
});

test('WorldHost keeps WebView mounted when minimized without display:none and pauses rendering', () => {
  const source = readRepoFile('src/components/WorldHost.tsx');

  assert.match(source, /if \(mode === 'closed'\) return null;/);
  assert.match(source, /injectedJavaScriptBeforeContentLoaded=\{WORLD_BOOTSTRAP_JS\}/);
  assert.match(source, /buildWorldBootstrapScript\(\{\s*blockMicrophone:\s*Platform\.OS !== 'web',?\s*\}\)/);
  assert.match(source, /mic-unavailable/);
  assert.match(source, /sharedCookiesEnabled/);
  assert.match(source, /thirdPartyCookiesEnabled/);
  assert.match(source, /cacheMode="LOAD_DEFAULT"/);
  assert.match(source, /androidLayerType="hardware"/);
  assert.match(source, /const WorldProgressBar = React\.forwardRef/);
  assert.match(source, /AppState\.addEventListener\('change'/);
  assert.match(source, /opacity:\s*isExpanded \? 1 : 0/);
  assert.match(source, /pointerEvents=\{isExpanded \? 'auto' : 'none'\}/);
  assert.doesNotMatch(source, /display:\s*['"]none['"]/, 'must not collapse WebView framebuffer to 0x0');
  assert.match(source, /onContentProcessDidTerminate=/);
  assert.match(source, /onRenderProcessGone=/);
  assert.match(source, /BackHandler\.addEventListener\('hardwareBackPress'/);
  assert.match(source, /minimizeWorld\(\)/);
  assert.match(source, /Alert\.alert\('挂机模式'/);
  assert.match(source, /静音挂机/);
  assert.match(source, /继续听声音/);
  assert.match(source, /Alert\.alert\(\s*'关闭 V2EX World？'/);
  assert.match(source, /左侧「挂机」/);
  assert.match(source, /onPress:\s*closeWorld/);
  assert.match(source, /Platform\.OS === 'web'/);
  assert.match(source, /Linking\.openURL\(safeUrl\)/);
  assert.match(source, /normalizeSafeExternalUrl\(currentUrlRef\.current\)/);
  assert.doesNotMatch(source, /onHttpError=/, 'subresource 404s must not break the game view');
});

test('world floating anchor clamps yRatio and WorldFloatingPill supports drag-and-snap', () => {
  resetWorldStateForTests();
  assert.deepEqual(getWorldFloatingAnchor(), { edge: 'right', yRatio: 0.84 });

  setWorldFloatingAnchor({ edge: 'left', yRatio: -0.5 });
  assert.deepEqual(getWorldFloatingAnchor(), { edge: 'left', yRatio: 0 });

  setWorldFloatingAnchor({ edge: 'right', yRatio: 2.5 });
  assert.deepEqual(getWorldFloatingAnchor(), { edge: 'right', yRatio: 1 });

  setWorldFloatingAnchor({ edge: 'left', yRatio: 0.42 });
  assert.deepEqual(getWorldFloatingAnchor(), { edge: 'left', yRatio: 0.42 });
  resetWorldStateForTests();

  const source = readRepoFile('src/components/WorldHost.tsx');
  assert.match(source, /function WorldFloatingPill\(/);
  assert.match(source, /computeFloatingSnapBounds/);
  assert.match(source, /resolveFloatingPosition/);
  assert.match(source, /Gesture\.Pan\(\)/);
  assert.match(source, /Gesture\.Exclusive\(pan, tap\)/);
  assert.match(source, /setWorldFloatingAnchor/);
});

test('WORLD_PAUSE_BOOTSTRAP_JS suspends/resumes AudioContext including iOS interrupted state and queues rAF', () => {
  const windowListeners = new Map();
  const docListeners = new Map();
  const rafQueue = [];

  class FakeAudioContext {
    constructor(options) {
      this.options = options;
      this.state = 'running';
      this.suspendCalls = 0;
      this.resumeCalls = 0;
    }
    suspend() {
      this.suspendCalls += 1;
      this.state = 'suspended';
      return Promise.resolve();
    }
    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
  }

  const fakeWindow = {
    AudioContext: FakeAudioContext,
    webkitAudioContext: FakeAudioContext,
    requestAnimationFrame(cb) {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame() {},
    addEventListener(type, fn) {
      windowListeners.set(type, fn);
    },
  };

  const fakeDocument = {
    visibilityState: 'visible',
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      docListeners.set(type, fn);
    },
  };

  const context = vm.createContext({
    window: fakeWindow,
    document: fakeDocument,
    Map,
    Array,
    Boolean,
    Object,
  });

  vm.runInContext(WORLD_PAUSE_BOOTSTRAP_JS, context);

  const ctx = new fakeWindow.AudioContext({ sampleRate: 48000 });
  assert.equal(ctx instanceof FakeAudioContext, true);
  assert.deepEqual(ctx.options, { sampleRate: 48000 });

  // Background pause suspends AudioContext and queues rAF
  fakeWindow.__v2palWorldSetPaused(true);
  assert.equal(ctx.state, 'suspended');
  assert.equal(ctx.suspendCalls, 1);

  let rafRan = false;
  fakeWindow.requestAnimationFrame(() => {
    rafRan = true;
  });
  assert.equal(rafQueue.length, 0);

  // Simulate iOS WKWebView marking AudioContext as 'interrupted' on return
  ctx.state = 'interrupted';
  fakeWindow.__v2palWorldSetPaused(false);
  assert.equal(ctx.state, 'running');
  assert.equal(ctx.resumeCalls, 1);
  assert.equal(rafQueue.length, 1);
  rafQueue[0](16);
  assert.equal(rafRan, true);

  // Even when paused is already false, OS interruption resumes via repeated setPaused(false)
  ctx.state = 'interrupted';
  fakeWindow.__v2palWorldSetPaused(false);
  assert.equal(ctx.resumeCalls, 2);

  // Gesture fallback resumes suspended AudioContext
  ctx.state = 'suspended';
  windowListeners.get('touchend')();
  assert.equal(ctx.resumeCalls, 3);

  // visibilitychange fallback resumes interrupted AudioContext
  ctx.state = 'interrupted';
  docListeners.get('visibilitychange')();
  assert.equal(ctx.resumeCalls, 4);

  // Closed AudioContext must never be resumed
  ctx.state = 'closed';
  windowListeners.get('pointerdown')();
  assert.equal(ctx.resumeCalls, 4);
});

test('WORLD_PAUSE_BOOTSTRAP_JS pauses only rAF while keeping audio running in minimized mode', () => {
  const rafQueue = [];

  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.suspendCalls = 0;
      this.resumeCalls = 0;
    }
    suspend() {
      this.suspendCalls += 1;
      this.state = 'suspended';
      return Promise.resolve();
    }
    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
  }

  const fakeWindow = {
    AudioContext: FakeAudioContext,
    requestAnimationFrame(cb) {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    cancelAnimationFrame() {},
    addEventListener() {},
  };

  const fakeDocument = {
    visibilityState: 'visible',
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
  };

  const context = vm.createContext({
    window: fakeWindow,
    document: fakeDocument,
    Map,
    Array,
    Boolean,
    Object,
  });

  vm.runInContext(WORLD_PAUSE_BOOTSTRAP_JS, context);

  const ctx = new fakeWindow.AudioContext();
  // Minimized while app is active: renderPaused=true, audioPaused=false
  fakeWindow.__v2palWorldSetPaused(true, false);
  assert.equal(ctx.state, 'running');
  assert.equal(ctx.suspendCalls, 0);

  let rafRan = false;
  fakeWindow.requestAnimationFrame(() => {
    rafRan = true;
  });
  assert.equal(rafQueue.length, 0);

  // Expand back: rAF flushes without interrupting audio
  fakeWindow.__v2palWorldSetPaused(false, false);
  assert.equal(rafQueue.length, 1);
  rafQueue[0](16);
  assert.equal(rafRan, true);
  assert.equal(ctx.suspendCalls, 0);
});

test('WORLD_PAUSE_BOOTSTRAP_JS fades master GainNode before delayed suspend and cancels on quick resume', () => {
  const scheduled = [];
  const cleared = [];
  const rampCalls = [];
  const connectLog = [];

  class FakeAudioNode {
    connect(target) {
      connectLog.push({ from: this, to: target });
      return target;
    }
  }

  class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.currentTime = 1.0;
      this.destination = { context: this, kind: 'destination' };
      this.suspendCalls = 0;
      this.resumeCalls = 0;
    }
    createGain() {
      const node = new FakeAudioNode();
      node.kind = 'gain';
      node.gain = {
        value: 1,
        cancelScheduledValues() {},
        setValueAtTime(val, t) {
          rampCalls.push(['set', val, t]);
        },
        linearRampToValueAtTime(val, t) {
          rampCalls.push(['ramp', val, t]);
          this.value = val;
        },
      };
      return node;
    }
    suspend() {
      this.suspendCalls += 1;
      this.state = 'suspended';
      return Promise.resolve();
    }
    resume() {
      this.resumeCalls += 1;
      this.state = 'running';
      return Promise.resolve();
    }
  }

  const fakeWindow = {
    AudioNode: FakeAudioNode,
    AudioContext: FakeAudioContext,
    webkitAudioContext: FakeAudioContext,
    requestAnimationFrame() {
      return 1;
    },
    cancelAnimationFrame() {},
    addEventListener() {},
  };

  const mediaEl = {
    paused: false,
    muted: false,
    attrs: new Map(),
    events: [],
    setAttribute(k, v) {
      this.attrs.set(k, v);
    },
    getAttribute(k) {
      return this.attrs.get(k) ?? null;
    },
    removeAttribute(k) {
      this.attrs.delete(k);
    },
    pause() {
      this.events.push(['pause', this.muted]);
      this.paused = true;
    },
    play() {
      this.events.push(['play', this.muted]);
      this.paused = false;
      return Promise.resolve();
    },
  };

  const fakeDocument = {
    visibilityState: 'visible',
    querySelectorAll(selector) {
      if (selector === 'audio, video') return [mediaEl];
      if (selector.includes('data-v2pal-paused="1"')) {
        return mediaEl.attrs.get('data-v2pal-paused') === '1' ? [mediaEl] : [];
      }
      return [];
    },
    addEventListener() {},
  };

  const context = vm.createContext({
    window: fakeWindow,
    document: fakeDocument,
    Map,
    Array,
    Boolean,
    Object,
    setTimeout(fn, ms) {
      scheduled.push({ fn, ms });
      return scheduled.length;
    },
    clearTimeout(id) {
      cleared.push(id);
    },
  });

  vm.runInContext(WORLD_PAUSE_BOOTSTRAP_JS, context);

  const ctx = new fakeWindow.AudioContext();
  const sourceNode = new FakeAudioNode();
  sourceNode.connect(ctx.destination);

  // Source node should route through master gain -> destination
  assert.equal(connectLog[0].from, ctx.__v2palMasterGain);
  assert.equal(connectLog[0].to, ctx.destination);
  assert.equal(connectLog[1].from, sourceNode);
  assert.equal(connectLog[1].to, ctx.__v2palMasterGain);

  // Pause fades gain to 0 and schedules delayed suspend instead of hard-cutting immediately
  fakeWindow.__v2palWorldSetPaused(true);
  assert.equal(ctx.suspendCalls, 0);
  assert.equal(scheduled.length, 1);
  assert.deepEqual(rampCalls.at(-1), ['ramp', 0, 1.02]);
  assert.deepEqual(mediaEl.events[0], ['pause', true]);

  // Rapid resume cancels pending suspend and restores gain + unmutes before play
  fakeWindow.__v2palWorldSetPaused(false);
  assert.deepEqual(cleared, [1]);
  assert.deepEqual(rampCalls.at(-1), ['ramp', 1, 1.02]);
  assert.deepEqual(mediaEl.events[1], ['play', false]);

  // Pause again and let timer fire -> suspends cleanly
  fakeWindow.__v2palWorldSetPaused(true);
  assert.equal(scheduled.length, 2);
  scheduled[1].fn();
  assert.equal(ctx.suspendCalls, 1);
});

test('parseV2exInternalLink and linkHandler intercept v2ex.com/world links into openWorld()', () => {
  const matchingUrls = [
    'https://v2ex.com/world/',
    'https://v2ex.com/world',
    'https://www.v2ex.com/world/',
    'https://edge.v2ex.com/world/',
    'https://edge.v2ex.com/world/map?foo=1#bar',
    'http://edge.v2ex.com/world',
    '//edge.v2ex.com/world/',
    'v2ex.com/world/',
    '/world/',
    '/world',
  ];

  for (const url of matchingUrls) {
    assert.deepEqual(parseV2exInternalLink(url), { type: 'world' }, `expected match for ${url}`);
  }

  // Non-v2ex domains or prefix lookalikes must NOT be intercepted
  assert.equal(parseV2exInternalLink('https://example.com/world/'), null);
  assert.equal(parseV2exInternalLink('https://v2ex.com/worldwide'), null);

  const linkHandlerSource = readRepoFile('src/components/rich-content/linkHandler.ts');
  assert.match(
    linkHandlerSource,
    /if \(target\.type === 'world'\) \{\s*openWorld\(\);\s*return;\s*\}/,
  );
});

test('buildWorldBootstrapScript blocks audio getUserMedia safely when blockMicrophone is true', async () => {
  const messages = [];
  let nativeCalls = 0;

  const fakeWindow = {
    requestAnimationFrame() {
      return 1;
    },
    cancelAnimationFrame() {},
    ReactNativeWebView: {
      postMessage(msg) {
        messages.push(JSON.parse(msg));
      },
    },
  };

  const fakeNavigator = {
    mediaDevices: {
      getUserMedia(constraints) {
        nativeCalls += 1;
        return Promise.resolve({ constraints });
      },
    },
  };

  const context = vm.createContext({
    window: fakeWindow,
    document: { querySelectorAll: () => [] },
    navigator: fakeNavigator,
    Map,
    Array,
    Boolean,
    Object,
    JSON,
    Promise,
    Error,
  });

  vm.runInContext(buildWorldBootstrapScript({ blockMicrophone: true }), context);

  // Audio request must be rejected without calling native getUserMedia (prevents iOS TCC crash)
  await assert.rejects(
    () => fakeNavigator.mediaDevices.getUserMedia({ audio: true }),
    /Microphone permission is not available/,
  );
  assert.equal(nativeCalls, 0);
  assert.deepEqual(messages, [{ type: 'mic-unavailable' }]);

  // Video-only request still passes through
  const videoRes = await fakeNavigator.mediaDevices.getUserMedia({ video: true });
  assert.deepEqual(videoRes, { constraints: { video: true } });
  assert.equal(nativeCalls, 1);
});

test('buildWorldBootstrapScript also intercepts MediaDevices.prototype.getUserMedia and WorldHost hardens iOS/Android mic & lifecycle', async () => {
  const messages = [];
  let nativeCalls = 0;

  function FakeMediaDevices() {}
  FakeMediaDevices.prototype.getUserMedia = function (constraints) {
    nativeCalls += 1;
    return Promise.resolve({ constraints });
  };

  const fakeMediaDevices = new FakeMediaDevices();
  const fakeWindow = {
    MediaDevices: FakeMediaDevices,
    requestAnimationFrame() {
      return 1;
    },
    cancelAnimationFrame() {},
    ReactNativeWebView: {
      postMessage(msg) {
        messages.push(JSON.parse(msg));
      },
    },
  };

  const context = vm.createContext({
    window: fakeWindow,
    document: { querySelectorAll: () => [] },
    navigator: { mediaDevices: fakeMediaDevices },
    Map,
    Array,
    Boolean,
    Object,
    JSON,
    Promise,
    Error,
  });

  vm.runInContext(buildWorldBootstrapScript({ blockMicrophone: true }), context);

  // Calling via MediaDevices.prototype directly must also be blocked
  await assert.rejects(
    () => FakeMediaDevices.prototype.getUserMedia.call(fakeMediaDevices, { audio: true }),
    /Microphone permission is not available/,
  );
  assert.equal(nativeCalls, 0);
  assert.deepEqual(messages, [{ type: 'mic-unavailable' }]);

  const worldHostSource = readRepoFile('src/components/WorldHost.tsx');
  assert.match(
    worldHostSource,
    /mediaCapturePermissionGrantType=\{Platform\.OS === 'ios' \? 'deny' : undefined\}/,
  );
  assert.match(worldHostSource, /blockMicrophone:\s*Platform\.OS !== 'web'/);
  assert.match(worldHostSource, /pendingCrashReloadRef/);

  const authProviderSource = readRepoFile('src/store/AuthProvider.tsx');
  const closeWorldMatches = authProviderSource.match(/closeWorld\(\)/g) ?? [];
  assert.ok(
    closeWorldMatches.length >= 2,
    'AuthProvider must call closeWorld() on both logout and resetAppAuth',
  );
});
