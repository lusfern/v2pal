import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { Redirect, router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import { SafeScreen } from '@/components/SafeScreen';
import {
  SettingsDivider,
  SettingsNavRow,
  SettingsSection,
} from '@/components/settings/SettingsSectionUi';
import type { FloatingPillSize } from '@/services/ech/floatingState';
import {
  cacheState,
  checkEch,
  echHosts,
  type EchNode,
  type TraceResult,
} from '@/services/ech/request';
import {
  canConfigureRoutesUrl,
  canSelectNode,
  echAvailable,
  echEnabled,
  echStatus,
  getEchCustomRoutesUrl,
  getEchFloatingEnabled,
  getEchFloatingSize,
  getEchUseCustomRoutes,
  hasBuiltInEchRoutesUrl,
  hydrateEchFloatingEnabled,
  request,
  selectNode,
  setEchCustomRoutesUrl,
  setEchEnabled,
  setEchFloatingEnabled,
  setEchFloatingSize,
  setEchUseCustomRoutes,
  subscribeEchState,
  validateEchRoutesUrl,
} from '@/services/ech/transport.native';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { formatRelativeTime } from '@/utils/format';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';

type Action = 'refresh' | 'reselect' | 'select' | 'check';

const labels: Record<TraceResult['state'], string> = {
  encrypted: '已加密',
  plaintext: '未加密',
  unknown: '无法确认',
  failed: '请求失败',
};

const FLOATING_SIZE_OPTIONS: { value: FloatingPillSize; label: string }[] = [
  { value: 'small', label: '小' },
  { value: 'medium', label: '中' },
  { value: 'large', label: '大' },
];

function Elapsed({ start }: { start: number }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, [start]);
  const { colors } = useAppTheme();
  return (
    <Text style={[typography.metadata, styles.tabular, { color: colors.textSecondary }]}>
      {seconds} 秒
    </Text>
  );
}

