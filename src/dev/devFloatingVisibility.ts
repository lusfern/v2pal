export const DEV_FLOATING_VISIBLE_STORAGE_KEY = 'v2ex_dev_floating_visible_v1';
export const DEFAULT_DEV_FLOATING_VISIBLE = true;

export interface DevFloatingStorageAdapter {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

type VisibilityListener = (visible: boolean) => void;

const listeners = new Set<VisibilityListener>();
let currentVisible = DEFAULT_DEV_FLOATING_VISIBLE;
let hasHydrated = false;
let hasExplicitUpdate = false;
let hydratePromise: Promise<boolean> | null = null;
let customStorageAdapter: DevFloatingStorageAdapter | null = null;

function getStorageAdapter(): DevFloatingStorageAdapter | null {
  if (customStorageAdapter) return customStorageAdapter;
  try {
    // Lazy-load so Node unit tests can import this module without RN native shims.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@react-native-async-storage/async-storage') as {
      default?: DevFloatingStorageAdapter;
    };
    return mod.default ?? null;
  } catch {
    return null;
  }
}

export function parseDevFloatingVisible(raw: string | null | undefined): boolean {
  if (raw === '0' || raw === 'false') return false;
  if (raw === '1' || raw === 'true') return true;
  return DEFAULT_DEV_FLOATING_VISIBLE;
}

export function serializeDevFloatingVisible(visible: boolean): string {
  return visible ? '1' : '0';
}

function notifyListeners(next: boolean): void {
  for (const listener of listeners) {
    listener(next);
  }
}

export function getDevFloatingVisible(): boolean {
  return currentVisible;
}

export function subscribeDevFloatingVisible(listener: VisibilityListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hydrateDevFloatingVisible(): Promise<boolean> {
  if (hasHydrated) return Promise.resolve(currentVisible);
  if (hydratePromise) return hydratePromise;

  hydratePromise = (async () => {
    try {
      const storage = getStorageAdapter();
      const raw = storage ? await storage.getItem(DEV_FLOATING_VISIBLE_STORAGE_KEY) : null;
      hasHydrated = true;
      if (!hasExplicitUpdate) {
        const next = parseDevFloatingVisible(raw);
        if (next !== currentVisible) {
          currentVisible = next;
          notifyListeners(currentVisible);
        }
      }
    } catch {
      hasHydrated = true;
    } finally {
      hydratePromise = null;
    }
    return currentVisible;
  })();

  return hydratePromise;
}

export async function setDevFloatingVisible(next: boolean): Promise<void> {
  const normalized = Boolean(next);
  hasExplicitUpdate = true;
  hasHydrated = true;
  const changed = normalized !== currentVisible;
  currentVisible = normalized;
  if (changed) {
    notifyListeners(currentVisible);
  }
  try {
    const storage = getStorageAdapter();
    if (storage) {
      await storage.setItem(
        DEV_FLOATING_VISIBLE_STORAGE_KEY,
        serializeDevFloatingVisible(normalized),
      );
    }
  } catch {
    // Ignore persistence errors in dev mode.
  }
}

export function resetDevFloatingVisibilityForTests(
  adapter: DevFloatingStorageAdapter | null = null,
): void {
  listeners.clear();
  currentVisible = DEFAULT_DEV_FLOATING_VISIBLE;
  hasHydrated = false;
  hasExplicitUpdate = false;
  hydratePromise = null;
  customStorageAdapter = adapter;
}
