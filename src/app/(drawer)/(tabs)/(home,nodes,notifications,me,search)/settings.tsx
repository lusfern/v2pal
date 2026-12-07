import {
  ColorPicker as SwiftUIColorPicker,
  Host as SwiftUIHost,
} from "@expo/ui/swift-ui";
import Ionicons from "@react-native-vector-icons/ionicons";
import { useQueryClient } from "@tanstack/react-query";
import Constants from "expo-constants";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { router, Stack, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";

import { ENABLE_MULTI_ACCOUNT, useCurrentMember, useTokenInfo } from "@/api";
import { getCurrentAppIconAsset } from "@/components/app-icon-picker";
import { ApiTokenBanner } from "@/components/ApiTokenBanner";
import { SafeScreen } from "@/components/SafeScreen";
import {
  checkAndFetchOtaUpdate,
  getCurrentUpdateLabel,
  reloadToApplyUpdate,
} from "@/services/appUpdates";
import { useAutoCheckinPreference } from "@/services/autoCheckin";
import {
  disableBackgroundNotifications,
  enableBackgroundNotifications,
  getBackgroundNotificationsEnabled,
  sendTestLocalNotification,
} from "@/services/backgroundNotifications";
import { useAuth, type SavedTokenAccount } from "@/store/AuthProvider";
import { useImageService } from "@/store/ImageServiceProvider";
import { useModeration } from "@/store/ModerationProvider";
import {
  useAppTheme,
  type ExternalLinkMode,
  type FontSizeMode,
  type ThemeMode,
  type ViewMode,
} from "@/theme/ThemeProvider";
import {
  ACCENT_COLOR_PRESETS,
  normalizeHexColor,
  radius,
  spacing,
  typography,
} from "@/theme/tokens";
import { formatDate } from "@/utils/format";
import { openSupportForm } from "@/utils/moderationActions";
import { formatBytes, inspectAppStorage } from "@/utils/storageCache";
import { toastError, toastSuccess } from "@/utils/toast";

const AUTH_MODE_LABEL = {
  hybrid: "网页登录 + API v2 Token（完整模式）",
  token: "API v2 Token 模式",
  web: "网页会话模式",
  guest: "游客模式（API v1 公开只读）",
} as const;

export default function SettingsScreen() {
  const {
    colors,
    typography: scaledTypography,
    themeMode,
    setThemeMode,
    viewMode,
    setViewMode,
    replyQuoteMode,
    setReplyQuoteMode,
    fontSizeMode,
    setFontSizeMode,
    accentColor,
    setAccentColor,
    externalLinkMode,
    setExternalLinkMode,
  } = useAppTheme();
  const {
    token,
    savedTokenAccounts,
    isAuthenticated,
    hasToken,
    hasWebSession,
    authMode,
    rateLimit,
    switchTokenAccount,
    removeSavedTokenAccount,
    logout,
  } = useAuth();
  const { data: member } = useCurrentMember();
  const { data: tokenInfo } = useTokenInfo();
  const {
    enabled: imageServiceEnabled,
    useCustomServer: imageServiceCustom,
    urlTemplate: imageServiceUrl,
    hasBuiltInService: imageServiceHasBuiltIn,
  } = useImageService();
  const { blockedUsers, hiddenTopics } = useModeration();
  const moderationCount = blockedUsers.length + hiddenTopics.length;
  const appVersion = Constants.expoConfig?.version ?? "1.0.0";
  const queryClient = useQueryClient();

  const [switchingToken, setSwitchingToken] = useState<string | null>(null);
  const [hexInput, setHexInput] = useState(colors.brand);

  useEffect(() => {
    setHexInput(colors.brand.toUpperCase());
  }, [colors.brand]);

  const parsedHexPreview = normalizeHexColor(hexInput);

  const handleApplyHexColor = () => {
    const normalized = normalizeHexColor(hexInput);
    if (!normalized) {
      Alert.alert("颜色格式无效", "请输入 6 位十六进制颜色代码，例如 #2E8B57");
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

  const handleSwitchTokenAccount = async (account: SavedTokenAccount) => {
    if (account.token === token || switchingToken) return;
    void Haptics.selectionAsync();
    setSwitchingToken(account.token);
    try {
      const user = await switchTokenAccount(account);
      toastSuccess("账号已切换", {
        message: user.username,
        iosIcon: "person.crop.circle.badge.checkmark",
        iosIconColor: colors.brand,
      });
    } catch (err) {
      toastError(
        "切换失败",
        err instanceof Error ? err.message : "该 Token 可能已失效",
      );
    } finally {
      setSwitchingToken(null);
    }
  };

  const handleRemoveSavedAccount = (account: SavedTokenAccount) => {
    Alert.alert(
      "移除已保存账号",
      `确定移除 ${account.username} 的 Token 吗？`,
      [
        { text: "取消", style: "cancel" },
        {
          text: "移除",
          style: "destructive",
          onPress: async () => {
            await removeSavedTokenAccount(account.token);
            void Haptics.selectionAsync();
          },
        },
      ],
    );
  };

  const handleLogout = () => {
    Alert.alert("退出登录", "确定要退出当前账号并清除本地登录态与缓存吗？", [
      { text: "取消", style: "cancel" },
      {
        text: "退出登录",
        style: "destructive",
        onPress: async () => {
          await logout();
          void Haptics.selectionAsync();
        },
      },
    ]);
  };

  const handleOpenSignin = () => {
    void Haptics.selectionAsync();
    router.push("/web-signin");
  };

  const [cacheSizeLabel, setCacheSizeLabel] = useState<string>(() =>
    formatBytes(inspectAppStorage(queryClient).clearableBytes),
  );
  const [currentAppIcon, setCurrentAppIcon] = useState(() =>
    getCurrentAppIconAsset(),
  );
  const {
    enabled: autoCheckinEnabled,
    setEnabled: setAutoCheckinEnabled,
  } = useAutoCheckinPreference();
  const [bgNotifyEnabled, setBgNotifyEnabled] = useState(false);
  const [togglingNotify, setTogglingNotify] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const currentUpdateLabel = getCurrentUpdateLabel();

  useFocusEffect(
    useCallback(() => {
      setCacheSizeLabel(
        formatBytes(inspectAppStorage(queryClient).clearableBytes),
      );
      setCurrentAppIcon(getCurrentAppIconAsset());
      void getBackgroundNotificationsEnabled().then(setBgNotifyEnabled);
    }, [queryClient]),
  );

  const handleToggleAutoCheckin = async (nextValue: boolean) => {
    void Haptics.selectionAsync();
    await setAutoCheckinEnabled(nextValue);
  };

  const handleToggleBgNotifications = async (nextValue: boolean) => {
    if (togglingNotify) return;
    setTogglingNotify(true);
    try {
      if (nextValue) {
        const result = await enableBackgroundNotifications();
        if (!result.granted) {
          setBgNotifyEnabled(false);
          Alert.alert(
            "未开启系统通知权限",
            "请在系统设置中允许 V2Pal 发送通知后再开启此功能。",
            [
              { text: "取消", style: "cancel" },
              {
                text: "前往系统设置",
                onPress: () => void Linking.openSettings(),
              },
            ],
          );
          return;
        }
        setBgNotifyEnabled(true);
        toastSuccess(
          result.backgroundAvailable
            ? "已开启后台消息通知"
            : "已开启本地通知（系统后台刷新受限）",
        );
      } else {
        await disableBackgroundNotifications();
        setBgNotifyEnabled(false);
        toastSuccess("已关闭后台消息通知");
      }
    } finally {
      setTogglingNotify(false);
    }
  };

  const handleSendTestNotification = async () => {
    void Haptics.selectionAsync();
    try {
      await sendTestLocalNotification();
      toastSuccess("已发送示例通知");
    } catch (err) {
      toastError(err instanceof Error ? err.message : "发送示例通知失败");
    }
  };

  const handleCheckUpdate = async () => {
    if (checkingUpdate) return;
    void Haptics.selectionAsync();
    setCheckingUpdate(true);
    try {
      const outcome = await checkAndFetchOtaUpdate();
      if (outcome.status === "downloaded") {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        Alert.alert(
          "发现新版本",
          "最新更新已下载完成，是否立即重启应用生效？",
          [
            { text: "稍后重启", style: "cancel" },
            {
              text: "立即重启",
              onPress: () => void reloadToApplyUpdate(),
            },
          ],
        );
      } else if (outcome.status === "up_to_date") {
        toastSuccess("当前已是最新版本");
      } else {
        Alert.alert("暂无法检查更新", outcome.reason);
      }
    } catch (err) {
      toastError(err instanceof Error ? err.message : "检查更新失败，请稍后重试");
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleOpenStorage = () => {
    void Haptics.selectionAsync();
    router.push("/storage");
  };

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: "设置" }} />
      <ScrollView
        style={styles.container}
        contentContainerStyle={styles.content}
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
      >
        {/* Account / Login Section */}
        <Text
          style={[
            typography.sectionHeader,
            styles.sectionTitle,
            { color: colors.textSecondary },
          ]}
        >
          账号与登录
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          {isAuthenticated ? (
            <View style={styles.loggedInWrap}>
              <View style={styles.userRow}>
                {member?.avatar ? (
                  <Image
                    source={{ uri: member.avatar }}
                    style={[
                      styles.avatar,
                      { backgroundColor: colors.surface2 },
                    ]}
                    contentFit="cover"
                  />
                ) : (
                  <View
                    style={[
                      styles.avatar,
                      styles.avatarPlaceholder,
                      { backgroundColor: colors.surface2 },
                    ]}
                  >
                    <Ionicons
                      name="person"
                      size={22}
                      color={colors.textSecondary}
                    />
                  </View>
                )}
                <View style={styles.userMeta}>
                  <Text
                    style={[typography.navTitle, { color: colors.textPrimary }]}
                  >
                    {member?.username ?? "已登录"}
                  </Text>
                  <Text style={[typography.metadata, { color: colors.brand }]}>
                    {AUTH_MODE_LABEL[authMode]}
                  </Text>
                  {hasToken && tokenInfo?.created ? (
                    <Text
                      style={[
                        typography.metadata,
                        { color: colors.textTertiary },
                      ]}
                    >
                      Token 创建于 {formatDate(tokenInfo.created)} • 已用{" "}
                      {tokenInfo.total_used} 次
                    </Text>
                  ) : null}
                </View>
              </View>

              {ENABLE_MULTI_ACCOUNT && savedTokenAccounts.length > 0 ? (
                <>
                  <View
                    style={[
                      styles.divider,
                      { backgroundColor: colors.divider },
                    ]}
                  />
                  <Text
                    style={[
                      typography.metadata,
                      { color: colors.textSecondary },
                    ]}
                  >
                    已保存的 Token 账号（点击切换）
                  </Text>
                  <View style={styles.savedAccountList}>
                    {savedTokenAccounts.map((acc) => {
                      const isCurrent = acc.token === token;
                      const isSwitching = switchingToken === acc.token;
                      return (
                        <Pressable
                          key={acc.token}
                          disabled={isCurrent || Boolean(switchingToken)}
                          onPress={() => void handleSwitchTokenAccount(acc)}
                          style={({ pressed }) => [
                            styles.savedAccountRow,
                            {
                              backgroundColor: isCurrent
                                ? `${colors.brand}12`
                                : pressed
                                  ? colors.surface2
                                  : "transparent",
                              borderColor: isCurrent
                                ? colors.brand
                                : colors.divider,
                            },
                          ]}
                        >
                          {acc.avatar ? (
                            <Image
                              source={{ uri: acc.avatar }}
                              style={[
                                styles.savedAvatar,
                                { backgroundColor: colors.surface2 },
                              ]}
                              contentFit="cover"
                            />
                          ) : (
                            <View
                              style={[
                                styles.savedAvatar,
                                styles.avatarPlaceholder,
                                { backgroundColor: colors.surface2 },
                              ]}
                            >
                              <Ionicons
                                name="person"
                                size={14}
                                color={colors.textSecondary}
                              />
                            </View>
                          )}
                          <Text
                            style={[
                              typography.body,
                              {
                                color: colors.textPrimary,
                                fontWeight: isCurrent ? "600" : "400",
                                flex: 1,
                              },
                            ]}
                            numberOfLines={1}
                          >
                            {acc.username}
                          </Text>
                          {isSwitching ? (
                            <ActivityIndicator
                              size="small"
                              color={colors.brand}
                            />
                          ) : isCurrent ? (
                            <View
                              style={[
                                styles.currentBadge,
                                { backgroundColor: colors.brand },
                              ]}
                            >
                              <Text
                                style={styles.currentBadgeText}
                                allowFontScaling={false}
                              >
                                当前
                              </Text>
                            </View>
                          ) : (
                            <Text
                              style={[
                                typography.metadata,
                                { color: colors.brand },
                              ]}
                            >
                              切换
                            </Text>
                          )}
                          <Pressable
                            hitSlop={8}
                            onPress={() => handleRemoveSavedAccount(acc)}
                            accessibilityLabel={`移除 ${acc.username}`}
                            style={({ pressed }) => [
                              styles.removeAccountBtn,
                              { opacity: pressed ? 0.5 : 1 },
                            ]}
                          >
                            <Ionicons
                              name="trash-outline"
                              size={16}
                              color={colors.textTertiary}
                            />
                          </Pressable>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              ) : null}

              <ApiTokenBanner />

              {hasToken && !hasWebSession ? (
                <Pressable
                  onPress={() => {
                    void Haptics.selectionAsync();
                    router.push({
                      pathname: "/web-signin",
                      params: { mode: "web" },
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="前往网页登录"
                  style={({ pressed }) => [
                    styles.webPromptBanner,
                    {
                      backgroundColor: `${colors.brand}12`,
                      borderColor: `${colors.brand}38`,
                      opacity: pressed ? 0.78 : 1,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.webPromptIcon,
                      { backgroundColor: `${colors.brand}1F` },
                    ]}
                  >
                    <Ionicons
                      name="globe-outline"
                      size={16}
                      color={colors.brand}
                    />
                  </View>
                  <View style={styles.webPromptText}>
                    <Text
                      style={[
                        styles.webPromptTitle,
                        { color: colors.textPrimary },
                      ]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      未登录网页会话
                    </Text>
                    <Text
                      style={[
                        styles.webPromptSubtitle,
                        { color: colors.textSecondary },
                      ]}
                      numberOfLines={1}
                      allowFontScaling={false}
                    >
                      如需发帖、与 V 友互动，请先完成网页登录
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.webPromptCta,
                      { backgroundColor: colors.brand },
                    ]}
                  >
                    <Text
                      style={styles.webPromptCtaText}
                      allowFontScaling={false}
                    >
                      去登录
                    </Text>
                  </View>
                </Pressable>
              ) : null}
            </View>
          ) : (
            <View style={styles.loginForm}>
              <ApiTokenBanner />

              <Pressable
                onPress={handleOpenSignin}
                style={({ pressed }) => [
                  styles.webLoginBtn,
                  {
                    backgroundColor: pressed
                      ? colors.brandPressed
                      : colors.brand,
                  },
                ]}
              >
                <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
                <Text style={[typography.button, { color: "#FFFFFF" }]}>
                  登录 V2EX
                </Text>
              </Pressable>
            </View>
          )}
        </View>

        {/* Appearance & Reading Preferences */}
        <Text
          style={[
            typography.sectionHeader,
            styles.sectionTitle,
            { color: colors.textSecondary },
          ]}
        >
          外观与阅读
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            主题模式
          </Text>
          <View style={styles.optionRow}>
            {(
              [
                { key: "system", label: "跟随系统" },
                { key: "light", label: "浅色" },
                { key: "dark", label: "深色" },
              ] as { key: ThemeMode; label: string }[]
            ).map((opt) => {
              const active = themeMode === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setThemeMode(opt.key);
                  }}
                  style={[
                    styles.optionPill,
                    {
                      backgroundColor: active ? colors.brand : colors.surface2,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.nodePill,
                      styles.optionText,
                      { color: active ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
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
                      { borderColor: active ? swatch : "transparent" },
                    ]}
                  >
                    <View
                      style={[styles.accentCircle, { backgroundColor: swatch }]}
                    >
                      {active ? (
                        <Ionicons name="checkmark" size={14} color="#FFFFFF" />
                      ) : null}
                    </View>
                  </View>
                </Pressable>
              );
            })}

            {Platform.OS === "ios" ? (
              <SwiftUIHost
                matchContents
                colorScheme={colors.isDark ? "dark" : "light"}
              >
                <SwiftUIColorPicker
                  selection={colors.brand}
                  supportsOpacity={false}
                  onSelectionChange={handleNativeColorPick}
                />
              </SwiftUIHost>
            ) : null}
          </View>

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
                onChangeText={setHexInput}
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
              disabled={
                !parsedHexPreview ||
                parsedHexPreview === colors.brand.toUpperCase()
              }
              style={({ pressed }) => [
                styles.hexApplyBtn,
                {
                  backgroundColor:
                    parsedHexPreview &&
                    parsedHexPreview !== colors.brand.toUpperCase()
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
                  {
                    color:
                      parsedHexPreview &&
                      parsedHexPreview !== colors.brand.toUpperCase()
                        ? "#FFFFFF"
                        : colors.textTertiary,
                  },
                ]}
              >
                应用
              </Text>
            </Pressable>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            列表样式
          </Text>
          <View style={styles.optionRow}>
            {(
              [
                { key: "card", label: "卡片视图" },
                { key: "classic", label: "经典紧凑" },
              ] as { key: ViewMode; label: string }[]
            ).map((opt) => {
              const active = viewMode === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setViewMode(opt.key);
                  }}
                  style={[
                    styles.optionPill,
                    {
                      backgroundColor: active ? colors.brand : colors.surface2,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.nodePill,
                      styles.optionText,
                      { color: active ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            回复样式
          </Text>
          <View style={styles.optionRow}>
            {(
              [
                { key: false, label: "平铺" },
                { key: true, label: "引用" },
              ] as { key: boolean; label: string }[]
            ).map((opt) => {
              const active = replyQuoteMode === opt.key;
              return (
                <Pressable
                  key={opt.label}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setReplyQuoteMode(opt.key);
                  }}
                  style={[
                    styles.optionPill,
                    {
                      backgroundColor: active ? colors.brand : colors.surface2,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.nodePill,
                      styles.optionText,
                      { color: active ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            外链打开方式
          </Text>
          <View style={styles.optionRow}>
            {(
              [
                { key: "in_app", label: "内置浏览器" },
                { key: "external", label: "外置浏览器" },
              ] as { key: ExternalLinkMode; label: string }[]
            ).map((opt) => {
              const active = externalLinkMode === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setExternalLinkMode(opt.key);
                  }}
                  style={[
                    styles.optionPill,
                    {
                      backgroundColor: active ? colors.brand : colors.surface2,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.nodePill,
                      styles.optionText,
                      { color: active ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Text style={[typography.metadata, { color: colors.textSecondary }]}>
            文字大小
          </Text>
          <View style={styles.optionRow}>
            {(
              [
                { key: "small", label: "小" },
                { key: "standard", label: "标准" },
                { key: "large", label: "大" },
                { key: "xlarge", label: "特大" },
              ] as { key: FontSizeMode; label: string }[]
            ).map((opt) => {
              const active = fontSizeMode === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setFontSizeMode(opt.key);
                  }}
                  style={[
                    styles.optionPill,
                    {
                      backgroundColor: active ? colors.brand : colors.surface2,
                    },
                  ]}
                >
                  <Text
                    style={[
                      typography.nodePill,
                      styles.optionText,
                      { color: active ? "#FFFFFF" : colors.textPrimary },
                    ]}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <View
            style={[
              styles.fontPreviewBox,
              { backgroundColor: colors.surface2, borderColor: colors.divider },
            ]}
          >
            <Text
              style={[
                scaledTypography.postTitle,
                { color: colors.textPrimary },
              ]}
              numberOfLines={1}
            >
              V2EX 创意工作者们的社区
            </Text>
            <Text
              style={[scaledTypography.body, { color: colors.textSecondary }]}
              numberOfLines={2}
            >
              这里预览帖子标题与正文在不同文字大小下的阅读效果，设置会实时生效并自动保存。
            </Text>
          </View>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push("/app-icon");
            }}
            style={({ pressed }) => [
              styles.actionRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Ionicons
              name="apps-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              应用图标
            </Text>
            <Image
              source={currentAppIcon.source}
              style={[
                styles.appIconPreview,
                { borderColor: colors.divider },
              ]}
              contentFit="cover"
            />
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textTertiary}
            />
          </Pressable>
        </View>

        {/* Image Service */}
        <Text
          style={[
            typography.sectionHeader,
            styles.sectionTitle,
            { color: colors.textSecondary },
          ]}
        >
          扩展服务
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push("/image-service");
            }}
            style={({ pressed }) => [
              styles.actionRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Ionicons
              name="sparkles-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              生图服务
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {!imageServiceEnabled
                ? "已关闭"
                : !imageServiceCustom
                  ? imageServiceHasBuiltIn
                    ? "默认服务"
                    : "纯文字模式"
                  : imageServiceUrl
                    ? "自定义"
                    : "自定义 · 未配置"}
            </Text>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textTertiary}
            />
          </Pressable>
        </View>

        {/* Auto Check-in */}
        <Text
          style={[
            typography.sectionHeader,
            styles.sectionTitle,
            { color: colors.textSecondary },
          ]}
        >
          每日签到
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <View style={styles.actionRow}>
            <Ionicons
              name="calendar-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              自动签到
            </Text>
            <Switch
              value={autoCheckinEnabled}
              onValueChange={(val) => void handleToggleAutoCheckin(val)}
              trackColor={{ false: colors.surface2, true: colors.brand }}
              ios_backgroundColor={colors.surface2}
            />
          </View>
          <Text style={[typography.metadata, { color: colors.textTertiary }]}>
            {hasWebSession
              ? "按 V2EX 官方 UTC 时区（北京时间每日 08:00 后）在打开应用或返回前台时自动领取登录铜币，已签到时不打扰。"
              : "按 V2EX 官方 UTC 时区（北京时间每日 08:00 后）自动领取登录铜币，需先完成网页登录。"}
          </Text>
        </View>

        {Platform.OS !== "web" ? (
          <>
            {/* Notifications */}
            <Text
              style={[
                typography.sectionHeader,
                styles.sectionTitle,
                { color: colors.textSecondary },
              ]}
            >
              消息通知
            </Text>
            <View style={[styles.card, { backgroundColor: colors.card }]}>
              <View style={styles.actionRow}>
                <Ionicons
                  name="notifications-outline"
                  size={18}
                  color={colors.textSecondary}
                />
                <Text
                  style={[
                    typography.body,
                    { color: colors.textPrimary, flex: 1 },
                  ]}
                >
                  后台消息通知
                </Text>
                <Switch
                  value={bgNotifyEnabled}
                  disabled={togglingNotify}
                  onValueChange={(val) => void handleToggleBgNotifications(val)}
                  trackColor={{ false: colors.surface2, true: colors.brand }}
                  ios_backgroundColor={colors.surface2}
                />
              </View>
              <Text
                style={[typography.metadata, { color: colors.textTertiary }]}
              >
                由系统在后台定时检查新消息并弹出本地通知，同步更新桌面角标，账号凭证仅保存在本机。
              </Text>
              {__DEV__ && bgNotifyEnabled ? (
                <>
                  <View
                    style={[
                      styles.divider,
                      { backgroundColor: colors.divider },
                    ]}
                  />
                  <Pressable
                    onPress={() => void handleSendTestNotification()}
                    style={({ pressed }) => [
                      styles.actionRow,
                      { opacity: pressed ? 0.6 : 1 },
                    ]}
                  >
                    <Ionicons
                      name="paper-plane-outline"
                      size={18}
                      color={colors.brand}
                    />
                    <Text
                      style={[
                        typography.body,
                        { color: colors.brand, flex: 1 },
                      ]}
                    >
                      发送示例通知
                    </Text>
                    <Ionicons
                      name="chevron-forward"
                      size={16}
                      color={colors.textTertiary}
                    />
                  </Pressable>
                </>
              ) : null}
            </View>
          </>
        ) : null}

        {/* Data & Cache */}
        <Text
          style={[
            typography.sectionHeader,
            styles.sectionTitle,
            { color: colors.textSecondary },
          ]}
        >
          数据与缓存
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          {rateLimit ? (
            <>
              <View style={styles.kvRow}>
                <Text style={[typography.body, { color: colors.textPrimary }]}>
                  API 剩余配额
                </Text>
                <Text
                  style={[typography.body, { color: colors.textSecondary }]}
                >
                  {rateLimit.remaining} / {rateLimit.limit}（每小时）
                </Text>
              </View>
              <View
                style={[styles.divider, { backgroundColor: colors.divider }]}
              />
            </>
          ) : null}

          <Pressable
            onPress={handleOpenStorage}
            style={({ pressed }) => [
              styles.actionRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Ionicons
              name="trash-bin-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              清理缓存
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {cacheSizeLabel}
            </Text>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textTertiary}
            />
          </Pressable>
        </View>

        {/* Safety & Legal */}
        <Text
          style={[
            typography.sectionHeader,
            styles.sectionTitle,
            { color: colors.textSecondary },
          ]}
        >
          安全与关于
        </Text>
        <View style={[styles.card, { backgroundColor: colors.card }]}>
          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push("/moderation");
            }}
            style={({ pressed }) => [
              styles.actionRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Ionicons
              name="shield-checkmark-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              屏蔽管理
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {moderationCount > 0 ? `${moderationCount} 项` : "无"}
            </Text>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textTertiary}
            />
          </Pressable>

          <View
            style={[styles.divider, { backgroundColor: colors.divider }]}
          />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push({ pathname: "/legal", params: { tab: "privacy" } });
            }}
            style={({ pressed }) => [
              styles.actionRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Ionicons
              name="lock-closed-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              隐私政策
            </Text>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textTertiary}
            />
          </Pressable>

          <View
            style={[styles.divider, { backgroundColor: colors.divider }]}
          />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              router.push({ pathname: "/legal", params: { tab: "terms" } });
            }}
            style={({ pressed }) => [
              styles.actionRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Ionicons
              name="document-text-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              用户协议与社区规范
            </Text>
            <Ionicons
              name="chevron-forward"
              size={16}
              color={colors.textTertiary}
            />
          </Pressable>

          <View
            style={[styles.divider, { backgroundColor: colors.divider }]}
          />

          <Pressable
            onPress={() => {
              void Haptics.selectionAsync();
              void openSupportForm();
            }}
            style={({ pressed }) => [
              styles.actionRow,
              { opacity: pressed ? 0.6 : 1 },
            ]}
          >
            <Ionicons
              name="chatbox-ellipses-outline"
              size={18}
              color={colors.textSecondary}
            />
            <Text
              style={[typography.body, { color: colors.textPrimary, flex: 1 }]}
            >
              反馈与举报
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              在线表单
            </Text>
            <Ionicons
              name="open-outline"
              size={15}
              color={colors.textTertiary}
            />
          </Pressable>

          <View
            style={[styles.divider, { backgroundColor: colors.divider }]}
          />

          <View style={styles.kvRow}>
            <Text style={[typography.body, { color: colors.textPrimary }]}>
              当前版本
            </Text>
            <Text style={[typography.body, { color: colors.textSecondary }]}>
              v{appVersion}
              {currentUpdateLabel ? ` (${currentUpdateLabel})` : ""}
            </Text>
          </View>

          {Platform.OS === "android" ? (
            <>
              <View
                style={[styles.divider, { backgroundColor: colors.divider }]}
              />
              <Pressable
                onPress={() => void handleCheckUpdate()}
                disabled={checkingUpdate}
                style={({ pressed }) => [
                  styles.actionRow,
                  { opacity: pressed || checkingUpdate ? 0.6 : 1 },
                ]}
              >
                <Ionicons
                  name="cloud-download-outline"
                  size={18}
                  color={colors.textSecondary}
                />
                <Text
                  style={[
                    typography.body,
                    { color: colors.textPrimary, flex: 1 },
                  ]}
                >
                  检查更新
                </Text>
                {checkingUpdate ? (
                  <ActivityIndicator size="small" color={colors.brand} />
                ) : (
                  <Ionicons
                    name="chevron-forward"
                    size={16}
                    color={colors.textTertiary}
                  />
                )}
              </Pressable>
            </>
          ) : null}
        </View>

        <Text
          style={[
            typography.metadata,
            styles.disclaimerText,
            { color: colors.textTertiary },
          ]}
        >
          V2Pal 是独立的非官方第三方 V2EX 社区客户端，与 V2EX 官方无隶属关系。
        </Text>

        {isAuthenticated ? (
          <Pressable
            onPress={handleLogout}
            style={({ pressed }) => [
              styles.bottomLogoutBtn,
              {
                backgroundColor: colors.card,
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <Ionicons
              name="log-out-outline"
              size={18}
              color={colors.alert}
            />
            <Text style={[typography.button, { color: colors.alert }]}>
              退出登录
            </Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </SafeScreen>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  sectionTitle: {
    marginTop: spacing.md,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  card: {
    borderRadius: radius.card,
    padding: spacing.lg,
    gap: spacing.md,
  },
  bottomLogoutBtn: {
    marginTop: spacing.lg,
    height: 48,
    borderRadius: radius.card,
    borderCurve: "continuous",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.xs,
  },
  loggedInWrap: {
    gap: spacing.md,
  },
  webPromptBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 9,
    borderRadius: radius.md,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
  webPromptIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
  },
  webPromptText: {
    flex: 1,
    gap: 1,
  },
  webPromptTitle: {
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 17,
  },
  webPromptSubtitle: {
    fontSize: 11.5,
    lineHeight: 15,
  },
  webPromptCta: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radius.pill,
  },
  webPromptCtaText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontWeight: "600",
  },
  userRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
  },
  avatar: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  avatarPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
  },
  userMeta: {
    flex: 1,
    gap: 2,
  },
  loginForm: {
    gap: spacing.md,
  },
  webLoginBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    height: 44,
    borderRadius: radius.pill,
  },
  input: {
    height: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 14,
  },
  tokenInputRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  tokenInputFlex: {
    flex: 1,
  },
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: "center",
    justifyContent: "center",
  },
  loginActions: {
    flexDirection: "row",
    gap: spacing.sm,
  },
  primaryBtn: {
    flex: 1,
    height: 42,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    height: 42,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  secondaryFullBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  flexBtn: {
    flex: 1,
  },
  savedAccountList: {
    gap: spacing.xs,
  },
  savedAccountRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  savedAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  currentBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  currentBadgeText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontWeight: "600",
  },
  removeAccountBtn: {
    padding: 4,
    marginLeft: 2,
  },
  outlineBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    height: 40,
    borderRadius: radius.pill,
    borderWidth: 1,
  },
  optionRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: spacing.sm,
  },
  optionPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
  },
  optionText: {
    fontSize: 13,
  },
  fontPreviewBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: 4,
  },
  accentRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 2,
  },
  accentRing: {
    padding: 3,
    borderRadius: 999,
    borderWidth: 2,
  },
  accentCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  hexRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
  },
  hexInputWrap: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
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
      ios: "Menlo",
      android: "monospace",
      default: "monospace",
    }),
    paddingVertical: 0,
  },
  hexApplyBtn: {
    height: 36,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  kvRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  actionRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingVertical: 4,
  },
  appIconPreview: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
  disclaimerText: {
    textAlign: "center",
    marginTop: spacing.lg,
    paddingHorizontal: spacing.md,
    lineHeight: 18,
  },
});
