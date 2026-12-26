import Ionicons from '@react-native-vector-icons/ionicons';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from '@/utils/haptics';
import { Redirect, router, Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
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
import {
  getProxyProfileDisplayName,
  readProxyProfilePassword,
  readProxyProfilesState,
  removeProxyProfile,
  resolveProfileDraftForNative,
  upsertProxyProfile,
  writeProxyProfilesState,
  type ProxyProfile,
  type ProxyProfilesState,
} from '@/services/proxy/profiles';
import {
  getProxyConfig,
  parseProxyUrlInput,
  proxyAvailable,
  proxyEnabled,
  saveProxyConfig,
  setProxyEnabled,
  subscribeProxyState,
  supportsHttpsProxy,
  testProxyConnection,
  validateProxyConfig,
  type ProxyDraft,
  type ProxyScheme,
  type ProxyTestResult,
} from '@/services/proxy/transport.native';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing, typography } from '@/theme/tokens';
import { toastError, toastInfo, toastSuccess } from '@/utils/toast';

const SCHEME_OPTIONS: { value: ProxyScheme; label: string }[] = [
  { value: 'http', label: 'HTTP' },
  { value: 'https', label: 'HTTPS' },
  { value: 'socks5', label: 'SOCKS5' },
];

export default function ProxySettings() {
  const { colors } = useAppTheme();
  const [enabled, setEnabled] = useState<boolean>(() => proxyEnabled());
  const [profilesState, setProfilesState] = useState<ProxyProfilesState>({
    profiles: [],
    selectedId: null,
  });
  const [hydrated, setHydrated] = useState<boolean>(false);
  const [batchTesting, setBatchTesting] = useState<boolean>(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [profileLatencies, setProfileLatencies] = useState<Record<string, ProxyTestResult>>({});
  const mountedRef = useRef<boolean>(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Add / Edit modal state
  const [editorOpen, setEditorOpen] = useState<boolean>(false);
  const [editingProfile, setEditingProfile] = useState<ProxyProfile | null>(null);
  const [draftName, setDraftName] = useState<string>('');
  const [draftScheme, setDraftScheme] = useState<ProxyScheme>('http');
  const [draftHost, setDraftHost] = useState<string>('');
  const [draftPort, setDraftPort] = useState<string>('');
  const [draftUsername, setDraftUsername] = useState<string>('');
  const [draftPassword, setDraftPassword] = useState<string>('');
  const [passwordTouched, setPasswordTouched] = useState<boolean>(false);
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [showValidationError, setShowValidationError] = useState<boolean>(false);
  const [editorTesting, setEditorTesting] = useState<boolean>(false);
  const [editorTestResult, setEditorTestResult] = useState<ProxyTestResult | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const editorSessionRef = useRef<number>(0);
  const passwordEditedRef = useRef<boolean>(false);

  useEffect(() => {
    if (!proxyAvailable) return;
    let alive = true;
    void readProxyProfilesState(getProxyConfig()).then((loaded) => {
      if (!alive) return;
      setProfilesState(loaded);
      setHydrated(true);
    });
    const unsub = subscribeProxyState(() => {
      setEnabled(proxyEnabled());
    });
    return () => {
      alive = false;
      unsub();
    };
  }, []);

  if (!proxyAvailable) return <Redirect href="/" />;

  const selectedProfile =
    profilesState.profiles.find((p) => p.id === profilesState.selectedId) ?? null;

  async function syncProfileToNative(profile: ProxyProfile): Promise<void> {
    if (profile.scheme === 'https' && !supportsHttpsProxy) {
      throw new Error('HTTPS 代理需要 iOS 17 及以上版本，请改用 HTTP 或 SOCKS5');
    }
    const nativeDraft = await resolveProfileDraftForNative(profile);
    saveProxyConfig(nativeDraft);
  }

  async function handleToggle(nextValue: boolean) {
    void Haptics.selectionAsync();
    if (nextValue) {
      if (!selectedProfile) {
        toastInfo('请先添加代理');
        openAddEditor();
        return;
      }
      try {
        await syncProfileToNative(selectedProfile);
      } catch (err) {
        toastError('无法开启代理', err instanceof Error ? err.message : '请检查代理配置');
        return;
      }
    }
    try {
      const result = setProxyEnabled(nextValue);
      setEnabled(result.enabled);
      if (result.enabled && result.disabledEch) {
        toastInfo('已开启网络代理', '已自动关闭 ECH');
      } else if (result.enabled) {
        toastSuccess('网络代理已开启');
      } else {
        toastInfo('网络代理已关闭');
      }
    } catch (err) {
      toastError('切换失败', err instanceof Error ? err.message : '请检查代理配置');
    }
  }

  async function handleSelectProfile(profile: ProxyProfile) {
    if (profile.id === profilesState.selectedId) return;
    void Haptics.selectionAsync();
    try {
      await syncProfileToNative(profile);
      const nextState: ProxyProfilesState = {
        ...profilesState,
        selectedId: profile.id,
      };
      setProfilesState(nextState);
      await writeProxyProfilesState(nextState);
      if (enabled) {
        toastSuccess('已切换代理', { message: getProxyProfileDisplayName(profile) });
      }
    } catch (err) {
      toastError('切换失败', err instanceof Error ? err.message : '无法应用该代理配置');
    }
  }

  async function handleTestAllProfiles() {
    const list = profilesState.profiles;
    if (list.length === 0 || batchTesting) return;
    void Haptics.selectionAsync();
    setBatchTesting(true);
    setBatchProgress({ done: 0, total: list.length });

    let done = 0;
    let okCount = 0;
    let singleResult: ProxyTestResult | undefined;

    await Promise.all(
      list.map(async (profile) => {
        let result: ProxyTestResult;
        if (profile.scheme === 'https' && !supportsHttpsProxy) {
          result = {
            ok: false,
            latencyMs: 0,
            status: 0,
            error: 'HTTPS 代理需要 iOS 17 及以上版本',
          };
        } else {
          try {
            const nativeDraft = await resolveProfileDraftForNative(profile);
            result = await testProxyConnection(nativeDraft);
          } catch (err) {
            result = {
              ok: false,
              latencyMs: 0,
              status: 0,
              error: err instanceof Error ? err.message : '无法通过代理访问 V2EX',
            };
          }
        }
        if (list.length === 1) singleResult = result;
        if (result.ok) okCount += 1;
        done += 1;
        if (!mountedRef.current) return;
        setProfileLatencies((prev) => ({ ...prev, [profile.id]: result }));
        setBatchProgress({ done, total: list.length });
      }),
    );

    if (!mountedRef.current) return;
    setBatchTesting(false);
    setBatchProgress(null);

    if (list.length === 1 && singleResult) {
      if (singleResult.ok) {
        toastSuccess('连接测试通过', { message: `延迟 ${singleResult.latencyMs} ms` });
      } else {
        toastError('连接测试失败', singleResult.error || '无法通过代理访问 V2EX');
      }
    } else if (okCount === list.length) {
      toastSuccess('批量测试完成', { message: `全部 ${list.length} 个代理可用` });
    } else if (okCount === 0) {
      toastError('批量测试完成', `全部 ${list.length} 个代理连接失败`);
    } else {
      toastInfo('批量测试完成', `${okCount}/${list.length} 个代理可用`);
    }
  }

  function openAddEditor() {
    void Haptics.selectionAsync();
    editorSessionRef.current += 1;
    passwordEditedRef.current = false;
    setEditingProfile(null);
    setDraftName('');
    setDraftScheme('http');
    setDraftHost('');
    setDraftPort('');
    setDraftUsername('');
    setDraftPassword('');
    setPasswordTouched(true);
    setShowPassword(false);
    setShowValidationError(false);
    setEditorTestResult(null);
    setEditorOpen(true);
  }

  function openEditEditor(profile: ProxyProfile) {
    void Haptics.selectionAsync();
    const sessionId = ++editorSessionRef.current;
    passwordEditedRef.current = false;
    setEditingProfile(profile);
    setDraftName(profile.name);
    setDraftScheme(profile.scheme);
    setDraftHost(profile.host);
    setDraftPort(String(profile.port));
    setDraftUsername(profile.username);
    setDraftPassword('');
    setPasswordTouched(!profile.hasPassword);
    setShowPassword(false);
    setShowValidationError(false);
    setEditorTestResult(null);
    setEditorOpen(true);

    if (profile.hasPassword) {
      void readProxyProfilePassword(profile.id).then((secret) => {
        if (!mountedRef.current || editorSessionRef.current !== sessionId || passwordEditedRef.current) {
          return;
        }
        if (secret) {
          setDraftPassword(secret);
          setPasswordTouched(true);
        } else if (!profile.usesLegacyNativeSecret) {
          setPasswordTouched(true);
        }
      });
    }
  }

  function closeEditor() {
    if (saving) return;
    editorSessionRef.current += 1;
    setEditorOpen(false);
  }

  const buildEditorDraft = (): ProxyDraft => {
    const keepLegacy = Boolean(
      editingProfile?.hasPassword && editingProfile.usesLegacyNativeSecret && !passwordTouched,
    );
    return {
      scheme: draftScheme,
      host: draftHost,
      port: draftPort,
      username: draftUsername,
      password: keepLegacy ? undefined : draftPassword,
      passwordMode: keepLegacy ? 'keep' : draftPassword ? 'set' : 'clear',
    };
  };

  const editorValidation = validateProxyConfig(buildEditorDraft());
  const httpsUnsupportedOnDevice = draftScheme === 'https' && !supportsHttpsProxy;

  function applyParsedProxy(raw: string, notify: boolean): boolean {
    const parsed = parseProxyUrlInput(raw);
    if (!parsed.ok || !parsed.parsed) {
      if (notify) {
        toastError('无法解析', parsed.error ?? '内容不是有效的代理地址');
      }
      return false;
    }
    setDraftScheme(parsed.parsed.scheme);
    setDraftHost(parsed.parsed.host);
    setDraftPort(String(parsed.parsed.port));
    setDraftUsername(parsed.parsed.username);
    if (parsed.parsed.password !== undefined) {
      passwordEditedRef.current = true;
      setDraftPassword(parsed.parsed.password);
      setPasswordTouched(true);
    }
    setEditorTestResult(null);
    setShowValidationError(false);
    if (notify) {
      toastSuccess('已自动填充代理信息');
    }
    return true;
  }

  async function handlePasteFromClipboard() {
    void Haptics.selectionAsync();
    try {
      const text = await Clipboard.getStringAsync();
      applyParsedProxy(text, true);
    } catch {
      toastError('读取剪贴板失败');
    }
  }

  async function handleEditorTest() {
    void Haptics.selectionAsync();
    if (httpsUnsupportedOnDevice) {
      setShowValidationError(true);
      toastError('系统版本限制', 'HTTPS 代理需要 iOS 17 及以上版本');
      return;
    }
    if (!editorValidation.valid) {
      setShowValidationError(true);
      toastError('配置无效', editorValidation.error ?? '请检查主机和端口');
      return;
    }
    setShowValidationError(false);
    setEditorTesting(true);
    setEditorTestResult(null);
    try {
      const draft = buildEditorDraft();
      if (
        editingProfile &&
        draft.passwordMode === 'keep' &&
        editingProfile.hasPassword &&
        !editingProfile.usesLegacyNativeSecret
      ) {
        const resolved = await resolveProfileDraftForNative(editingProfile);
        draft.password = resolved.password;
        draft.passwordMode = resolved.passwordMode;
      }
      const result = await testProxyConnection(draft);
      setEditorTestResult(result);
      if (result.ok) {
        toastSuccess('连接测试通过', { message: `延迟 ${result.latencyMs} ms` });
      } else {
        toastError('连接测试失败', result.error || '无法通过代理访问 V2EX');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : '无法通过代理访问 V2EX';
      setEditorTestResult({ ok: false, latencyMs: 0, status: 0, error: message });
      toastError('连接测试失败', message);
    } finally {
      setEditorTesting(false);
    }
  }

  async function handleEditorSave() {
    void Haptics.selectionAsync();
    if (httpsUnsupportedOnDevice) {
      setShowValidationError(true);
      toastError('系统版本限制', 'HTTPS 代理需要 iOS 17 及以上版本，请改用 HTTP 或 SOCKS5');
      return;
    }
    if (!editorValidation.valid) {
      setShowValidationError(true);
      toastError('配置无效', editorValidation.error ?? '请检查主机和端口');
      return;
    }
    setSaving(true);
    try {
      const { state: nextState, saved, effectivePassword, effectivePasswordMode } =
        await upsertProxyProfile(profilesState, {
          ...buildEditorDraft(),
          id: editingProfile?.id,
          name: draftName,
        });
      setProfilesState(nextState);
      if (nextState.selectedId === saved.id) {
        saveProxyConfig({
          scheme: saved.scheme,
          host: saved.host,
          port: saved.port,
          username: saved.username,
          password: effectivePassword ?? undefined,
          passwordMode: effectivePasswordMode,
        });
      }
      if (editorTestResult) {
        setProfileLatencies((prev) => ({ ...prev, [saved.id]: editorTestResult }));
      }
      setEditorOpen(false);
      toastSuccess(editingProfile ? '代理已更新' : '代理已添加');
    } catch (err) {
      toastError('保存失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  function handleConfirmDelete(profile: ProxyProfile) {
    Alert.alert('删除代理', `确定要删除「${getProxyProfileDisplayName(profile)}」吗？`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => void executeDelete(profile),
      },
    ]);
  }

  async function executeDelete(profile: ProxyProfile) {
    setSaving(true);
    try {
      const { state: nextState, removedSelected } = await removeProxyProfile(
        profilesState,
        profile.id,
      );
      setProfilesState(nextState);
      setProfileLatencies((prev) => {
        const next = { ...prev };
        delete next[profile.id];
        return next;
      });
      if (removedSelected) {
        const fallback = nextState.profiles.find((p) => p.id === nextState.selectedId) ?? null;
        if (fallback) {
          await syncProfileToNative(fallback).catch(() => {});
        } else if (enabled) {
          const res = setProxyEnabled(false);
          setEnabled(res.enabled);
        }
      }
      setEditorOpen(false);
      toastInfo('代理已删除');
    } catch (err) {
      toastError('删除失败', err instanceof Error ? err.message : '请稍后重试');
    } finally {
      setSaving(false);
    }
  }

  const dangerColor = colors.isDark ? '#FF453A' : '#FF3B30';
  const noteStyle = [typography.metadata, { color: colors.textSecondary }];
  const bodyStyle = [typography.body, { color: colors.textPrimary }];
  const inputSurfaceStyle = {
    color: colors.textPrimary,
    backgroundColor: colors.surface2,
    borderColor: colors.divider,
  };
  const testedEntries = profilesState.profiles
    .map((p) => profileLatencies[p.id])
    .filter((entry): entry is ProxyTestResult => Boolean(entry));
  const batchSummaryValue = batchTesting
    ? batchProgress
      ? `${batchProgress.done}/${batchProgress.total}`
      : undefined
    : testedEntries.length > 0
      ? profilesState.profiles.length === 1
        ? testedEntries[0].ok
          ? `${testedEntries[0].latencyMs} ms`
          : '连接失败'
        : `${testedEntries.filter((e) => e.ok).length}/${profilesState.profiles.length} 可用`
      : undefined;

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '网络代理' }} />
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
            title="启用代理"
            icon="git-network-outline"
            trailing={
              <Switch
                accessibilityLabel="启用代理"
                value={enabled}
                onValueChange={(v) => void handleToggle(v)}
                trackColor={{ false: colors.surface2, true: colors.brand }}
                ios_backgroundColor={colors.surface2}
              />
            }
          />
          {profilesState.profiles.length > 0 ? (
            <>
              <SettingsDivider />
              <SettingsNavRow
                icon="pulse-outline"
                title={batchTesting ? '正在测试链接…' : '测试链接'}
                value={batchSummaryValue}
                trailing={
                  batchTesting ? <ActivityIndicator size="small" color={colors.brand} /> : undefined
                }
                trailingIcon={null}
                disabled={batchTesting}
                dimWhenDisabled
                onPress={() => void handleTestAllProfiles()}
              />
            </>
          ) : null}
        </SettingsSection>

        <SettingsSection title="代理列表">
          {hydrated && profilesState.profiles.length === 0 ? (
            <Text style={noteStyle}>暂无已保存的代理，点击下方添加代理。</Text>
          ) : null}

          {profilesState.profiles.map((profile, index) => {
            const isSelected = profile.id === profilesState.selectedId;
            const displayName = getProxyProfileDisplayName(profile);
            const hasCustomName = Boolean(profile.name.trim());
            const address = `${profile.host}:${profile.port}`;
            const testInfo = profileLatencies[profile.id];

            return (
              <View key={profile.id}>
                {index > 0 ? <SettingsDivider /> : null}
                <View style={[styles.profileRow, index > 0 && styles.profileRowSpaced]}>
                  <Pressable
                    accessibilityRole="radio"
                    accessibilityState={{ checked: isSelected }}
                    onPress={() => void handleSelectProfile(profile)}
                    style={({ pressed }) => [
                      styles.profileSelectArea,
                      pressed && { opacity: 0.65 },
                    ]}
                  >
                    <Ionicons
                      name={isSelected ? 'checkmark-circle' : 'ellipse-outline'}
                      size={21}
                      color={isSelected ? colors.brand : colors.textTertiary}
                    />
                    <View style={styles.profileInfo}>
                      <View style={styles.profileTitleRow}>
                        <Text
                          numberOfLines={1}
                          ellipsizeMode="middle"
                          style={[bodyStyle, styles.profileTitle]}
                        >
                          {displayName}
                        </Text>
                        <View style={[styles.schemeBadge, { backgroundColor: colors.surface2 }]}>
                          <Text style={[typography.nodePill, { color: colors.textSecondary }]}>
                            {profile.scheme.toUpperCase()}
                          </Text>
                        </View>
                      </View>
                      {hasCustomName || testInfo ? (
                        <View style={styles.profileSubRow}>
                          {hasCustomName ? (
                            <Text numberOfLines={1} ellipsizeMode="middle" style={noteStyle}>
                              {address}
                            </Text>
                          ) : null}
                          {testInfo ? (
                            <Text
                              style={[
                                typography.metadata,
                                styles.tabular,
                                { color: testInfo.ok ? colors.success : dangerColor },
                              ]}
                            >
                              {testInfo.ok ? `${testInfo.latencyMs} ms` : '连接失败'}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`编辑 ${displayName}`}
                    onPress={() => openEditEditor(profile)}
                    hitSlop={8}
                    style={({ pressed }) => [styles.editBtn, pressed && { opacity: 0.6 }]}
                  >
                    <Ionicons name="create-outline" size={18} color={colors.textSecondary} />
                  </Pressable>
                </View>
              </View>
            );
          })}

          {profilesState.profiles.length > 0 || hydrated ? <SettingsDivider /> : null}

          <SettingsNavRow
            icon="add-circle-outline"
            title="添加代理"
            trailingIcon="chevron-forward"
            onPress={openAddEditor}
          />
        </SettingsSection>

        <View style={styles.footerNotes}>
          <Text style={[noteStyle, styles.noteLine]}>
            开启后将代理 App 内全部请求（含 V2EX、内嵌视频如 YouTube、外链图片与链接预览；iOS 内嵌网页代理需 iOS 17 及以上版本），与 ECH 互斥。代理配置与密码仅保存在本机安全存储，不会同步至 iCloud 或系统备份。
          </Text>
        </View>
      </ScrollView>

      <Modal
        visible={editorOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeEditor}
      >
        <View style={[styles.modalRoot, { backgroundColor: colors.canvas }]}>
          <View style={[styles.modalHeader, { borderBottomColor: colors.divider }]}>
            <Pressable
              onPress={closeEditor}
              disabled={saving}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="取消"
              style={({ pressed }) => [styles.modalHeaderBtn, pressed && { opacity: 0.6 }]}
            >
              <Ionicons name="close" size={22} color={colors.textSecondary} />
            </Pressable>
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>
              {editingProfile ? '编辑代理' : '添加代理'}
            </Text>
            <Pressable
              onPress={() => void handleEditorSave()}
              disabled={saving}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="保存"
              style={({ pressed }) => [styles.modalHeaderBtn, pressed && { opacity: 0.6 }]}
            >
              {saving ? (
                <ActivityIndicator size="small" color={colors.brand} />
              ) : (
                <Ionicons name="checkmark" size={22} color={colors.brand} />
              )}
            </Pressable>
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
          >
            <SettingsSection title="基本信息">
              <View style={styles.fieldGroup}>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  名称（可选）
                </Text>
                <TextInput
                  value={draftName}
                  onChangeText={setDraftName}
                  placeholder="例如：家里 Clash、香港节点"
                  placeholderTextColor={colors.textTertiary}
                  maxLength={40}
                  returnKeyType="next"
                  style={[styles.input, inputSurfaceStyle]}
                />
              </View>

              <SettingsDivider />

              <SettingsNavRow
                title="协议"
                icon="swap-horizontal-outline"
                trailing={
                  <View style={[styles.segmentGroup, { backgroundColor: colors.surface2 }]}>
                    {SCHEME_OPTIONS.map((option) => {
                      const active = draftScheme === option.value;
                      return (
                        <Pressable
                          key={option.value}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: active }}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setDraftScheme(option.value);
                            setEditorTestResult(null);
                            setShowValidationError(false);
                          }}
                          style={({ pressed }) => [
                            styles.segmentOption,
                            active && { backgroundColor: colors.brand },
                            pressed && !active && { opacity: 0.7 },
                          ]}
                        >
                          <Text
                            style={[
                              typography.metadata,
                              styles.segmentOptionText,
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

              {httpsUnsupportedOnDevice ? (
                <View style={styles.errorRow}>
                  <Ionicons name="alert-circle-outline" size={15} color={dangerColor} />
                  <Text style={[typography.metadata, { color: dangerColor, flex: 1 }]}>
                    当前 iOS 16 系统不支持 HTTPS 代理，请改用 HTTP 或 SOCKS5
                  </Text>
                </View>
              ) : null}

              <SettingsDivider />

              <View style={styles.fieldGroup}>
                <View style={styles.fieldLabelRow}>
                  <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                    主机与端口
                  </Text>
                  <Pressable
                    onPress={() => void handlePasteFromClipboard()}
                    style={({ pressed }) => [
                      styles.miniChip,
                      { backgroundColor: colors.surface2, opacity: pressed ? 0.65 : 1 },
                    ]}
                  >
                    <Ionicons name="clipboard-outline" size={12} color={colors.textSecondary} />
                    <Text style={[typography.nodePill, { color: colors.textSecondary }]}>
                      粘贴链接
                    </Text>
                  </Pressable>
                </View>
                <View style={styles.hostPortRow}>
                  <TextInput
                    value={draftHost}
                    onChangeText={(v) => {
                      if (v.includes('://') && applyParsedProxy(v, true)) {
                        return;
                      }
                      setDraftHost(v);
                      setEditorTestResult(null);
                      setShowValidationError(false);
                    }}
                    placeholder="127.0.0.1 或 proxy.example.com"
                    placeholderTextColor={colors.textTertiary}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    keyboardType="url"
                    returnKeyType="next"
                    style={[styles.input, styles.hostInput, inputSurfaceStyle]}
                  />
                  <TextInput
                    value={draftPort}
                    onChangeText={(v) => {
                      setDraftPort(v.replace(/[^0-9]/g, ''));
                      setEditorTestResult(null);
                      setShowValidationError(false);
                    }}
                    placeholder="端口"
                    placeholderTextColor={colors.textTertiary}
                    keyboardType="number-pad"
                    maxLength={5}
                    returnKeyType="done"
                    style={[styles.input, styles.portInput, inputSurfaceStyle]}
                  />
                </View>
              </View>

              {showValidationError && !editorValidation.valid && editorValidation.error ? (
                <View style={styles.errorRow}>
                  <Ionicons name="alert-circle-outline" size={15} color={dangerColor} />
                  <Text style={[typography.metadata, { color: dangerColor, flex: 1 }]}>
                    {editorValidation.error}
                  </Text>
                </View>
              ) : null}

              <SettingsDivider />

              <View style={styles.fieldGroup}>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  身份验证（可选）
                </Text>
                <TextInput
                  value={draftUsername}
                  onChangeText={(v) => {
                    setDraftUsername(v);
                    setEditorTestResult(null);
                  }}
                  placeholder="用户名（无认证可留空）"
                  placeholderTextColor={colors.textTertiary}
                  autoCapitalize="none"
                  autoCorrect={false}
                  autoComplete="off"
                  style={[styles.input, inputSurfaceStyle]}
                />
                <View style={[styles.passwordWrap, inputSurfaceStyle]}>
                  <TextInput
                    value={draftPassword}
                    onChangeText={(v) => {
                      passwordEditedRef.current = true;
                      setDraftPassword(v);
                      setPasswordTouched(true);
                      setEditorTestResult(null);
                    }}
                    placeholder={
                      editingProfile?.hasPassword &&
                      editingProfile.usesLegacyNativeSecret &&
                      !passwordTouched
                        ? '密码已保存（留空保持不变）'
                        : '密码（无认证可留空）'
                    }
                    placeholderTextColor={colors.textTertiary}
                    secureTextEntry={!showPassword}
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="off"
                    style={[styles.passwordInput, { color: colors.textPrimary }]}
                  />
                  <Pressable
                    onPress={() => setShowPassword((prev) => !prev)}
                    hitSlop={8}
                    style={styles.iconBtn}
                  >
                    <Ionicons
                      name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                      size={17}
                      color={colors.textTertiary}
                    />
                  </Pressable>
                </View>
              </View>

              <SettingsDivider />

              <View style={styles.buttonRow}>
                <Pressable
                  onPress={() => void handleEditorTest()}
                  disabled={editorTesting}
                  style={({ pressed }) => [
                    styles.secondaryButton,
                    {
                      borderColor: colors.divider,
                      backgroundColor: colors.surface2,
                      opacity: editorTesting ? 0.5 : pressed ? 0.7 : 1,
                    },
                  ]}
                >
                  {editorTesting ? (
                    <ActivityIndicator size="small" color={colors.textPrimary} />
                  ) : (
                    <Ionicons name="pulse-outline" size={15} color={colors.textPrimary} />
                  )}
                  <Text style={[typography.button, { color: colors.textPrimary }]}>
                    {editorTesting ? '测试中…' : '测试连接'}
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => void handleEditorSave()}
                  disabled={saving}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    {
                      backgroundColor: saving
                        ? colors.surface2
                        : pressed
                          ? colors.brandPressed
                          : colors.brand,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.button,
                      { color: saving ? colors.textTertiary : '#FFFFFF' },
                    ]}
                  >
                    {saving ? '保存中…' : editingProfile ? '保存修改' : '保存代理'}
                  </Text>
                </Pressable>
              </View>

              {editorTestResult ? (
                <View style={styles.errorRow}>
                  <Ionicons
                    name={editorTestResult.ok ? 'checkmark-circle' : 'alert-circle'}
                    size={16}
                    color={editorTestResult.ok ? colors.success : dangerColor}
                  />
                  <Text
                    style={[
                      typography.metadata,
                      styles.tabular,
                      { color: editorTestResult.ok ? colors.success : dangerColor, flex: 1 },
                    ]}
                  >
                    {editorTestResult.ok
                      ? `连接成功 · ${editorTestResult.latencyMs} ms (HTTP ${editorTestResult.status})`
                      : editorTestResult.error || '无法通过代理访问 V2EX'}
                  </Text>
                </View>
              ) : null}
            </SettingsSection>

            {editingProfile ? (
              <Pressable
                onPress={() => handleConfirmDelete(editingProfile)}
                disabled={saving}
                style={({ pressed }) => [
                  styles.deleteButton,
                  { backgroundColor: colors.card, opacity: pressed || saving ? 0.65 : 1 },
                ]}
              >
                <Ionicons name="trash-outline" size={17} color={dangerColor} />
                <Text style={[typography.body, { color: dangerColor, fontWeight: '500' }]}>
                  删除此代理
                </Text>
              </Pressable>
            ) : null}
          </ScrollView>
        </View>
      </Modal>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  profileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 40,
  },
  profileRowSpaced: {
    paddingTop: spacing.md,
  },
  profileSelectArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  profileInfo: {
    flex: 1,
    gap: 2,
  },
  profileTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  profileTitle: {
    flexShrink: 1,
  },
  profileSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  schemeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.soft,
  },
  editBtn: {
    padding: 6,
  },
  modalRoot: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  modalHeaderBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.pill,
    padding: 2,
    gap: 2,
  },
  segmentOption: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentOptionText: {
    fontWeight: '600',
  },
  fieldGroup: {
    gap: spacing.sm,
  },
  fieldLabelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  miniChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radius.pill,
  },
  hostPortRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  hostInput: {
    flex: 1,
  },
  portInput: {
    width: 88,
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  input: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    fontSize: 14,
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingLeft: spacing.md,
    paddingRight: spacing.sm,
  },
  passwordInput: {
    flex: 1,
    paddingVertical: 10,
    fontSize: 14,
  },
  iconBtn: {
    padding: 4,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  primaryButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    borderRadius: radius.md,
  },
  secondaryButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  deleteButton: {
    marginTop: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 14,
    borderRadius: radius.card,
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
  footerNotes: {
    marginTop: spacing.md,
    paddingHorizontal: spacing.xs,
  },
  noteLine: {
    lineHeight: 19,
  },
});
