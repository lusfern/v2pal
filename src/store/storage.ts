import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { cloudEvents } from './cloudEvents';

export const STORAGE_KEYS = {
  TOKEN: 'v2ex_personal_access_token',
  SAVED_TOKEN_ACCOUNTS: 'v2ex_saved_token_accounts',
  WEB_SESSION: 'v2ex_web_session',
  API_HOST: 'v2ex_api_host',
  THEME_MODE: 'v2ex_theme_mode',
  VIEW_MODE: 'v2ex_view_mode',
  SHOW_TOPIC_PREVIEW: 'v2ex_show_topic_preview',
  SHOW_HOT_TOPICS: 'v2ex_show_hot_topics',
  HOME_FEED_UPDATE_PROMPT: 'v2ex_home_feed_update_prompt_v1',
  HOME_HEADER_ACTIONS: 'v2ex_home_header_actions_v1',
  TAB_BAR_ITEMS: 'v2ex_tab_bar_items_v1',
  WEEKLY_HOT_LAYOUT_MODE: 'v2ex_weekly_hot_layout_mode',
  FULL_WIDTH_IMAGES: 'v2ex_full_width_images',
  LINK_PREVIEW_MODE: 'v2ex_link_preview_mode',
  REPLY_QUOTE_MODE: 'v2ex_reply_quote_mode',
  REPLY_QUICK_SCRUBBER: 'v2ex_reply_quick_scrubber_v1',
  REPLY_DEFAULT_SORT: 'v2ex_reply_default_sort_v1',
  REPLY_SORT_SCOPE: 'v2ex_reply_sort_scope_v1',
  TOPIC_REPLY_SORT: 'v2ex_topic_reply_sort_v1',
  TOPIC_BODY_READ: 'v2ex_topic_body_read_v1',
  REPLY_LOTTERY_TEMPLATE: 'v2ex_reply_lottery_template_v1',
  FONT_SIZE: 'v2ex_font_size',
  CUSTOM_FONTS: 'v2ex_custom_fonts_v1',
  ACTIVE_CUSTOM_FONT_ID: 'v2ex_active_custom_font_id_v1',
  ACCENT_COLOR: 'v2ex_accent_color',
  EXTERNAL_LINK_MODE: 'v2ex_external_link_mode',
  HAPTICS_ENABLED: 'v2ex_haptics_enabled_v1',
  BG_NOTIFICATIONS_ENABLED: 'v2ex_bg_notifications_enabled',
  NOTIFY_CHECKIN_ENABLED: 'v2ex_notify_checkin_enabled',
  NOTIFY_REPLY_ENABLED: 'v2ex_notify_reply_enabled',
  NOTIFY_COLLECT_ENABLED: 'v2ex_notify_collect_enabled',
  NOTIFY_HOT_TOPICS_ENABLED: 'v2ex_notify_hot_topics_enabled',
  NOTIFY_HOT_TOPICS_COOLDOWN_MINUTES: 'v2ex_notify_hot_topics_cooldown_minutes',
  NOTIFY_QUIET_HOURS_ENABLED: 'v2ex_notify_quiet_hours_enabled',
  NOTIFY_QUIET_HOURS_START_MINUTES: 'v2ex_notify_quiet_hours_start_minutes',
  NOTIFY_QUIET_HOURS_END_MINUTES: 'v2ex_notify_quiet_hours_end_minutes',
  AUTO_CHECKIN_ENABLED: 'v2ex_auto_checkin_enabled',
  AUTO_CHECKIN_LAST_UTC_DATE: 'v2ex_auto_checkin_last_utc_date',
  NODE_TOPICS_WIDGET_CACHE: 'v2ex_node_topics_widget_cache_v1',
  LAST_NOTIFIED_ID: 'v2ex_last_notified_id',
  LAST_NOTIFIED_UNREAD_COUNT: 'v2ex_last_notified_unread_count',
  HOT_TOPICS_SEEN_IDS: 'v2ex_hot_topics_seen_ids_v1',
  HOT_TOPICS_LAST_NOTIFIED_AT: 'v2ex_hot_topics_last_notified_at',
  HOT_TOPICS_PUSH_TOKEN: 'v2ex_hot_topics_push_token_v1',
  HOT_TOPICS_PUSH_SYNCED_HASH: 'v2ex_hot_topics_push_synced_hash_v1',
  SEARCH_HISTORY: 'v2ex_search_history',
  RECENT_PUBLISH_NODES: 'v2ex_recent_publish_nodes_v1',
  RECENT_VISITED_NODES: 'v2ex_recent_visited_nodes_v1',
  FAVORITE_NODES_CACHE: 'v2ex_favorite_nodes_cache_v1',
  CREATE_TOPIC_DRAFT: 'v2ex_create_topic_draft_v1',
  BROWSING_HISTORY: 'v2ex_browsing_history_v1',
  HOME_TABS: 'v2ex_home_tabs',
  HOME_DEFAULT_TAB: 'v2ex_home_default_tab',
  SEARCHED_TAB_NODES: 'v2ex_searched_tab_nodes_v1',
  IMAGE_SERVICE: 'v2ex_image_service',
  IMGUR_CLIENT_ID: 'v2ex_imgur_client_id',
  UPLOADED_IMAGES: 'v2ex_uploaded_images_v1',
  MODERATION: 'v2ex_moderation_v1',
  SYNCED_BLACKLIST: 'v2ex_synced_blacklist_v1',
  BLOCKED_MEMBER_PROFILES: 'v2ex_blocked_member_profiles_v1',
  EULA_ACCEPTED: 'v2ex_eula_accepted_v1',
  ONBOARDING_COMPLETED: 'v2ex_onboarding_completed_v1',
  SEEN_NEW_FEATURES: 'v2ex_seen_new_features_v1',
  ECH_FLOATING_WIDGET_ENABLED: 'v2ex_ech_floating_widget_enabled_v1',
  ECH_FLOATING_WIDGET_ANCHOR: 'v2ex_ech_floating_widget_anchor_v1',
  ECH_FLOATING_WIDGET_SIZE: 'v2ex_ech_floating_widget_size_v1',
  ECH_USE_CUSTOM_ROUTES: 'v2ex_ech_use_custom_routes_v1',
  ECH_ROUTES_URL: 'v2ex_ech_routes_url_v1',
} as const;

