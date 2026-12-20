import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

import { disablePeerTransport, registerExclusiveTransport } from '@/services/network/exclusivity';
import { getPrefItems, setPrefItem, STORAGE_KEYS } from '@/store/storage';

import {
  DEFAULT_FLOATING_ANCHOR,
  DEFAULT_FLOATING_SIZE,
  parseFloatingAnchor,
  parseFloatingSize,
  serializeFloatingAnchor,
  type FloatingAnchor,
  type FloatingPillSize,
} from './floatingState';
import {
  BUILT_IN_ECH_ROUTES_URL,
  echRequest,
  resolveEchRoutesUrl,
  validateEchRoutesUrl,
  type EchModule,
  type EchNode,
  type EchRequest,
} from './request';

export { BUILT_IN_ECH_ROUTES_URL, isEchHost, resolveEchRoutesUrl, validateEchRoutesUrl } from './request';

const bridge =
  Platform.OS === 'ios' || (Platform.OS === 'android' && Number(Platform.Version) >= 37)
    ? requireOptionalNativeModule<EchModule>('V2PalEch')
    : null;
let enabled: boolean | undefined;
let floatingWidgetEnabled = false;
let floatingWidgetAnchor: FloatingAnchor = DEFAULT_FLOATING_ANCHOR;
let floatingWidgetSize: FloatingPillSize = DEFAULT_FLOATING_SIZE;
let useCustomRoutes = false;
let customRoutesUrl = '';
let nativeFeedUrlSeeded = false;
let floatingWidgetHydrated = false;
let floatingWidgetExplicitlySet = false;
let floatingWidgetHydratePromise: Promise<boolean> | null = null;
let lastKnownNode: EchNode | null = null;

type EchStateListener = () => void;
const stateListeners = new Set<EchStateListener>();

function notifyStateListeners() {
  for (const listener of stateListeners) {
    listener();
  }
}

function ensureNativeFeedUrlSeeded() {
  if (!bridge?.setFeedUrl || nativeFeedUrlSeeded) return;
  nativeFeedUrlSeeded = true;
  const existing = bridge.getFeedUrl?.()?.trim() ?? '';
  if (!existing && BUILT_IN_ECH_ROUTES_URL) {
    bridge.setFeedUrl(BUILT_IN_ECH_ROUTES_URL);
  }
}

