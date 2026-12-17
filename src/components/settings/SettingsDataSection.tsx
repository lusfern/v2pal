import { useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Platform, Text } from 'react-native';

import { CloudEnabledLabel } from '@/components/CloudStartup';
import {
  SettingsDivider,
  SettingsNavRow,
  SettingsSection,
} from '@/components/settings/SettingsSectionUi';
import { computeModerationSummaryCount } from '@/components/settings/settingsSummaryUtils';
import { useAuth, useRateLimit } from '@/store/AuthProvider';
import { useModeration } from '@/store/ModerationProvider';
import { useAppTheme } from '@/theme/ThemeProvider';
import { typography } from '@/theme/tokens';
import { formatBytes, getLastStorageBreakdown, inspectAppStorageAsync } from '@/utils/storageCache';

export function SettingsDataSection() {
  const { colors } = useAppTheme();
  const { hasToken } = useAuth();
  const rateLimit = useRateLimit();
  const queryClient = useQueryClient();
  const {
    blockedUsers,
    hiddenTopics,
    syncedBlockedMemberIds,
    syncedIgnoredTopicIds,
    blockedMemberProfiles,
  } = useModeration();

  const moderationCount = useMemo(
    () =>
      computeModerationSummaryCount({
        blockedUsers,
        hiddenTopics,
        syncedBlockedMemberIds,
        syncedIgnoredTopicIds,
        blockedMemberProfiles,
      }),
    [
      blockedMemberProfiles,
      blockedUsers,
      hiddenTopics,
      syncedBlockedMemberIds,
      syncedIgnoredTopicIds,
    ],
  );

  const [cacheSizeLabel, setCacheSizeLabel] = useState<string>(() => {
    const cached = getLastStorageBreakdown();
    return cached ? formatBytes(cached.clearableBytes) : '计算中…';
  });

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      let timerId: ReturnType<typeof setTimeout> | null = null;

      const cached = getLastStorageBreakdown();
      if (cached) {
        setCacheSizeLabel(formatBytes(cached.clearableBytes));
      }

      const rafId = requestAnimationFrame(() => {
        timerId = setTimeout(() => {
          if (cancelled) return;

          void inspectAppStorageAsync(queryClient).then((breakdown) => {
            if (!cancelled) {
              setCacheSizeLabel(formatBytes(breakdown.clearableBytes));
            }
          });
        }, 160);
      });

      return () => {
        cancelled = true;
        cancelAnimationFrame(rafId);
        if (timerId !== null) {
          clearTimeout(timerId);
        }
      };
    }, [queryClient]),
  );

  const handleOpenStorage = () => {
    void Haptics.selectionAsync();
    router.push('/storage');
  };

  return (
    <SettingsSection title="数据与安全">
      {Platform.OS === 'ios' && (
        <>
          <SettingsNavRow
            icon="cloud-outline"
            title="iCloud 同步"
            value={
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                <CloudEnabledLabel />
              </Text>
            }
            onPress={() => {
              void Haptics.selectionAsync();
              router.push('/icloud');
            }}
          />
          <SettingsDivider />
        </>
      )}

      <SettingsNavRow
        icon="shield-checkmark-outline"
        title="屏蔽管理"
        value={moderationCount > 0 ? `${moderationCount} 项` : '无'}
        onPress={() => {
          void Haptics.selectionAsync();
          router.push('/moderation');
        }}
      />

      <SettingsDivider />

      <SettingsNavRow
        icon="trash-bin-outline"
        title="清理缓存"
        value={cacheSizeLabel}
        onPress={handleOpenStorage}
      />

      {hasToken && rateLimit ? (
        <>
          <SettingsDivider />
          <SettingsNavRow
            icon="speedometer-outline"
            title="API 剩余配额"
            value={`${rateLimit.remaining} / ${rateLimit.limit}（每小时）`}
            trailingIcon={null}
          />
        </>
      ) : null}
    </SettingsSection>
  );
}
