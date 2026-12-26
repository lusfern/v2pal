import { ColorPicker as SwiftUIColorPicker, Host as SwiftUIHost } from '@expo/ui/swift-ui';
import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import { useObserve } from 'expo-observe';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HeaderToolbar } from '@/components/HeaderToolbar';
import OnboardingCloudStep from '@/components/OnboardingCloudStep';
import { AmbientBrandGlow, NotificationHeroBadge } from '@/components/OnboardingMotion';
import { SafeScreen } from '@/components/SafeScreen';
import { useAutoCheckinPreference } from '@/services/autoCheckin';
import {
  hasAnyNotificationEnabled,
  setAllNotificationPreferences,
  setNotificationPreference,
  useNotificationPreferences,
  type NotificationPreferenceKey,
} from '@/services/backgroundNotifications';
import {
  markOnboardingCompleted,
  notifyOnboardingReady,
  resetOnboardingReadyState,
} from '@/services/onboarding';
import { useAuth } from '@/store/AuthProvider';
import { useAppTheme, useDeferredAccentColor, type FontSizeMode } from '@/theme/ThemeProvider';
import {
  ACCENT_COLOR_PRESETS,
  normalizeHexColor,
  radius,
  spacing,
  typography,
} from '@/theme/tokens';

const FONT_SIZE_OPTIONS: { key: FontSizeMode; label: string }[] = [
  { key: 'small', label: '小' },
  { key: 'standard', label: '标准' },
  { key: 'large', label: '大' },
  { key: 'xlarge', label: '特大' },
];

const NOTIFICATION_SUB_ITEMS: { key: NotificationPreferenceKey; label: string }[] = [
  { key: 'checkin', label: '签到成功通知' },
  { key: 'reply', label: '新回复通知' },
  { key: 'collect', label: '新收藏通知' },
  { key: 'hotTopics', label: '新热帖通知' },
];

const PREVIEW_TOPICS = [
  {
    id: 1,
    title: 'V2EX 创意工作者们的社区',
    snippet: '切换文字大小或紧凑模式，实时查看列表排版效果',
    author: 'alex',
    node: '分享发现',
    replies: 42,
  },
  {
    id: 2,
    title: '大家更喜欢卡片视图还是紧凑列表？',
    snippet: '',
    author: 'designer',
    node: 'Apple',
    replies: 18,
  },
] as const;

type OnboardingStep = 'appearance' | 'notifications' | 'icloud';

const ONBOARDING_STEPS: readonly OnboardingStep[] =
  Platform.OS === 'ios'
    ? ['appearance', 'icloud', 'notifications']
    : ['appearance', 'notifications'];