let devKeychainReadFailureKeys: Set<string> | null = null;

/** 仅用于开发环境模拟 iOS 锁屏等导致的 Keychain 读取失败。 */
export function setDevKeychainReadFailureKeys(keys: readonly string[] | null): void {
  if (typeof __DEV__ === 'undefined' || !__DEV__) return;
  devKeychainReadFailureKeys = keys && keys.length > 0 ? new Set(keys) : null;
}

export type SecureItemReadResult = { ok: true; value: string | null } | { ok: false };

/**
 * 读取安全存储项，并区分「键不存在（ok: true, value: null）」与「读取异常（如 iOS 锁屏期间 Keychain 不可用，ok: false）」。
 */
export async function readSecureItemResult(key: string): Promise<SecureItemReadResult> {
  if (typeof __DEV__ !== 'undefined' && __DEV__ && devKeychainReadFailureKeys?.has(key)) {
    return { ok: false };
  }
  if (Platform.OS === 'web') {
    try {
      return {
        ok: true,
        value: typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null,
      };
    } catch {
      return { ok: false };
    }
  }
  try {
    return { ok: true, value: await SecureStore.getItemAsync(key) };
  } catch (err) {
    console.warn(`[storage] Failed to read secure item "${key}":`, err);
    return { ok: false };
  }
}

export async function getSecureItem(key: string): Promise<string | null> {
  const result = await readSecureItemResult(key);
  return result.ok ? result.value : null;
}

export async function setSecureItem(key: string, value: string): Promise<void> {
  try {
    await writeCredential(key, value);
  } catch (err) {
    if (Platform.OS !== 'web') console.warn(`[storage] Failed to write secure item "${key}":`, err);
  }
}

// Login and explicit Token logout must report storage failures to the caller.
async function writeCredential(key: string, value: string | null) {
  if (Platform.OS === 'web') {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    return;
  }
  if (value === null) await SecureStore.deleteItemAsync(key);
  else await SecureStore.setItemAsync(key, value);
}

export function writeSavedTokenAccounts(accounts: string | null) {
  return writeCredential(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS, accounts);
}

