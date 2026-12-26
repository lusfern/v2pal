export const NEW_FEATURE_IDS = {
  SETTINGS_HOME_HEADER_ACTIONS: 'settings.home_header_actions',
  SETTINGS_TAB_BAR: 'settings.tab_bar',
} as const;

export type NewFeatureId = (typeof NEW_FEATURE_IDS)[keyof typeof NEW_FEATURE_IDS];

export interface NewFeatureConfig {
  /** 仅在该应用版本号下显示（例如 '1.13.0'） */
  targetVersion: string;
  /** 是否允许在热更新（OTA）后的版本显示，默认 false（仅原生首发包显示） */
  allowOta?: boolean;
}

export const NEW_FEATURE_CONFIG: Record<NewFeatureId, NewFeatureConfig> = {
  [NEW_FEATURE_IDS.SETTINGS_HOME_HEADER_ACTIONS]: {
    targetVersion: '1.13.0',
  },
  [NEW_FEATURE_IDS.SETTINGS_TAB_BAR]: {
    targetVersion: '1.13.0',
  },
};

export const ALL_NEW_FEATURE_IDS: readonly NewFeatureId[] = Object.values(NEW_FEATURE_IDS);

export interface NewFeatureRuntimeContext {
  appVersion: string | null | undefined;
  isOtaUpdate: boolean;
  ignoreVersionGate?: boolean;
}

export function isNewFeatureEligibleForRuntime(
  featureId: NewFeatureId,
  runtime: NewFeatureRuntimeContext,
): boolean {
  if (runtime.ignoreVersionGate) {
    return true;
  }

  const config = NEW_FEATURE_CONFIG[featureId];
  if (!config) {
    return false;
  }

  if (runtime.isOtaUpdate && !config.allowOta) {
    return false;
  }

  const currentVersion = runtime.appVersion?.trim() ?? '';
  const targetVersion = config.targetVersion.trim();
  if (!currentVersion || !targetVersion) {
    return false;
  }

  return currentVersion === targetVersion;
}

export function parseSeenNewFeatures(raw: string | null): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    const result = new Set<string>();
    for (const item of parsed) {
      if (typeof item === 'string' && item.trim().length > 0) {
        result.add(item);
      }
    }
    return result;
  } catch {
    return new Set();
  }
}

export function serializeSeenNewFeatures(seen: ReadonlySet<string>): string {
  return JSON.stringify(Array.from(seen));
}

export function markNewFeatureSeenInSet(seen: Set<string>, featureId: NewFeatureId): boolean {
  if (seen.has(featureId)) {
    return false;
  }
  seen.add(featureId);
  return true;
}

/**
 * 在本地持久化状态完成水合（hydrate）前返回 false，
 * 避免已经点击过的用户在冷启动刚进入页面时短暂闪烁「NEW」标志；
 * 同时受目标版本号与非热更新（OTA）版本门控约束。
 */
export function isNewFeatureBadgeVisible(
  featureId: NewFeatureId,
  seen: ReadonlySet<string>,
  hydrated: boolean,
  runtime: NewFeatureRuntimeContext,
): boolean {
  if (!hydrated) return false;
  if (!isNewFeatureEligibleForRuntime(featureId, runtime)) return false;
  return !seen.has(featureId);
}

export function hasAnyVisibleNewFeatureBadge(
  featureIds: readonly NewFeatureId[],
  seen: ReadonlySet<string>,
  hydrated: boolean,
  runtime: NewFeatureRuntimeContext,
): boolean {
  if (!hydrated) return false;
  for (const id of featureIds) {
    if (isNewFeatureEligibleForRuntime(id, runtime) && !seen.has(id)) {
      return true;
    }
  }
  return false;
}