export default function OnboardingScreen() {
  const {
    typography: scaledTypography,
    viewMode,
    setViewMode,
    showTopicPreview,
    fontSizeMode,
    setFontSizeMode,
  } = useAppTheme();
  const { colors, accentColor, setAccentColor, flushAccentColor } = useDeferredAccentColor();
  const { isAuthenticated } = useAuth();
  const { markInteractive } = useObserve();
  const { source } = useLocalSearchParams<{ source?: string }>();
  const fromSettings = source === 'settings';
  const insets = useSafeAreaInsets();

  const { enabled: autoCheckinEnabled, setEnabled: setAutoCheckinEnabled } =
    useAutoCheckinPreference();
  const { preferences: notifyPrefs } = useNotificationPreferences();

  const [stepIndex, setStepIndex] = useState(0);
  const currentStep = ONBOARDING_STEPS[stepIndex] ?? ONBOARDING_STEPS[0];
  const isFirstStep = stepIndex === 0;
  const isLastStep = stepIndex === ONBOARDING_STEPS.length - 1;
  const [bellRingCount, setBellRingCount] = useState(0);
  const brandHex = colors.brand.toUpperCase();
  const [hexDraft, setHexDraft] = useState<{ base: string; value: string } | null>(null);
  const hexInput = hexDraft && hexDraft.base === brandHex ? hexDraft.value : brandHex;
  const [isFinishing, setIsFinishing] = useState(false);
  const masterNotifyUpdatingRef = useRef(false);
  const readyNotifiedRef = useRef(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const parsedHexPreview = normalizeHexColor(hexInput);
  const canApplyHex = Boolean(parsedHexPreview && parsedHexPreview !== colors.brand.toUpperCase());

  const handleApplyHexColor = () => {
    const normalized = normalizeHexColor(hexInput);
    if (!normalized) {
      Alert.alert('颜色格式无效', '请输入 6 位十六进制颜色代码，例如 #2E8B57');
      return;
    }
    void Haptics.selectionAsync();
    setAccentColor(normalized);
  };

  const handleNativeColorPick = (value: string) => {
    const normalized = normalizeHexColor(value);
    if (normalized) {
      setAccentColor(normalized);
    }
  };

  const anyNotifyEnabled = hasAnyNotificationEnabled(notifyPrefs);

  const markReadyOnce = useCallback(() => {
    if (readyNotifiedRef.current) return;
    readyNotifiedRef.current = true;
    notifyOnboardingReady();
    markInteractive();
  }, [markInteractive]);

  useEffect(() => {
    const rafId = requestAnimationFrame(() => {
      markReadyOnce();
    });
    return () => {
      cancelAnimationFrame(rafId);
      resetOnboardingReadyState();
      // 无论通过手势下拉、系统返回还是按钮关闭，均标记引导已完成
      void markOnboardingCompleted();
    };
  }, [markReadyOnce]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (stepIndex > 0) {
        setStepIndex((prev) => Math.max(0, prev - 1));
        scrollRef.current?.scrollTo({ y: 0, animated: false });
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [stepIndex]);

  const goToStep = (nextIndex: number) => {
    const clamped = Math.max(0, Math.min(ONBOARDING_STEPS.length - 1, nextIndex));
    if (clamped === stepIndex) return;
    if (currentStep === 'appearance') {
      flushAccentColor();
    }
    void Haptics.selectionAsync();
    setStepIndex(clamped);
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const handleFinish = useCallback(
    async (action: 'browse' | 'signin' | 'skip') => {
      if (isFinishing) return;
      setIsFinishing(true);
      if (action === 'browse') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } else {
        void Haptics.selectionAsync();
      }

      flushAccentColor();
      try {
        await markOnboardingCompleted();
      } catch {
        // 即使持久化失败也允许进入主界面
      }

      if (router.canDismiss()) {
        router.dismiss();
      } else {
        router.replace('/');
      }

      if (action === 'signin') {
        setTimeout(
          () => {
            router.push('/web-signin');
          },
          Platform.OS === 'ios' ? 360 : 140,
        );
      }
    },
    [flushAccentColor, isFinishing],
  );

  const showPermissionAlert = () => {
    Alert.alert('未开启系统通知权限', '请在系统设置中允许 V2Pal 发送通知后再开启此功能。', [
      { text: '取消', style: 'cancel' },
      {
        text: '前往系统设置',
        onPress: () => void Linking.openSettings(),
      },
    ]);
  };

  const handleToggleMasterNotify = async (nextValue: boolean) => {
    if (masterNotifyUpdatingRef.current) return;
    void Haptics.selectionAsync();
    masterNotifyUpdatingRef.current = true;
    try {
      const result = await setAllNotificationPreferences(nextValue);
      if (nextValue) {
        if (result.granted) {
          setBellRingCount((c) => c + 1);
        } else {
          showPermissionAlert();
        }
      }
    } finally {
      masterNotifyUpdatingRef.current = false;
    }
  };

  const handleToggleNotifyType = async (key: NotificationPreferenceKey, nextValue: boolean) => {
    void Haptics.selectionAsync();
    const result = await setNotificationPreference(key, nextValue);
    if (nextValue) {
      if (result.granted) {
        setBellRingCount((c) => c + 1);
      } else {
        showPermissionAlert();
      }
    }
  };

  return (
    <SafeScreen style={Platform.OS === 'android' ? styles.androidSheetScreen : undefined}>
      <Stack.Screen
        options={
          Platform.OS === 'android'
            ? {
                headerShown: false,
              }
            : {
                title: '',
                headerTransparent: true,
                headerStyle: { backgroundColor: 'transparent' },
                headerShadowVisible: false,
              }
        }
      />
      {!isFirstStep && Platform.OS !== 'android' ? (
        <HeaderToolbar
          placement="left"
          items={[
            {
              key: 'prev',
              label: '上一步',
              sfIcon: 'chevron.left',
              androidIcon: 'arrow-back',
              accessibilityLabel: '上一步',
              onPress: () => goToStep(stepIndex - 1),
            },
          ]}
        />
      ) : null}
      {Platform.OS === 'ios' ? (
        <HeaderToolbar
          placement="right"
          items={[
            {
              key: 'close',
              label: '关闭',
              sfIcon: 'xmark',
              accessibilityLabel: '关闭',
              onPress: () => void handleFinish('skip'),
            },
          ]}
        />
      ) : null}
      <View style={styles.root} onLayout={markReadyOnce}>
        <AmbientBrandGlow brandColor={colors.brand} isDark={colors.isDark} />

        {Platform.OS === 'android' ? (
          <View style={styles.androidSheetHeader}>
            <View style={[styles.androidGrabber, { backgroundColor: colors.divider }]} />
            <View style={styles.androidHeaderRow}>
              {!isFirstStep ? (
                <Pressable
                  onPress={() => goToStep(stepIndex - 1)}
                  accessibilityRole="button"
                  accessibilityLabel="上一步"
                  hitSlop={8}
                  style={({ pressed }) => [styles.androidHeaderBtn, { opacity: pressed ? 0.6 : 1 }]}
                >
                  <Ionicons name="arrow-back" size={20} color={colors.textPrimary} />
                </Pressable>
              ) : (
                <View style={styles.androidHeaderBtn} />
              )}
              <Pressable
                onPress={() => void handleFinish('skip')}
                accessibilityRole="button"
                accessibilityLabel="关闭"
                hitSlop={8}
                style={({ pressed }) => [styles.androidHeaderBtn, { opacity: pressed ? 0.6 : 1 }]}
              >
                <Ionicons name="close" size={20} color={colors.textSecondary} />
              </Pressable>
            </View>
          </View>
        ) : null}

        <ScrollView
          ref={scrollRef}
          style={styles.scroll}
          contentContainerStyle={[
            styles.scrollContent,
            Platform.OS === 'android' ? styles.androidScrollContent : null,
          ]}
          contentInsetAdjustmentBehavior="never"
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {currentStep === 'appearance' ? (
            <View style={styles.contentColumn}>
              <View style={styles.header}>
                <Text style={[styles.title, { color: colors.textPrimary }]}>欢迎使用 V2Pal</Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  简单偏好设置，随时可在设置中修改
                </Text>
              </View>

              <View style={[styles.card, { backgroundColor: colors.card }]}>
                {/* 主题色 */}
                <View style={styles.blockSection}>
                  <Text style={[typography.body, styles.rowTitle, { color: colors.textPrimary }]}>
                    主题色
                  </Text>
                  <View style={styles.accentRow}>
                    {ACCENT_COLOR_PRESETS.map((preset) => {
                      const active = accentColor === preset.key;
                      const swatch = colors.isDark ? preset.dark : preset.light;
                      return (
                        <Pressable
                          key={preset.key}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setAccentColor(preset.key);
                          }}
                          accessibilityRole="radio"
                          accessibilityLabel={preset.label}
                          accessibilityState={{ selected: active }}
                          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
                        >
                          <View
                            style={[
                              styles.accentRing,
                              { borderColor: active ? swatch : 'transparent' },
                            ]}
                          >
                            <View style={[styles.accentCircle, { backgroundColor: swatch }]}>
                              {active ? (
                                <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                              ) : null}
                            </View>
                          </View>
                        </Pressable>
                      );
                    })}

                    {Platform.OS === 'ios' ? (
                      <SwiftUIHost matchContents colorScheme={colors.isDark ? 'dark' : 'light'}>
                        <SwiftUIColorPicker
                          selection={colors.brand}
                          supportsOpacity={false}
                          onSelectionChange={handleNativeColorPick}
                        />
                      </SwiftUIHost>
                    ) : null}
                  </View>

                  {Platform.OS !== 'android' ? (
                    <View style={styles.hexRow}>
                      <View
                        style={[
                          styles.hexInputWrap,
                          {
                            backgroundColor: colors.surface2,
                            borderColor: colors.divider,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.hexDot,
                            {
                              backgroundColor: parsedHexPreview ?? colors.brand,
                              borderColor: colors.divider,
                            },
                          ]}
                        />
                        <TextInput
                          value={hexInput}
                          onChangeText={(text) => setHexDraft({ base: brandHex, value: text })}
                          placeholder="#FF4500"
                          placeholderTextColor={colors.textTertiary}
                          autoCapitalize="characters"
                          autoCorrect={false}
                          maxLength={7}
                          returnKeyType="done"
                          onSubmitEditing={handleApplyHexColor}
                          style={[styles.hexInput, { color: colors.textPrimary }]}
                        />
                      </View>
                      <Pressable
                        onPress={handleApplyHexColor}
                        disabled={!canApplyHex}
                        style={({ pressed }) => [
                          styles.hexApplyBtn,
                          {
                            backgroundColor: canApplyHex
                              ? pressed
                                ? colors.brandPressed
                                : colors.brand
                              : colors.surface2,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            typography.nodePill,
                            { color: canApplyHex ? '#FFFFFF' : colors.textTertiary },
                          ]}
                        >
                          应用
                        </Text>
                      </Pressable>
                    </View>
                  ) : null}
                </View>

                <View style={[styles.divider, { backgroundColor: colors.divider }]} />

                {/* 文字大小 */}
                <View style={styles.blockSection}>
                  <Text style={[typography.body, styles.rowTitle, { color: colors.textPrimary }]}>
                    文字大小
                  </Text>
                  <View style={[styles.segmentedTrack, { backgroundColor: colors.surface2 }]}>
                    {FONT_SIZE_OPTIONS.map((opt) => {
                      const active = fontSizeMode === opt.key;
                      return (
                        <Pressable
                          key={opt.key}
                          onPress={() => {
                            void Haptics.selectionAsync();
                            setFontSizeMode(opt.key);
                          }}
                          accessibilityRole="radio"
                          accessibilityState={{ selected: active }}
                          style={[
                            styles.segmentedItem,
                            active && { backgroundColor: colors.brand },
                          ]}
                        >
                          <Text
                            style={[
                              styles.segmentedText,
                              { color: active ? '#FFFFFF' : colors.textPrimary },
                            ]}
                            allowFontScaling={false}
                          >
                            {opt.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                <View style={[styles.divider, { backgroundColor: colors.divider }]} />

                {/* 紧凑模式 + 共用实时演示卡片 */}
                <View style={styles.blockSection}>
                  <View style={styles.switchRow}>
                    <View style={styles.switchMeta}>
                      <Text
                        style={[typography.body, styles.rowTitle, { color: colors.textPrimary }]}
                      >
                        紧凑模式
                      </Text>
                      <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                        经典紧凑列表，一屏显示更多主题
                      </Text>
                    </View>
                    <Switch
                      value={viewMode === 'classic'}
                      onValueChange={(enabled) => {
                        void Haptics.selectionAsync();
                        setViewMode(enabled ? 'classic' : 'card');
                      }}
                      trackColor={{ false: colors.surface2, true: colors.brand }}
                      ios_backgroundColor={colors.surface2}
                    />
                  </View>

                  <View
                    pointerEvents="none"
                    style={[
                      styles.previewBox,
                      viewMode === 'card' ? styles.previewBoxCard : styles.previewBoxCompact,
                      { backgroundColor: colors.canvas, borderColor: colors.divider },
                    ]}
                  >
                    {PREVIEW_TOPICS.map((item, idx) => {
                      const isCompact = viewMode === 'classic';
                      return (
                        <View
                          key={item.id}
                          style={[
                            isCompact ? styles.previewCompactItem : styles.previewCardItem,
                            {
                              backgroundColor: colors.card,
                              borderBottomColor: colors.divider,
                              borderBottomWidth:
                                isCompact && idx < PREVIEW_TOPICS.length - 1
                                  ? StyleSheet.hairlineWidth
                                  : 0,
                            },
                          ]}
                        >
                          <View style={styles.previewMetaRow}>
                            <Text
                              style={[scaledTypography.metadata, { color: colors.textSecondary }]}
                              numberOfLines={1}
                            >
                              {item.author}
                            </Text>
                            <View style={styles.flexSpacer} />
                            <View
                              style={[styles.previewNodePill, { backgroundColor: colors.surface2 }]}
                            >
                              <Text
                                style={[
                                  typography.nodePill,
                                  { color: colors.textSecondary, fontSize: 11 },
                                ]}
                                allowFontScaling={false}
                              >
                                {item.node}
                              </Text>
                            </View>
                          </View>

                          <Text
                            style={[scaledTypography.postTitle, { color: colors.textPrimary }]}
                            numberOfLines={1}
                          >
                            {item.title}
                          </Text>

                          {showTopicPreview && item.snippet ? (
                            <Text
                              style={[scaledTypography.metadata, { color: colors.textSecondary }]}
                              numberOfLines={1}
                            >
                              {item.snippet}
                            </Text>
                          ) : null}

                          <View style={styles.previewFooterRow}>
                            <Ionicons
                              name="chatbubble-outline"
                              size={12}
                              color={colors.iconInactive}
                            />
                            <Text
                              style={[scaledTypography.metadata, { color: colors.textTertiary }]}
                            >
                              {item.replies}
                            </Text>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              </View>
            </View>
          ) : currentStep === 'notifications' ? (
            <View style={styles.contentColumn}>
              <View style={styles.header}>
                <NotificationHeroBadge
                  enabled={anyNotifyEnabled}
                  ringTrigger={bellRingCount}
                  brandColor={colors.brand}
                />
                <Text style={[styles.title, { color: colors.textPrimary }]}>签到与通知</Text>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                  按需开启自动签到与系统消息提醒
                </Text>
              </View>

              <View style={[styles.card, { backgroundColor: colors.card }]}>
                <View style={styles.switchRow}>
                  <View style={styles.switchMeta}>
                    <Text style={[typography.body, styles.rowTitle, { color: colors.textPrimary }]}>
                      自动签到
                    </Text>
                    <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                      每日 08:00 后自动领取登录铜币
                    </Text>
                  </View>
                  <Switch
                    value={autoCheckinEnabled}
                    onValueChange={(val) => {
                      void Haptics.selectionAsync();
                      void setAutoCheckinEnabled(val);
                    }}
                    trackColor={{ false: colors.surface2, true: colors.brand }}
                    ios_backgroundColor={colors.surface2}
                  />
                </View>

                {Platform.OS !== 'web' ? (
                  <>
                    <View style={[styles.divider, { backgroundColor: colors.divider }]} />

                    <View style={styles.switchRow}>
                      <View style={styles.switchMeta}>
                        <Text
                          style={[typography.body, styles.rowTitle, { color: colors.textPrimary }]}
                        >
                          消息通知
                        </Text>
                        <Text style={[typography.metadata, { color: colors.textTertiary }]}>
                          开启后申请系统权限，接收签到、社区与热帖提醒
                        </Text>
                      </View>
                      <Switch
                        value={anyNotifyEnabled}
                        onValueChange={(val) => void handleToggleMasterNotify(val)}
                        trackColor={{ false: colors.surface2, true: colors.brand }}
                        ios_backgroundColor={colors.surface2}
                      />
                    </View>

                    {anyNotifyEnabled ? (
                      <View style={[styles.subSwitchGroup, { borderTopColor: colors.divider }]}>
                        {NOTIFICATION_SUB_ITEMS.map((item) => (
                          <View key={item.key} style={styles.subSwitchRow}>
                            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                              {item.label}
                            </Text>
                            <Switch
                              value={notifyPrefs[item.key]}
                              onValueChange={(val) => void handleToggleNotifyType(item.key, val)}
                              trackColor={{ false: colors.surface2, true: colors.brand }}
                              ios_backgroundColor={colors.surface2}
                            />
                          </View>
                        ))}
                      </View>
                    ) : null}
                  </>
                ) : null}
              </View>
            </View>
          ) : (
            <OnboardingCloudStep brandColor={colors.brand} />
          )}
        </ScrollView>

        {/* 底部操作区 */}
        <View
          style={[
            styles.footer,
            {
              backgroundColor: colors.canvas,
              paddingBottom: Math.max(insets.bottom, spacing.lg),
            },
          ]}
        >
          <View style={[styles.contentColumn, styles.footerActions]}>
            <View style={styles.dotsRow}>
              {ONBOARDING_STEPS.map((item, idx) => (
                <View
                  key={item}
                  style={[
                    styles.dot,
                    stepIndex === idx && styles.dotActive,
                    { backgroundColor: stepIndex === idx ? colors.brand : colors.divider },
                  ]}
                />
              ))}
            </View>

            {!isLastStep ? (
              <Pressable
                onPress={() => goToStep(stepIndex + 1)}
                style={({ pressed }) => [
                  styles.primaryButton,
                  { backgroundColor: pressed ? colors.brandPressed : colors.brand },
                ]}
              >
                <Text style={[typography.button, styles.primaryButtonText]}>下一步</Text>
              </Pressable>
            ) : (
              <>
                <Pressable
                  onPress={() => void handleFinish('browse')}
                  disabled={isFinishing}
                  style={({ pressed }) => [
                    styles.primaryButton,
                    {
                      backgroundColor: pressed ? colors.brandPressed : colors.brand,
                      opacity: isFinishing ? 0.7 : 1,
                    },
                  ]}
                >
                  <Text style={[typography.button, styles.primaryButtonText]}>
                    {fromSettings ? '完成' : '开始浏览'}
                  </Text>
                </Pressable>

                {!isAuthenticated ? (
                  <Pressable
                    onPress={() => void handleFinish('signin')}
                    disabled={isFinishing}
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      { opacity: pressed || isFinishing ? 0.6 : 1 },
                    ]}
                  >
                    <Text style={[typography.button, { color: colors.brand }]}>登录 V2EX 账号</Text>
                  </Pressable>
                ) : null}
              </>
            )}
          </View>
        </View>
      </View>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  androidSheetScreen: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: 'hidden',
  },
  root: {
    flex: 1,
  },
  androidSheetHeader: {
    paddingTop: spacing.sm,
    paddingBottom: spacing.xs,
    alignItems: 'center',
  },
  androidGrabber: {
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: spacing.xs,
  },
  androidHeaderRow: {
    width: '100%',
    height: 36,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  androidHeaderBtn: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: Platform.OS === 'ios' ? 24 : spacing.md,
    paddingBottom: spacing.xxl,
  },
  androidScrollContent: {
    paddingTop: spacing.xs,
  },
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
  blockSection: {
    gap: spacing.sm,
  },
  rowTitle: {
    fontWeight: '500',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  accentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 2,
  },
  accentRing: {
    padding: 3,
    borderRadius: 999,
    borderWidth: 2,
  },
  accentCircle: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hexRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingTop: 2,
  },
  hexInputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 36,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
  },
  hexDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  hexInput: {
    flex: 1,
    fontSize: 13,
    fontFamily: Platform.select({
      ios: 'Menlo',
      android: 'monospace',
      default: 'monospace',
    }),
    paddingVertical: 0,
  },
  hexApplyBtn: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentedTrack: {
    flexDirection: 'row',
    borderRadius: 10,
    borderCurve: 'continuous',
    padding: 3,
    gap: 3,
  },
  segmentedItem: {
    flex: 1,
    height: 32,
    borderRadius: 8,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentedText: {
    fontSize: 13,
    fontWeight: '600',
  },
  previewBox: {
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    marginTop: 2,
  },
  previewBoxCard: {
    padding: spacing.sm,
    gap: 6,
  },
  previewBoxCompact: {
    padding: 0,
    gap: 0,
  },
  previewCardItem: {
    borderRadius: 10,
    borderCurve: 'continuous',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  previewCompactItem: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    gap: 3,
  },
  previewMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  previewNodePill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: radius.soft,
  },
  previewFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  flexSpacer: {
    flex: 1,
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
  footer: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.sm,
  },
  footerActions: {
    gap: spacing.sm,
  },
  dotsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginBottom: 4,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  dotActive: {
    width: 18,
  },
  primaryButton: {
    height: 50,
    borderRadius: radius.pill,
    borderCurve: 'continuous',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
  },
  secondaryButton: {
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
