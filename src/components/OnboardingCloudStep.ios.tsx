import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useState } from 'react';
import { ActivityIndicator, StyleSheet, Switch, Text, View } from 'react-native';

import { CLOUD_SYNC_OPTIONS, toggleCloudOption } from '@/components/CloudScreen.ios';
import { CloudHeroBadge } from '@/components/OnboardingMotion';
import { useCloudStatus } from '@/services/cloud/sync.ios';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';

const DEFAULT_SYNC_PREVIEW_LABELS = [
  '外观与个性化',
  '首页标签配置',
  '已上传图库',
  '发帖草稿',
] as const;

export default function OnboardingCloudStep({ brandColor }: { brandColor: string }) {
  const { colors } = useAppTheme();
  const { config, busy, error, ready } = useCloudStatus();
  const { enabled, groups, last } = config;
  const [pulseCount, setPulseCount] = useState(0);
  const disabled = busy || !ready;

  const statusText = busy
    ? '正在同步…'
    : error
      ? error
      : enabled
        ? last
          ? `上次同步 ${new Date(last).toLocaleString('zh-CN')}`
          : '已开启，将在设备间自动同步'
        : '使用私有 iCloud 空间同步，无需第三方服务器';

  const handleToggleMaster = (next: boolean) => {
    if (disabled) return;
    void Haptics.selectionAsync();
    if (next) {
      setPulseCount((c) => c + 1);
    }
    toggleCloudOption('enabled', next);
  };

  return (
    <View style={styles.contentColumn}>
      <View style={styles.header}>
        <CloudHeroBadge
          enabled={enabled}
          busy={busy}
          pulseTrigger={pulseCount}
          brandColor={brandColor}
        />
        <Text style={[styles.title, { color: colors.textPrimary }]}>iCloud 同步</Text>
        <Text style={[typography.metadata, { color: colors.textSecondary }]}>
          在你的 Apple 设备间自动同步偏好与常用数据
        </Text>
      </View>

      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.switchRow}>
          <View style={styles.switchMeta}>
            <Text style={[typography.body, styles.rowTitle, { color: colors.textPrimary }]}>
              iCloud 同步
            </Text>
            <Text
              style={[
                typography.metadata,
                { color: error && !busy ? colors.alert : colors.textTertiary },
              ]}
            >
              {statusText}
            </Text>
          </View>
          {busy ? <ActivityIndicator size="small" color={brandColor} /> : null}
          <Switch
            accessibilityLabel="iCloud 同步"
            value={enabled}
            disabled={disabled}
            onValueChange={handleToggleMaster}
            trackColor={{ false: colors.surface2, true: brandColor }}
            ios_backgroundColor={colors.surface2}
          />
        </View>

        {!enabled ? (
          <View style={[styles.previewBlock, { borderTopColor: colors.divider }]}>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              开启后默认同步以下内容：
            </Text>
            <View style={styles.previewList}>
              {DEFAULT_SYNC_PREVIEW_LABELS.map((label) => (
                <View key={label} style={styles.previewItemRow}>
                  <Ionicons name="checkmark-circle" size={15} color={brandColor} />
                  <Text style={[typography.metadata, { color: colors.textPrimary }]}>{label}</Text>
                </View>
              ))}
            </View>
            <Text style={[typography.metadata, styles.footnote, { color: colors.textTertiary }]}>
              开启后可自由增减同步项，随时可在「设置 → iCloud 同步」中调整
            </Text>
          </View>
        ) : (
          <View style={[styles.subSwitchGroup, { borderTopColor: colors.divider }]}>
            {CLOUD_SYNC_OPTIONS.map(([key, label]) => (
              <View key={key} style={styles.subSwitchRow}>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>{label}</Text>
                <Switch
                  accessibilityLabel={label}
                  value={groups[key]}
                  disabled={disabled}
                  onValueChange={(next) => {
                    void Haptics.selectionAsync();
                    toggleCloudOption(key, next);
                  }}
                  trackColor={{ false: colors.surface2, true: brandColor }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>
            ))}
            <Text style={[typography.metadata, styles.footnote, { color: colors.textTertiary }]}>
              随时可在「设置 → iCloud 同步」查看云端空间或管理更多选项。
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  contentColumn: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    gap: spacing.md,
  },
  header: {
    alignItems: 'center',
    gap: 5,
    paddingBottom: spacing.xs,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    gap: spacing.md,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
  },
  switchMeta: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontWeight: '500',
  },
  previewBlock: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
    gap: spacing.xs,
  },
  previewList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
    paddingTop: 2,
  },
  previewItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: '45%',
  },
  subSwitchGroup: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
    paddingLeft: spacing.sm,
    gap: spacing.sm,
  },
  subSwitchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  footnote: {
    paddingTop: 2,
    lineHeight: 18,
  },
});