export function subscribeEchState(listener: EchStateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export const echAvailable = !!bridge;
export const hasBuiltInEchRoutesUrl = Boolean(BUILT_IN_ECH_ROUTES_URL);
export const canConfigureRoutesUrl = typeof bridge?.setFeedUrl === 'function';

export const echEnabled = () => {
  if (enabled === undefined) {
    enabled = bridge?.enabled() ?? false;
    if (enabled) {
      ensureNativeFeedUrlSeeded();
    }
  }
  return enabled;
};

export function setEchEnabled(value: boolean): boolean {
  if (!bridge) return false;
  const disabledProxy = value ? disablePeerTransport('ech') : false;
  if (value) {
    ensureNativeFeedUrlSeeded();
  }
  bridge.setEnabled(value);
  enabled = value;
  if (!value) {
    lastKnownNode = null;
  } else if (floatingWidgetHydrated) {
    if (!floatingWidgetExplicitlySet && !floatingWidgetEnabled) {
      floatingWidgetEnabled = true;
      floatingWidgetExplicitlySet = true;
      void setPrefItem(STORAGE_KEYS.ECH_FLOATING_WIDGET_ENABLED, '1');
    }
  } else {
    void hydrateEchFloatingEnabled();
  }
  notifyStateListeners();
  return disabledProxy;
}

export function getEchFloatingEnabled(): boolean {
  return floatingWidgetEnabled;
}

export function getEchFloatingAnchor(): FloatingAnchor {
  return floatingWidgetAnchor;
}

export function getEchFloatingSize(): FloatingPillSize {
  return floatingWidgetSize;
}

export function getEchUseCustomRoutes(): boolean {
  return useCustomRoutes;
}

export function getEchCustomRoutesUrl(): string {
  return customRoutesUrl;
}

export function getEffectiveEchRoutesUrl(): string {
  return resolveEchRoutesUrl(customRoutesUrl, BUILT_IN_ECH_ROUTES_URL, useCustomRoutes);
}

export async function setEchFloatingAnchor(anchor: FloatingAnchor): Promise<void> {
  if (!bridge) return;
  floatingWidgetAnchor = anchor;
  await setPrefItem(STORAGE_KEYS.ECH_FLOATING_WIDGET_ANCHOR, serializeFloatingAnchor(anchor));
}

export async function setEchFloatingSize(size: FloatingPillSize): Promise<void> {
  if (!bridge) return;
  const normalized = parseFloatingSize(size);
  if (floatingWidgetSize !== normalized) {
    floatingWidgetSize = normalized;
    notifyStateListeners();
  }
  await setPrefItem(STORAGE_KEYS.ECH_FLOATING_WIDGET_SIZE, normalized);
}

export async function setEchUseCustomRoutes(value: boolean): Promise<void> {
  const prevEffective = getEffectiveEchRoutesUrl();
  useCustomRoutes = value;
  await setPrefItem(STORAGE_KEYS.ECH_USE_CUSTOM_ROUTES, value ? '1' : '0');
  const nextEffective = getEffectiveEchRoutesUrl();
  if (bridge?.setFeedUrl) {
    nativeFeedUrlSeeded = true;
    bridge.setFeedUrl(nextEffective);
  }
  if (prevEffective !== nextEffective) {
    lastKnownNode = null;
  }
  notifyStateListeners();
}

export async function setEchCustomRoutesUrl(raw: string): Promise<string> {
  const check = validateEchRoutesUrl(raw);
  if (!check.valid) {
    throw new Error(check.error ?? '路由地址格式无效');
  }
  const prevEffective = getEffectiveEchRoutesUrl();
  customRoutesUrl = check.normalized;
  await setPrefItem(STORAGE_KEYS.ECH_ROUTES_URL, customRoutesUrl);
  const nextEffective = getEffectiveEchRoutesUrl();
  if (bridge?.setFeedUrl && useCustomRoutes) {
    nativeFeedUrlSeeded = true;
    bridge.setFeedUrl(nextEffective);
  }
  if (prevEffective !== nextEffective) {
    lastKnownNode = null;
  }
  notifyStateListeners();
  return customRoutesUrl;
}

export async function hydrateEchFloatingEnabled(): Promise<boolean> {
  if (!bridge) return false;
  if (floatingWidgetHydrated) return floatingWidgetEnabled;
  if (!floatingWidgetHydratePromise) {
    floatingWidgetHydratePromise = getPrefItems([
      STORAGE_KEYS.ECH_FLOATING_WIDGET_ENABLED,
      STORAGE_KEYS.ECH_FLOATING_WIDGET_ANCHOR,
      STORAGE_KEYS.ECH_FLOATING_WIDGET_SIZE,
      STORAGE_KEYS.ECH_USE_CUSTOM_ROUTES,
      STORAGE_KEYS.ECH_ROUTES_URL,
    ])
      .then((values) => {
        const rawEnabled = values.get(STORAGE_KEYS.ECH_FLOATING_WIDGET_ENABLED);
        const rawAnchor = values.get(STORAGE_KEYS.ECH_FLOATING_WIDGET_ANCHOR);
        const rawSize = values.get(STORAGE_KEYS.ECH_FLOATING_WIDGET_SIZE);
        const rawUseCustom = values.get(STORAGE_KEYS.ECH_USE_CUSTOM_ROUTES);
        const rawRoutesUrl = values.get(STORAGE_KEYS.ECH_ROUTES_URL);
        const isEchOn = echEnabled();
        floatingWidgetExplicitlySet = rawEnabled != null;
        const next =
          rawEnabled != null ? rawEnabled === '1' || rawEnabled === 'true' : isEchOn;
        if (rawEnabled == null && isEchOn) {
          floatingWidgetExplicitlySet = true;
          void setPrefItem(STORAGE_KEYS.ECH_FLOATING_WIDGET_ENABLED, '1');
        }
        const savedAnchor = parseFloatingAnchor(rawAnchor);
        if (savedAnchor) {
          floatingWidgetAnchor = savedAnchor;
        }
        const nextSize = parseFloatingSize(rawSize);
        const sizeChanged = floatingWidgetSize !== nextSize;
        floatingWidgetSize = nextSize;
        const checkedUrl = validateEchRoutesUrl(rawRoutesUrl ?? '');
        const nextCustomUrl = checkedUrl.valid ? checkedUrl.normalized : '';
        const nextUseCustom =
          rawUseCustom != null
            ? rawUseCustom === '1' || rawUseCustom === 'true'
            : Boolean(nextCustomUrl);
        const routesChanged =
          useCustomRoutes !== nextUseCustom || customRoutesUrl !== nextCustomUrl;
        useCustomRoutes = nextUseCustom;
        customRoutesUrl = nextCustomUrl;
        if (bridge?.setFeedUrl) {
          const resolved = resolveEchRoutesUrl(
            customRoutesUrl,
            BUILT_IN_ECH_ROUTES_URL,
            useCustomRoutes,
          );
          const currentNative = bridge.getFeedUrl?.()?.trim() ?? '';
          if (currentNative !== resolved) {
            bridge.setFeedUrl(resolved);
          }
          nativeFeedUrlSeeded = true;
        }
        floatingWidgetHydrated = true;
        if (floatingWidgetEnabled !== next || routesChanged || sizeChanged) {
          floatingWidgetEnabled = next;
          notifyStateListeners();
        }
        return floatingWidgetEnabled;
      })
      .catch(() => {
        floatingWidgetHydrated = true;
        return floatingWidgetEnabled;
      })
      .finally(() => {
        floatingWidgetHydratePromise = null;
      });
  }
  return floatingWidgetHydratePromise;
}

export async function setEchFloatingEnabled(value: boolean): Promise<void> {
  if (!bridge) return;
  floatingWidgetHydrated = true;
  floatingWidgetExplicitlySet = true;
  if (floatingWidgetEnabled !== value) {
    floatingWidgetEnabled = value;
    notifyStateListeners();
  }
  await setPrefItem(STORAGE_KEYS.ECH_FLOATING_WIDGET_ENABLED, value ? '1' : '0');
}

export function getLastKnownEchNode(): EchNode | null {
  return lastKnownNode;
}

function publishNode(node: EchNode): EchNode {
  lastKnownNode = node;
  notifyStateListeners();
  return node;
}

export function echStatus(action: 'read' | 'refresh' | 'reselect') {
  if (!echEnabled() || !bridge) throw new Error('ECH 未开启');
  ensureNativeFeedUrlSeeded();
  return bridge.status(action === 'refresh', action === 'reselect').then(publishNode);
}

export function request(options: EchRequest) {
  if (echEnabled()) {
    ensureNativeFeedUrlSeeded();
  }
  return echRequest(echEnabled() ? bridge : null, options);
}

export const canSelectNode = typeof bridge?.selectNode === 'function';

export function selectNode(ip: string) {
  if (!echEnabled() || !bridge?.selectNode) throw new Error('请更新原生应用');
  return bridge.selectNode(ip).then(publishNode);
}

export const canClearCache = typeof bridge?.clearCache === 'function';

export function clearCache() {
  if (!echEnabled() || !bridge?.clearCache) throw new Error('ECH 缓存不可用');
  return bridge.clearCache().then(publishNode);
}

registerExclusiveTransport('ech', {
  isEnabled: echEnabled,
  disable: () => {
    setEchEnabled(false);
  },
});
