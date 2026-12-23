import AsyncStorage from '@react-native-async-storage/async-storage';

import { deleteSecureItem, getSecureItem, setSecureItem } from '@/store/storage';

import {
  isProxyConfigReady,
  validateProxyConfig,
  type ProxyConfig,
  type ProxyDraft,
  type ProxyPasswordMode,
  type ProxyScheme,
} from './request';

export const PROXY_PROFILES_STORAGE_KEY = 'v2ex_proxy_profiles_v1';
// expo-secure-store only allows [a-zA-Z0-9._-] in keys (no ":").
const PROXY_PROFILE_SECRET_PREFIX = 'v2ex_proxy_profile_pwd_v1_';

export interface ProxyProfile {
  id: string;
  name: string;
  scheme: ProxyScheme;
  host: string;
  port: number;
  username: string;
  hasPassword: boolean;
  /** True only when migrated from legacy single native config whose secret lives in native store. */
  usesLegacyNativeSecret?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ProxyProfilesState {
  profiles: ProxyProfile[];
  selectedId: string | null;
}

export interface ProxyProfileInput extends ProxyDraft {
  id?: string;
  name?: string;
}

export function getProxyProfileDisplayName(profile: Pick<ProxyProfile, 'name' | 'host' | 'port'>): string {
  const trimmed = profile.name.trim();
  if (trimmed) return trimmed;
  return `${profile.host}:${profile.port}`;
}

export function getProxyProfileSecretKey(id: string): string {
  const safeId = id.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${PROXY_PROFILE_SECRET_PREFIX}${safeId}`;
}

export function createProxyProfileId(): string {
  return `proxy_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function normalizeProfilesState(raw: unknown): ProxyProfilesState {
  if (!raw || typeof raw !== 'object') {
    return { profiles: [], selectedId: null };
  }
  const record = raw as { profiles?: unknown; selectedId?: unknown };
  const rawList = Array.isArray(record.profiles) ? record.profiles : [];
  const seen = new Set<string>();
  const profiles: ProxyProfile[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const p = item as Partial<ProxyProfile>;
    const id = typeof p.id === 'string' ? p.id.trim() : '';
    if (!id || seen.has(id)) continue;
    const scheme: ProxyScheme =
      p.scheme === 'http' || p.scheme === 'https' || p.scheme === 'socks5' ? p.scheme : 'http';
    const host = typeof p.host === 'string' ? p.host.trim() : '';
    const port = typeof p.port === 'number' && Number.isInteger(p.port) ? p.port : 0;
    if (!isProxyConfigReady({ host, port })) continue;
    seen.add(id);
    profiles.push({
      id,
      name: typeof p.name === 'string' ? p.name.trim() : '',
      scheme,
      host,
      port,
      username: typeof p.username === 'string' ? p.username.trim() : '',
      hasPassword: Boolean(p.hasPassword),
      usesLegacyNativeSecret: Boolean(p.usesLegacyNativeSecret),
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
      updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
    });
  }

  const rawSelected = typeof record.selectedId === 'string' ? record.selectedId : null;
  const selectedId =
    rawSelected && profiles.some((p) => p.id === rawSelected)
      ? rawSelected
      : (profiles[0]?.id ?? null);

  return { profiles, selectedId };
}

export async function readProxyProfilesState(
  legacyNativeConfig?: ProxyConfig | null,
): Promise<ProxyProfilesState> {
  try {
    // Device-local only: read directly from AsyncStorage so it never enters iCloud sync.
    const raw = await AsyncStorage.getItem(PROXY_PROFILES_STORAGE_KEY);
    if (raw) {
      const parsed = normalizeProfilesState(JSON.parse(raw));
      if (parsed.profiles.length > 0) {
        return parsed;
      }
    }
  } catch {
    // Fall through to empty or legacy migration
  }

  if (legacyNativeConfig && isProxyConfigReady(legacyNativeConfig)) {
    const now = Date.now();
    const migrated: ProxyProfile = {
      id: createProxyProfileId(),
      name: '',
      scheme: legacyNativeConfig.scheme,
      host: legacyNativeConfig.host,
      port: legacyNativeConfig.port,
      username: legacyNativeConfig.username,
      hasPassword: legacyNativeConfig.hasPassword,
      usesLegacyNativeSecret: legacyNativeConfig.hasPassword,
      createdAt: now,
      updatedAt: now,
    };
    const state: ProxyProfilesState = {
      profiles: [migrated],
      selectedId: migrated.id,
    };
    await writeProxyProfilesState(state);
    return state;
  }

  return { profiles: [], selectedId: null };
}

export async function writeProxyProfilesState(state: ProxyProfilesState): Promise<void> {
  try {
    await AsyncStorage.setItem(PROXY_PROFILES_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore local persistence failure
  }
}

export async function readProxyProfilePassword(id: string): Promise<string> {
  const val = await getSecureItem(getProxyProfileSecretKey(id));
  return val ?? '';
}

export async function resolveProfileDraftForNative(
  profile: ProxyProfile,
): Promise<{
  scheme: ProxyScheme;
  host: string;
  port: number;
  username: string;
  password?: string;
  passwordMode: ProxyPasswordMode;
}> {
  if (!profile.hasPassword) {
    return {
      scheme: profile.scheme,
      host: profile.host,
      port: profile.port,
      username: profile.username,
      password: '',
      passwordMode: 'clear',
    };
  }
  const secret = await readProxyProfilePassword(profile.id);
  if (secret) {
    return {
      scheme: profile.scheme,
      host: profile.host,
      port: profile.port,
      username: profile.username,
      password: secret,
      passwordMode: 'set',
    };
  }
  if (profile.usesLegacyNativeSecret) {
    return {
      scheme: profile.scheme,
      host: profile.host,
      port: profile.port,
      username: profile.username,
      passwordMode: 'keep',
    };
  }
  return {
    scheme: profile.scheme,
    host: profile.host,
    port: profile.port,
    username: profile.username,
    password: '',
    passwordMode: 'clear',
  };
}

export async function upsertProxyProfile(
  current: ProxyProfilesState,
  input: ProxyProfileInput,
): Promise<{
  state: ProxyProfilesState;
  saved: ProxyProfile;
  effectivePassword: string | null;
  effectivePasswordMode: ProxyPasswordMode;
}> {
  const check = validateProxyConfig(input);
  if (!check.valid || !check.normalized) {
    throw new Error(check.error ?? '代理配置格式无效');
  }
  const normalized = check.normalized;
  const now = Date.now();
  const existing = input.id ? current.profiles.find((p) => p.id === input.id) : undefined;
  const id = existing?.id ?? createProxyProfileId();

  let hasPassword = existing?.hasPassword ?? false;
  let usesLegacyNativeSecret = existing?.usesLegacyNativeSecret ?? false;
  let effectivePassword: string | null = null;
  let effectivePasswordMode: ProxyPasswordMode = 'clear';

  if (normalized.passwordMode === 'set') {
    const pwd = normalized.password ?? '';
    if (pwd) {
      await setSecureItem(getProxyProfileSecretKey(id), pwd);
      hasPassword = true;
      usesLegacyNativeSecret = false;
      effectivePassword = pwd;
      effectivePasswordMode = 'set';
    } else {
      await deleteSecureItem(getProxyProfileSecretKey(id));
      hasPassword = false;
      usesLegacyNativeSecret = false;
      effectivePassword = '';
      effectivePasswordMode = 'clear';
    }
  } else if (normalized.passwordMode === 'clear') {
    await deleteSecureItem(getProxyProfileSecretKey(id));
    hasPassword = false;
    usesLegacyNativeSecret = false;
    effectivePassword = '';
    effectivePasswordMode = 'clear';
  } else {
    // keep existing password
    if (hasPassword) {
      const stored = await readProxyProfilePassword(id);
      if (stored) {
        effectivePassword = stored;
        effectivePasswordMode = 'set';
      } else if (usesLegacyNativeSecret) {
        effectivePassword = null;
        effectivePasswordMode = 'keep';
      } else {
        hasPassword = false;
        effectivePassword = '';
        effectivePasswordMode = 'clear';
      }
    }
  }

  const saved: ProxyProfile = {
    id,
    name: (input.name ?? '').trim().slice(0, 40),
    scheme: normalized.scheme,
    host: normalized.host,
    port: normalized.port,
    username: normalized.username,
    hasPassword,
    usesLegacyNativeSecret,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };

  const profiles = existing
    ? current.profiles.map((p) => (p.id === id ? saved : p))
    : [...current.profiles, saved];

  // Auto-select the first added profile if none was selected.
  const selectedId = current.selectedId ?? saved.id;
  const nextState: ProxyProfilesState = { profiles, selectedId };
  await writeProxyProfilesState(nextState);

  return {
    state: nextState,
    saved,
    effectivePassword,
    effectivePasswordMode,
  };
}

export async function removeProxyProfile(
  current: ProxyProfilesState,
  id: string,
): Promise<{
  state: ProxyProfilesState;
  removedSelected: boolean;
}> {
  const remaining = current.profiles.filter((p) => p.id !== id);
  const removedSelected = current.selectedId === id;
  const nextSelectedId = removedSelected
    ? (remaining[0]?.id ?? null)
    : current.selectedId;

  await deleteSecureItem(getProxyProfileSecretKey(id));
  const nextState: ProxyProfilesState = {
    profiles: remaining,
    selectedId: nextSelectedId,
  };
  await writeProxyProfilesState(nextState);
  return { state: nextState, removedSelected };
}
