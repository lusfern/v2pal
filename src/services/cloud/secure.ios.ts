import * as SecureStore from 'expo-secure-store';

import type { SavedTokenAccount } from '@/store/AuthProvider';
import { STORAGE_KEYS as K } from '@/store/storage';

import type { Mode } from './merge';

interface Credential {
  value: string;
  at: number;
}
type Credentials = Record<string, Credential>;

function decode(raw: string): Credentials {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      Object.values(parsed).every(
        (item) =>
          item &&
          typeof item === 'object' &&
          'at' in item &&
          Number.isFinite(item.at) &&
          'value' in item &&
          typeof item.value === 'string',
      )
    )
      return parsed;
  } catch {
    // JSON parser messages may contain part of the credential.
  }
  throw new Error('无法读取 iCloud 加密数据。');
}

export function tokenFor(raw: string, scope: string) {
  return decode(raw)[scope]?.value;
}

export async function savedTokenDiffers(scope: string, value: string) {
  const stored = await SecureStore.getItemAsync(K.SAVED_TOKEN_ACCOUNTS);
  if (!stored) return false;
  const accounts: SavedTokenAccount[] = JSON.parse(stored);
  return accounts.some(
    (entry) => 'user:' + entry.username.toLowerCase() === scope && entry.token !== value,
  );
}

// Credentials only travel between Keychain and CloudKit encrypted fields. The ordinary
// preference snapshot and sync metadata must never contain their values.
export async function prepareCredentials(
  cloud: Record<string, string>,
  scope: string,
  active: SavedTokenAccount | undefined,
  imgurDate: number,
  mode: Mode,
) {
  const changes: Record<string, string> = {};
  const accounts: string[] = [];
  let conflict = false;
  let imgurUpdate: string | undefined;
  let imgurAt = imgurDate;
  if (cloud.imgurID !== undefined) {
    const remote = decode(cloud.imgurID).custom;
    const value = (await SecureStore.getItemAsync(K.IMGUR_CLIENT_ID)) ?? '';
    const local = { value, at: imgurDate || 1 };
    const useCloud = mode === 'restore' || (mode === 'merge' && remote && remote.at >= local.at);
    if (useCloud) {
      const id = remote?.value ?? '';
      if (id && !/^[A-Za-z0-9_-]{8,64}$/.test(id)) throw new Error('云端图床 ID 格式无效。');
      if (id !== value) imgurUpdate = id;
      imgurAt = remote?.at ?? 0;
    } else if (value || imgurDate || mode === 'replace') {
      imgurAt = mode === 'replace' ? Date.now() : local.at;
      if (remote?.value !== value || remote?.at !== imgurAt)
        changes.imgurID = JSON.stringify({ custom: { value, at: imgurAt } });
    }
  }
  if (cloud.apiTokens !== undefined) {
    const tokens = decode(cloud.apiTokens);
    const local = active && scope === 'user:' + active.username.toLowerCase() ? active.token : null;
    const tokenDate = active?.addedAt;
    const remote = tokens[scope];
    // Never resolve credentials by timestamps, even for an explicit bulk replacement.
    conflict = Boolean(local && remote && remote.value !== local);
    if (local && !remote && mode !== 'restore') {
      tokens[scope] = { value: local, at: tokenDate ?? Date.now() };
      changes.apiTokens = JSON.stringify(tokens);
    }
    for (const [key, entry] of Object.entries(tokens)) {
      if (
        !conflict &&
        key.startsWith('user:') &&
        (scope === 'guest' || scope === key) &&
        entry.value &&
        entry.value !== local
      )
        accounts.push(key);
    }
  }
  return { changes, accounts, imgurAt, imgurUpdate, conflict };
}

export function replaceAccountToken(raw: string, scope: string, active: SavedTokenAccount) {
  if (scope !== 'user:' + active.username.toLowerCase()) throw new Error('当前账号已切换');
  const tokens = decode(raw);
  tokens[scope] = { value: active.token, at: Date.now() };
  return JSON.stringify(tokens);
}

export async function applyImgur(value: string) {
  if (value) await SecureStore.setItemAsync(K.IMGUR_CLIENT_ID, value);
  else await SecureStore.deleteItemAsync(K.IMGUR_CLIENT_ID);
}
