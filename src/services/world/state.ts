export const WORLD_URL = 'https://edge.v2ex.com/world/';

export type WorldHostMode = 'closed' | 'expanded' | 'minimized';
export type WorldFloatingEdge = 'left' | 'right';
export interface WorldFloatingAnchor {
  edge: WorldFloatingEdge;
  yRatio: number;
}

const DEFAULT_FLOATING_ANCHOR: WorldFloatingAnchor = {
  edge: 'right',
  yRatio: 0.84,
};

type WorldModeListener = () => void;

let currentMode: WorldHostMode = 'closed';
let keepAudioWhenMinimized = true;
let currentFloatingAnchor: WorldFloatingAnchor = DEFAULT_FLOATING_ANCHOR;
const listeners = new Set<WorldModeListener>();

function emitModeChange(): void {
  for (const listener of listeners) {
    listener();
  }
}

function setWorldMode(next: WorldHostMode): void {
  if (currentMode === next) return;
  currentMode = next;
  emitModeChange();
}

export function getWorldMode(): WorldHostMode {
  return currentMode;
}

export function subscribeWorldMode(listener: WorldModeListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function openWorld(): void {
  setWorldMode('expanded');
}

export function getWorldKeepAudioWhenMinimized(): boolean {
  return keepAudioWhenMinimized;
}

export function minimizeWorld(keepAudio?: boolean): void {
  if (currentMode !== 'expanded') return;
  if (typeof keepAudio === 'boolean') {
    keepAudioWhenMinimized = keepAudio;
  }
  setWorldMode('minimized');
}

export function closeWorld(): void {
  keepAudioWhenMinimized = true;
  setWorldMode('closed');
}

export function shouldPauseWorldRender(mode: WorldHostMode, appState: string): boolean {
  return mode !== 'expanded' || appState !== 'active';
}

export function shouldPauseWorldAudio(
  mode: WorldHostMode,
  appState: string,
  keepAudio = keepAudioWhenMinimized,
): boolean {
  if (mode === 'closed' || appState !== 'active') return true;
  if (mode === 'minimized') return !keepAudio;
  return false;
}

export function buildWorldPauseScript(renderPaused: boolean, audioPaused = renderPaused): string {
  return `window.__v2palWorldSetPaused && window.__v2palWorldSetPaused(${renderPaused ? 'true' : 'false'}, ${audioPaused ? 'true' : 'false'}); true;`;
}

/**
 * 生成注入到 WebView 主文档加载前的轻量桥接脚本：
 * - renderPaused：挂机或切后台时暂存 requestAnimationFrame 回调（保留 JS 事件循环与 WebSocket 心跳，停止 3D GPU 渲染）
 * - audioPaused：仅在 App 切后台/非活跃时先淡出主音量再 suspend AudioContext 与音视频；App 内挂机看帖时保持音频继续播放
 * - 恢复时取消未执行的 suspend 并统一 resume（含 iOS interrupted 状态），并监听触摸手势兜底
 * - blockMicrophone：当前 iOS 1.10.0 原生包未声明 NSMicrophoneUsageDescription，直接调用 getUserMedia({ audio: true })
 *   会触发 TCC SIGABRT 闪退；在原生包补齐权限前拦截并通知 RN 弹出提示
 */
export function buildWorldBootstrapScript(options?: { blockMicrophone?: boolean }): string {
  const blockMic = options?.blockMicrophone ? 'true' : 'false';
  return `(function () {
  if (window.__v2palWorldInstalled) return;
  window.__v2palWorldInstalled = true;

  var nativeRAF = window.requestAnimationFrame.bind(window);
  var nativeCAF = window.cancelAnimationFrame.bind(window);
  var renderPaused = false;
  var audioPaused = false;
  var nextVirtualId = 1;
  var pendingQueue = new Map();
  var virtualToNative = new Map();
  var audioContexts = [];
  var suspendTimer = null;
  var blockMicrophone = ${blockMic};

  if (blockMicrophone && typeof navigator !== 'undefined' && navigator.mediaDevices) {
    var notifyMicUnavailable = function () {
      try {
        if (
          window.ReactNativeWebView &&
          typeof window.ReactNativeWebView.postMessage === 'function'
        ) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'mic-unavailable' }));
        }
      } catch (e) {}
    };
    var createMicDeniedError = function () {
      return typeof DOMException === 'function'
        ? new DOMException(
            'Microphone permission is not available in this app build.',
            'NotAllowedError',
          )
        : new Error('Microphone permission is not available in this app build.');
    };
    var wrapGetUserMedia = function (orig) {
      return function (constraints) {
        if (constraints && constraints.audio) {
          notifyMicUnavailable();
          return Promise.reject(createMicDeniedError());
        }
        return orig.apply(this, arguments);
      };
    };
    if (
      typeof window.MediaDevices === 'function' &&
      window.MediaDevices.prototype &&
      typeof window.MediaDevices.prototype.getUserMedia === 'function'
    ) {
      window.MediaDevices.prototype.getUserMedia = wrapGetUserMedia(
        window.MediaDevices.prototype.getUserMedia,
      );
    }
    if (typeof navigator.mediaDevices.getUserMedia === 'function') {
      var hasOwnGetUserMedia = Object.prototype.hasOwnProperty.call(
        navigator.mediaDevices,
        'getUserMedia',
      );
      if (hasOwnGetUserMedia || typeof window.MediaDevices !== 'function') {
        navigator.mediaDevices.getUserMedia = wrapGetUserMedia(
          navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices),
        );
      }
    }
  }

  var nativeConnect =
    typeof window.AudioNode === 'function' && window.AudioNode.prototype
      ? window.AudioNode.prototype.connect
      : null;

  function attachMasterGain(ctx) {
    if (!ctx || !nativeConnect || typeof ctx.createGain !== 'function' || !ctx.destination) {
      return;
    }
    if (ctx.__v2palMasterGain) return;
    try {
      var gain = ctx.createGain();
      nativeConnect.call(gain, ctx.destination);
      ctx.__v2palMasterGain = gain;
    } catch (e) {}
  }

  if (nativeConnect && typeof window.AudioNode === 'function' && window.AudioNode.prototype) {
    window.AudioNode.prototype.connect = function () {
      var args = Array.prototype.slice.call(arguments);
      var target = args[0];
      if (
        target &&
        target.context &&
        target === target.context.destination &&
        target.context.__v2palMasterGain &&
        this !== target.context.__v2palMasterGain
      ) {
        args[0] = target.context.__v2palMasterGain;
      }
      return nativeConnect.apply(this, args);
    };
  }

  function trackAudioContext(ctx) {
    if (ctx && typeof ctx.resume === 'function' && audioContexts.indexOf(ctx) === -1) {
      attachMasterGain(ctx);
      audioContexts.push(ctx);
    }
    return ctx;
  }

  function wrapAudioContext(name) {
    var NativeCtx = window[name];
    if (typeof NativeCtx !== 'function') return;
    function WrappedAudioContext() {
      var ctx = arguments.length === 0 ? new NativeCtx() : new NativeCtx(arguments[0]);
      return trackAudioContext(ctx);
    }
    WrappedAudioContext.prototype = NativeCtx.prototype;
    try {
      Object.setPrototypeOf(WrappedAudioContext, NativeCtx);
    } catch (e) {}
    window[name] = WrappedAudioContext;
  }

  wrapAudioContext('AudioContext');
  wrapAudioContext('webkitAudioContext');

  function clearSuspendTimer() {
    if (suspendTimer !== null) {
      clearTimeout(suspendTimer);
      suspendTimer = null;
    }
  }

  function setMasterGain(ctx, targetValue) {
    var masterGain = ctx && ctx.__v2palMasterGain;
    if (!masterGain || !masterGain.gain) return false;
    try {
      var param = masterGain.gain;
      var now = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
      if (typeof param.cancelScheduledValues === 'function') {
        param.cancelScheduledValues(now);
      }
      if (typeof param.setValueAtTime === 'function' && typeof param.linearRampToValueAtTime === 'function') {
        param.setValueAtTime(param.value, now);
        param.linearRampToValueAtTime(targetValue, now + 0.02);
      } else {
        param.value = targetValue;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function suspendAudioContextsNow() {
    for (var i = 0; i < audioContexts.length; i++) {
      var ctx = audioContexts[i];
      if (ctx && ctx.state === 'running' && typeof ctx.suspend === 'function') {
        try {
          var p = ctx.suspend();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      }
    }
  }

  function suspendAudioContexts() {
    clearSuspendTimer();
    var hasFade = false;
    for (var i = 0; i < audioContexts.length; i++) {
      var ctx = audioContexts[i];
      if (ctx && ctx.state === 'running' && setMasterGain(ctx, 0)) {
        hasFade = true;
      }
    }
    if (!hasFade) {
      suspendAudioContextsNow();
      return;
    }
    suspendTimer = setTimeout(function () {
      suspendTimer = null;
      if (audioPaused) {
        suspendAudioContextsNow();
      }
    }, 45);
  }

  function resumeAudioContexts() {
    clearSuspendTimer();
    for (var i = 0; i < audioContexts.length; i++) {
      var ctx = audioContexts[i];
      if (!ctx || ctx.state === 'closed') continue;
      setMasterGain(ctx, 1);
      if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
        try {
          var p = ctx.resume();
          if (p && typeof p.catch === 'function') p.catch(function () {});
        } catch (e) {}
      }
    }
  }

  function pauseMedia() {
    var nodes = document.querySelectorAll('audio, video');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!el.paused) {
        try {
          if (!el.muted) {
            el.muted = true;
            el.setAttribute('data-v2pal-muted', '1');
          }
          el.pause();
          el.setAttribute('data-v2pal-paused', '1');
        } catch (e) {}
      }
    }
  }

  function resumeMedia() {
    var nodes = document.querySelectorAll('audio[data-v2pal-paused="1"], video[data-v2pal-paused="1"]');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      el.removeAttribute('data-v2pal-paused');
      if (el.getAttribute('data-v2pal-muted') === '1') {
        el.removeAttribute('data-v2pal-muted');
        try {
          el.muted = false;
        } catch (e) {}
      }
      try {
        var result = el.play();
        if (result && typeof result.catch === 'function') result.catch(function () {});
      } catch (e) {}
    }
  }

  function handleUserGesture() {
    if (!audioPaused) {
      resumeAudioContexts();
    }
  }

  if (typeof window.addEventListener === 'function') {
    window.addEventListener('pointerdown', handleUserGesture, true);
    window.addEventListener('touchend', handleUserGesture, true);
  }
  if (typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', function () {
      if (!audioPaused && document.visibilityState === 'visible') {
        resumeAudioContexts();
        resumeMedia();
      }
    });
  }

  window.requestAnimationFrame = function (callback) {
    if (!renderPaused) {
      return nativeRAF(callback);
    }
    var id = -nextVirtualId++;
    pendingQueue.set(id, callback);
    return id;
  };

  window.cancelAnimationFrame = function (id) {
    if (pendingQueue.has(id)) {
      pendingQueue.delete(id);
      return;
    }
    if (virtualToNative.has(id)) {
      var nativeId = virtualToNative.get(id);
      virtualToNative.delete(id);
      nativeCAF(nativeId);
      return;
    }
    nativeCAF(id);
  };

  window.__v2palWorldSetPaused = function (nextRenderPaused, nextAudioPaused) {
    var shouldPauseRender = Boolean(nextRenderPaused);
    var shouldPauseAudio =
      arguments.length >= 2 ? Boolean(nextAudioPaused) : shouldPauseRender;

    if (shouldPauseAudio !== audioPaused) {
      audioPaused = shouldPauseAudio;
      if (audioPaused) {
        pauseMedia();
        suspendAudioContexts();
      } else {
        resumeAudioContexts();
        resumeMedia();
      }
    } else if (!shouldPauseAudio) {
      // 即使状态未变，切回前台时也主动尝试恢复被系统中断的 AudioContext
      resumeAudioContexts();
      resumeMedia();
    }

    if (shouldPauseRender !== renderPaused) {
      renderPaused = shouldPauseRender;
      if (!renderPaused && pendingQueue.size > 0) {
        var entries = Array.from(pendingQueue.entries());
        pendingQueue.clear();
        for (var i = 0; i < entries.length; i++) {
          var vid = entries[i][0];
          var cb = entries[i][1];
          (function (virtualId, callbackFn) {
            var nativeId = nativeRAF(function (ts) {
              virtualToNative.delete(virtualId);
              callbackFn(ts);
            });
            virtualToNative.set(virtualId, nativeId);
          })(vid, cb);
        }
      }
    }
  };
})(); true;`;
}

export const WORLD_PAUSE_BOOTSTRAP_JS = buildWorldBootstrapScript({ blockMicrophone: false });

export function getWorldFloatingAnchor(): WorldFloatingAnchor {
  return currentFloatingAnchor;
}

export function setWorldFloatingAnchor(anchor: WorldFloatingAnchor): void {
  const clampedY = Math.min(Math.max(Number.isFinite(anchor.yRatio) ? anchor.yRatio : 0.84, 0), 1);
  currentFloatingAnchor = {
    edge: anchor.edge === 'left' ? 'left' : 'right',
    yRatio: clampedY,
  };
}

export function resetWorldStateForTests(): void {
  currentMode = 'closed';
  keepAudioWhenMinimized = true;
  currentFloatingAnchor = DEFAULT_FLOATING_ANCHOR;
  listeners.clear();
}