export default function EchSettings() {
  const { colors } = useAppTheme();
  const [enabled, setEnabled] = useState(echEnabled);
  const [floatingEnabled, setFloatingEnabled] = useState(getEchFloatingEnabled);
  const [floatingSize, setFloatingSize] = useState<FloatingPillSize>(getEchFloatingSize);
  const [useCustomRoutes, setUseCustomRoutesState] = useState(getEchUseCustomRoutes);
  const [customRoutesUrl, setCustomRoutesUrlState] = useState(getEchCustomRoutesUrl);
  const [routesDraft, setRoutesDraft] = useState<string | null>(null);
  const [node, setNode] = useState<EchNode>({});
  const [busy, setBusy] = useState<{ action: Action; start: number }>();
  const [nodeMessage, setNodeMessage] = useState('');
  const [customSourceFailed, setCustomSourceFailed] = useState(false);
  const [results, setResults] = useState<TraceResult[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [checkedAt, setCheckedAt] = useState('');
  const active = useRef<AbortController | null>(null);
  const generation = useRef(0);

  useEffect(() => {
    let mounted = true;
    const initial = generation.current;
    void hydrateEchFloatingEnabled().then((value) => {
      if (mounted) {
        setFloatingEnabled(value);
        setFloatingSize(getEchFloatingSize());
        setUseCustomRoutesState(getEchUseCustomRoutes());
        setCustomRoutesUrlState(getEchCustomRoutesUrl());
      }
    });
    const unsub = subscribeEchState(() => {
      if (mounted) {
        setEnabled(echEnabled());
        setFloatingEnabled(getEchFloatingEnabled());
        setFloatingSize(getEchFloatingSize());
        setUseCustomRoutesState(getEchUseCustomRoutes());
        setCustomRoutesUrlState(getEchCustomRoutesUrl());
      }
    });
    if (echEnabled()) {
      void echStatus('read').then(
        (value) => {
          if (mounted && initial === generation.current) setNode(value);
        },
        () => {
          if (mounted && initial === generation.current) {
            setNodeMessage('读取节点失败，请更新配置。');
          }
        },
      );
    }
    return () => {
      mounted = false;
      unsub();
      active.current?.abort();
    };
  }, []);

  function cancel() {
    generation.current++;
    active.current?.abort();
    active.current = null;
    setBusy(undefined);
  }

  async function run(action: Action, ip = '') {
    if (active.current) return;
    void Haptics.selectionAsync();
    const operation = new AbortController();
    const start = Date.now();
    generation.current++;
    active.current = operation;
    setBusy({ action, start });
    setNodeMessage('');
    if (action === 'check') {
      setResults([]);
      setCheckedAt('');
    }
    try {
      if (action === 'check') {
        await checkEch(request, operation.signal, setResults);
        if (operation.signal.aborted) return;
        setCheckedAt(new Date().toLocaleTimeString());
        const current = await echStatus('read');
        if (!operation.signal.aborted) setNode(current);
        return;
      }
      const current = await (action === 'select' ? selectNode(ip) : echStatus(action));
      if (operation.signal.aborted) return;
      setNode(current);
      if (action === 'refresh' || action === 'reselect') {
        const degraded =
          Boolean(current.cache?.failed) ||
          current.cache?.source === 'doh' ||
          current.cache?.source === 'retry';
        setCustomSourceFailed(useCustomRoutes && Boolean(customRoutesUrl) && degraded);
      }
      const elapsed = ((Date.now() - start) / 1000).toFixed(1);
      const count = current.nodes?.length;
      const changed = node.manual && !current.manual && action !== 'select';
      if (action === 'select') {
        toastSuccess(ip ? '已切换到手动节点' : '已恢复自动优选');
      } else {
        const summary = count ? `${count}/${current.total} 个节点可用` : '';
        const title =
          current.cache?.source === 'doh'
            ? '已切换至备用 DoH'
            : current.cache?.source === 'retry'
              ? '主源不可用，已通过握手自愈公钥'
              : current.cache?.failed
                ? '更新失败，已使用旧配置'
                : action === 'refresh'
                  ? '配置已更新'
                  : '测速完成';
        const detail = [
          summary,
          `用时 ${elapsed} 秒`,
          changed ? '原节点不可用，已恢复自动优选' : '',
        ]
          .filter(Boolean)
          .join(' · ');
        toastSuccess(title, { message: detail });
        if (current.cache?.failed || changed) {
          setNodeMessage(`${title}（${detail}）`);
        }
      }
    } catch {
      if (operation.signal.aborted) return;
      const failText =
        action === 'check'
          ? '无法读取当前节点，请重新测速'
          : action === 'select'
            ? '节点已失效，请重新测速'
            : action === 'refresh'
              ? '更新失败，请检查网络或稍后重试'
              : '未能完成测速，请更新配置后重试';
      toastError(failText);
      if (action === 'reselect' || action === 'refresh' || action === 'select') {
        setNodeMessage(failText);
      }
      if ((action === 'refresh' || action === 'reselect') && useCustomRoutes && customRoutesUrl) {
        setCustomSourceFailed(true);
      }
      const current = await echStatus('read').catch(() => ({}));
      if (!operation.signal.aborted) setNode(current);
    } finally {
      if (!operation.signal.aborted) {
        active.current = null;
        setBusy(undefined);
      }
    }
  }

  function handleToggleFloating(value: boolean) {
    void Haptics.selectionAsync();
    setFloatingEnabled(value);
    void setEchFloatingEnabled(value);
  }

  function handleSelectFloatingSize(size: FloatingPillSize) {
    if (size === floatingSize) return;
    void Haptics.selectionAsync();
    setFloatingSize(size);
    void setEchFloatingSize(size);
  }

  async function handleToggleCustomRoutes(value: boolean) {
    void Haptics.selectionAsync();
    try {
      await setEchUseCustomRoutes(value);
      setUseCustomRoutesState(value);
      setCustomSourceFailed(false);
      if (!value) {
        setRoutesDraft(null);
        setNode({});
        setExpanded(false);
        toastSuccess('已切换为默认路由源');
        if (enabled && hasBuiltInEchRoutesUrl) {
          void run('refresh');
        }
      } else if (customRoutesUrl) {
        setNode({});
        setExpanded(false);
        toastSuccess('已切换为自定义路由源');
        if (enabled) {
          void run('refresh');
        }
      }
    } catch {
      toastError('切换路由源失败，请稍后重试');
    }
  }

  async function handleSaveRoutesUrl(nextRaw: string) {
    const check = validateEchRoutesUrl(nextRaw);
    if (!check.valid || !check.normalized) {
      Alert.alert('路由地址格式无效', check.error ?? '请输入有效的 HTTPS 路由地址');
      return;
    }
    try {
      const saved = await setEchCustomRoutesUrl(check.normalized);
      setCustomRoutesUrlState(saved);
      setRoutesDraft(null);
      setCustomSourceFailed(false);
      setNode({});
      setExpanded(false);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      toastSuccess('自定义路由源已保存');
      if (enabled) {
        void run('refresh');
      }
    } catch (err) {
      toastError('保存失败', err instanceof Error ? err.message : '请稍后重试');
    }
  }

  function toggle(value: boolean) {
    void Haptics.selectionAsync();
    let disabledProxy = false;
    try {
      disabledProxy = setEchEnabled(value);
    } catch {
      Alert.alert('无法保存 ECH 设置', '请检查本机存储空间后重试。');
      return;
    }
    cancel();
    setEnabled(value);
    setNode({});
    setExpanded(false);
    setNodeMessage('');
    setResults([]);
    setCheckedAt('');
    if (value && disabledProxy) {
      toastInfo('已开启 ECH', '已自动关闭自定义代理');
    }
    if (value) void run('reselect');
  }

  if (!echAvailable) return <Redirect href="/" />;

  const note = [typography.metadata, { color: colors.textSecondary }];
  const body = [typography.body, { color: colors.textPrimary }];
  const dangerColor = colors.isDark ? '#FF453A' : '#FF3B30';
  const checking = busy?.action === 'check';
  const encrypted = results.filter((r) => r.state === 'encrypted').length;
  const count = echHosts.length;
  const nodes = node.nodes ?? [];
  const draftRoutesUrl = routesDraft ?? customRoutesUrl;
  const routesValidation = validateEchRoutesUrl(draftRoutesUrl);
  const hasUnsavedRoutesUrl = draftRoutesUrl.trim() !== customRoutesUrl;
  const customSourceUnavailableText =
    useCustomRoutes && !routesValidation.valid && draftRoutesUrl.trim()
      ? (routesValidation.error ?? '自定义路由源地址无效')
      : useCustomRoutes && enabled && customRoutesUrl && !hasUnsavedRoutesUrl
        ? node.cache?.source === 'doh'
          ? '自定义路由源不可用，当前已切换至阿里 DoH'
          : node.cache?.source === 'retry'
            ? '自定义路由源不可用，当前使用本地 IP'
            : node.cache?.failed || customSourceFailed
              ? '自定义路由源不可用，请检查地址或网络'
              : ''
        : '';

  const traceColor = (state: TraceResult['state']) => {
    switch (state) {
      case 'encrypted':
        return colors.success;
      case 'plaintext':
        return colors.warning;
      case 'failed':
        return dangerColor;
      default:
        return colors.textSecondary;
    }
  };

  const indicator = (selected: boolean) => (
    <Ionicons
      name={selected ? 'checkmark-circle' : 'ellipse-outline'}
      size={21}
      color={selected ? colors.brand : colors.textTertiary}
    />
  );

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: 'ECH' }} />
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '关闭',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: () => router.back(),
            },
          ]}
        />
      ) : null}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <SettingsSection title="网络配置">
          <SettingsNavRow
            title="启用 ECH"
            icon="shield-checkmark-outline"
            trailing={
              <Switch
                accessibilityLabel="启用 ECH"
                value={enabled}
                onValueChange={toggle}
                trackColor={{ false: colors.surface2, true: colors.brand }}
                ios_backgroundColor={colors.surface2}
              />
            }
          />
        </SettingsSection>

        {enabled && (
          <>
            <SettingsSection title="节点与测速">
              <View style={styles.row}>
                <View style={styles.fill}>
                  <Text style={note}>{node.manual ? '手动节点' : '自动优选'}</Text>
                  <Text selectable numberOfLines={1} ellipsizeMode="middle" style={body}>
                    {node.ip ?? '暂无可用节点'}
                  </Text>
                </View>
                {node.latency != null && (
                  <Text style={[body, styles.tabular]}>{node.latency} ms</Text>
                )}
              </View>
              {!!nodeMessage && (
                <Text accessibilityLiveRegion="polite" style={note}>
                  {nodeMessage}
                </Text>
              )}
              <SettingsDivider />
              <SettingsNavRow
                icon="pulse-outline"
                title={busy?.action === 'reselect' ? '正在测速…' : '重新测速'}
                value={
                  busy?.action === 'reselect'
                    ? undefined
                    : nodes.length
                      ? `${nodes.length} 个可用`
                      : undefined
                }
                trailing={
                  busy?.action === 'reselect' ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : undefined
                }
                trailingIcon={null}
                disabled={!!busy}
                dimWhenDisabled
                onPress={() => void run('reselect')}
              />
              {canSelectNode && nodes.length > 0 && (
                <>
                  <SettingsDivider />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded }}
                    style={styles.choice}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setExpanded((prev) => !prev);
                    }}
                  >
                    <Text style={[body, styles.fill]}>选择节点</Text>
                    <Ionicons
                      name={expanded ? 'chevron-up' : 'chevron-down'}
                      size={17}
                      color={colors.textSecondary}
                    />
                  </Pressable>
                  {expanded &&
                    [{ ip: '', latency: 0 }, ...nodes].map((n) => {
                      const selected = n.ip ? !!node.manual && node.ip === n.ip : !node.manual;
                      return (
                        <Pressable
                          key={n.ip || 'auto'}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: selected, disabled: !!busy }}
                          disabled={!!busy || selected}
                          style={({ pressed }) => [
                            styles.choice,
                            { opacity: pressed ? 0.6 : 1 },
                          ]}
                          // eslint-disable-next-line react-hooks/refs
                          onPress={() => void run('select', n.ip)}
                        >
                          {indicator(selected)}
                          <Text
                            numberOfLines={1}
                            ellipsizeMode="middle"
                            style={[body, styles.fill]}
                          >
                            {n.ip || '自动优选'}
                          </Text>
                          {!!n.ip && (
                            <Text style={[note, styles.tabular]}>{n.latency} ms</Text>
                          )}
                        </Pressable>
                      );
                    })}
                </>
              )}
            </SettingsSection>

            <SettingsSection title="连接检测与配置">
              <SettingsNavRow
                icon="shield-checkmark-outline"
                title={checking ? '停止检测' : results.length ? '重新检测' : '检测 ECH'}
                disabled={!!busy && !checking}
                dimWhenDisabled
                onPress={
                  checking
                    ? () => {
                        void Haptics.selectionAsync();
                        cancel();
                      }
                    : () => void run('check')
                }
                trailingIcon={null}
                value={
                  checkedAt
                    ? `${encrypted}/${count} 已加密`
                    : checking
                      ? `${results.length}/${count}`
                      : '尚未检测'
                }
              />
              {checking && busy && (
                <View style={styles.row} accessibilityLiveRegion="polite">
                  <ActivityIndicator size="small" color={colors.brand} />
                  <Text style={[note, styles.fill]}>
                    正在检测 {echHosts[results.length] ?? ''}（
                    {Math.min(results.length + 1, count)}/{count}）
                  </Text>
                  <Elapsed start={busy.start} />
                </View>
              )}
              {results.map((r) => (
                <View key={r.host} style={styles.row}>
                  <View style={styles.fill}>
                    <Text style={body}>{r.host}</Text>
                    {!!r.details && <Text style={note}>{r.details}</Text>}
                  </View>
                  <Text style={[typography.metadata, { color: traceColor(r.state) }]}>
                    {labels[r.state]}
                  </Text>
                </View>
              ))}
              {!!checkedAt && <Text style={note}>上次检测 {checkedAt}</Text>}

              <SettingsDivider />

              {node.cache ? (
                <>
                  <View style={styles.row}>
                    <Text style={[body, styles.fill]}>配置来源</Text>
                    <Text style={note}>
                      {!node.cache.saved
                        ? '仅内存'
                        : node.cache.source === 'retry'
                          ? '握手自愈（本地 IP）'
                          : node.cache.source === 'doh'
                            ? '阿里 DoH'
                            : node.cache.local
                              ? '本地缓存'
                              : useCustomRoutes && customRoutesUrl
                                ? '自定义源'
                                : '默认源'}
                    </Text>
                  </View>
                  <View style={styles.row}>
                    <Text style={[body, styles.fill]}>配置状态</Text>
                    <Text style={note}>{cacheState(node.cache, !!node.ip)}</Text>
                  </View>
                </>
              ) : (
                <Text style={note}>暂无本地配置</Text>
              )}

              <SettingsDivider />

              <SettingsNavRow
                icon="refresh-outline"
                title={busy?.action === 'refresh' ? '正在更新并测速…' : '更新配置'}
                value={
                  busy?.action === 'refresh'
                    ? undefined
                    : node.cache?.fetched
                      ? formatRelativeTime(Math.floor(node.cache.fetched / 1000))
                      : undefined
                }
                trailing={
                  busy?.action === 'refresh' ? (
                    <ActivityIndicator size="small" color={colors.brand} />
                  ) : undefined
                }
                trailingIcon={null}
                disabled={!!busy}
                dimWhenDisabled
                onPress={() => void run('refresh')}
              />
            </SettingsSection>
          </>
        )}

        {canConfigureRoutesUrl && (
          <SettingsSection title="自定义路由源">
            <SettingsNavRow
              title="使用自定义源"
              icon="link-outline"
              trailing={
                <Switch
                  accessibilityLabel="自定义路由源"
                  value={useCustomRoutes}
                  disabled={!!busy}
                  onValueChange={(val) => void handleToggleCustomRoutes(val)}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              }
            />
            {useCustomRoutes && (
              <>
                <TextInput
                  value={draftRoutesUrl}
                  onChangeText={setRoutesDraft}
                  placeholder="https://..."
                  placeholderTextColor={colors.textTertiary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  editable={!busy}
                  style={[
                    styles.urlInput,
                    {
                      color: colors.textPrimary,
                      backgroundColor: colors.surface2,
                      borderColor: customSourceUnavailableText ? dangerColor : colors.divider,
                    },
                  ]}
                />
                {!!customSourceUnavailableText && (
                  <View style={styles.errorRow} accessibilityLiveRegion="polite">
                    <Ionicons name="alert-circle-outline" size={15} color={dangerColor} />
                    <Text style={[typography.metadata, styles.fill, { color: dangerColor }]}>
                      {customSourceUnavailableText}
                    </Text>
                  </View>
                )}
                <View style={styles.urlActions}>
                  <Pressable
                    accessibilityRole="button"
                    disabled={
                      !!busy ||
                      !hasUnsavedRoutesUrl ||
                      !draftRoutesUrl.trim() ||
                      !routesValidation.valid
                    }
                    style={({ pressed }) => [
                      styles.urlButton,
                      {
                        backgroundColor: colors.brand,
                        opacity:
                          !!busy ||
                          !hasUnsavedRoutesUrl ||
                          !draftRoutesUrl.trim() ||
                          !routesValidation.valid
                            ? 0.45
                            : pressed
                              ? 0.78
                              : 1,
                      },
                    ]}
                    onPress={() => void handleSaveRoutesUrl(draftRoutesUrl)}
                  >
                    <Text style={[typography.metadata, styles.urlButtonPrimaryText]}>
                      保存并更新
                    </Text>
                  </Pressable>
                </View>
              </>
            )}
          </SettingsSection>
        )}

        <SettingsSection title="快捷浮窗">
          <SettingsNavRow
            title="显示快捷浮窗"
            icon="radio-button-on-outline"
            trailing={
              <Switch
                accessibilityLabel="显示快捷浮窗"
                value={floatingEnabled}
                onValueChange={handleToggleFloating}
                trackColor={{ false: colors.surface2, true: colors.brand }}
                ios_backgroundColor={colors.surface2}
              />
            }
          />
          {floatingEnabled && (
            <>
              <SettingsDivider />
              <SettingsNavRow
                title="浮窗大小"
                icon="resize-outline"
                trailing={
                  <View style={[styles.sizeGroup, { backgroundColor: colors.surface2 }]}>
                    {FLOATING_SIZE_OPTIONS.map((option) => {
                      const active = floatingSize === option.value;
                      return (
                        <Pressable
                          key={option.value}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: active }}
                          onPress={() => handleSelectFloatingSize(option.value)}
                          style={({ pressed }) => [
                            styles.sizeOption,
                            active && { backgroundColor: colors.brand },
                            pressed && !active && { opacity: 0.7 },
                          ]}
                        >
                          <Text
                            style={[
                              typography.metadata,
                              styles.sizeOptionText,
                              { color: active ? '#FFFFFF' : colors.textSecondary },
                            ]}
                          >
                            {option.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                }
              />
            </>
          )}
        </SettingsSection>
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, paddingBottom: 40 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 },
  fill: { flex: 1, gap: spacing.xs },
  tabular: { fontVariant: ['tabular-nums'] },
  urlInput: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 13,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  urlActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  urlButton: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
  },
  urlButtonPrimaryText: {
    color: '#FFFFFF',
    fontWeight: '600',
  },
  sizeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.pill,
    padding: 2,
    gap: 2,
  },
  sizeOption: {
    minWidth: 34,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sizeOptionText: {
    fontWeight: '600',
  },
});