// Update both keys before publishing the new session. Restore the list if the active key fails.
export async function persistTokenSession(
  token: string | null,
  accounts: string | null,
  isCurrent: () => boolean,
) {
  const previous =
    Platform.OS === 'web'
      ? localStorage.getItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS)
      : await SecureStore.getItemAsync(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS);
  if (!isCurrent()) throw new Error('账号已切换');
  await writeSavedTokenAccounts(accounts);
  try {
    if (!isCurrent()) throw new Error('账号已切换');
    await writeCredential(STORAGE_KEYS.TOKEN, token);
  } catch (error) {
    if (isCurrent()) await writeSavedTokenAccounts(previous);
    throw error;
  }
}

export async function deleteSecureItem(key: string): Promise<void> {
  try {
    await writeCredential(key, null);
  } catch (err) {
    if (Platform.OS !== 'web')
      console.warn(`[storage] Failed to delete secure item "${key}":`, err);
  }
}

export async function getPrefItem(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Batch-read preference keys using AsyncStorage.multiGet with per-key fallback. */
export async function getPrefItems(keys: readonly string[]): Promise<Map<string, string | null>> {
  if (keys.length === 0) {
    return new Map();
  }
  try {
    if (typeof AsyncStorage?.multiGet === 'function') {
      const pairs = await AsyncStorage.multiGet([...keys]);
      return new Map(pairs);
    }
  } catch {
    // Fall back to individual reads if multiGet fails
  }
  const entries = await Promise.all(
    keys.map(async (key) => [key, await getPrefItem(key)] as const),
  );
  return new Map(entries);
}

export async function setPrefItem(
  key: string,
  value: string,
  removedKeys?: number | string | readonly string[],
): Promise<void> {
  try {
    await (cloudEvents.write?.([[key, value]], removedKeys) ?? AsyncStorage.setItem(key, value));
  } catch {
    // ignore
  }
}

export async function deletePrefItem(key: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(key);
  } catch {
    // ignore
  }
}

export function scopedPrefKey(baseKey: string, accountKey: string): string {
  return `${baseKey}::${accountKey}`;
}

export async function getScopedPrefItem(
  baseKey: string,
  accountKey: string,
): Promise<string | null> {
  const scoped = await getPrefItem(scopedPrefKey(baseKey, accountKey));
  if (scoped !== null) {
    return scoped;
  }
  // Only fall back to legacy unscoped keys for guest mode so distinct accounts stay isolated
  if (accountKey === 'guest') {
    return getPrefItem(baseKey);
  }
  return null;
}

/** Batch-read scoped preference keys in a single AsyncStorage.multiGet round trip. */
export async function getScopedPrefItems(
  baseKeys: readonly string[],
  accountKey: string,
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  if (baseKeys.length === 0) {
    return result;
  }

  const keysToRead: string[] = [];
  for (const baseKey of baseKeys) {
    keysToRead.push(scopedPrefKey(baseKey, accountKey));
    if (accountKey === 'guest') {
      keysToRead.push(baseKey);
    }
  }

  const rawMap = await getPrefItems(keysToRead);
  for (const baseKey of baseKeys) {
    const scoped = rawMap.get(scopedPrefKey(baseKey, accountKey)) ?? null;
    if (scoped !== null) {
      result.set(baseKey, scoped);
    } else if (accountKey === 'guest') {
      result.set(baseKey, rawMap.get(baseKey) ?? null);
    } else {
      result.set(baseKey, null);
    }
  }

  return result;
}

export async function setScopedPrefItem(
  baseKey: string,
  accountKey: string,
  value: string,
): Promise<void> {
  await setPrefItem(scopedPrefKey(baseKey, accountKey), value);
}

export async function saveHomeTabs(scope: string, tabs: string, selected: string) {
  const key = scopedPrefKey(STORAGE_KEYS.HOME_TABS, scope);
  const pairs: [string, string][] = [
    [key, tabs],
    [scopedPrefKey(STORAGE_KEYS.HOME_DEFAULT_TAB, scope), selected],
  ];
  await (cloudEvents.write?.(pairs) ?? AsyncStorage.multiSet(pairs));
}

export async function clearAllStorage(): Promise<void> {
  await cloudEvents.reset?.();
  await Promise.all([
    deleteSecureItem(STORAGE_KEYS.TOKEN),
    deleteSecureItem(STORAGE_KEYS.SAVED_TOKEN_ACCOUNTS),
    deleteSecureItem(STORAGE_KEYS.WEB_SESSION),
  ]);

  try {
    await AsyncStorage.clear();
  } catch (err) {
    console.warn('[storage] Failed to clear AsyncStorage:', err);
  }
}
