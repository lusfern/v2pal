import {
  BottomSheet as SwiftUIBottomSheet,
  Button as SwiftUIButton,
  Group as SwiftUIGroup,
  Host as SwiftUIHost,
  NavigationStack as SwiftUINavigationStack,
  RNHostView,
  Toolbar as SwiftUIToolbar,
  ToolbarItem as SwiftUIToolbarItem,
} from '@expo/ui/swift-ui';
import {
  disabled,
  interactiveDismissDisabled,
  navigationBarTitleDisplayMode,
  navigationTitle,
  preferredColorScheme,
  tint,
} from '@expo/ui/swift-ui/modifiers';
import { isLiquidGlassAvailable } from 'expo-glass-effect';
import * as Haptics from '@/utils/haptics';
import { SymbolView } from 'expo-symbols';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type {
  ReplyLotteryModalProps,
  ReplyLotterySubmitPayload,
  ReplyLotteryTestPayload,
  ReplyLotteryTestResult,
} from '@/components/topicDetail/ReplyLotteryModal';
import { useLotteryTemplate } from '@/components/topicDetail/useLotteryTemplate';
import { useAppTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import { getErrorMessage } from '@/utils/errors';
import {
  DEFAULT_LOTTERY_TEMPLATE,
  formatLotteryTemplatePreview,
  isLotteryAbortError,
  LOTTERY_RULES_ITEMS,
  validateLotteryDrawCount,
  type LotteryCollectProgress,
  type LotteryPublishMode,
  type LotteryTemplate,
} from '@/utils/replyLottery';

export type {
  ReplyLotteryModalProps,
  ReplyLotterySubmitPayload,
  ReplyLotteryTestPayload,
  ReplyLotteryTestResult,
};

const QUICK_COUNTS = [1, 3, 5, 10] as const;

type ModalPhase = 'idle' | 'collecting' | 'publishing';

interface LotterySheetBodyProps {
  totalReplies?: number;
  countInput: string;
  stepperValue: number;
  stepperMax: number;
  quickCounts: readonly number[];
  effectivePublishMode: LotteryPublishMode;
  appendDisabled: boolean;
  template: LotteryTemplate;
  isBusy: boolean;
  isZeroReplies: boolean;
  canConfirm: boolean;
  validationError: string | null;
  statusText: string | null;
  submitError: string | null;
  devTestResult: ReplyLotteryTestResult | null;
  onChangeCountInput: (text: string) => void;
  onApplyCount: (num: number) => void;
  onSelectPublishMode: (mode: LotteryPublishMode) => void;
  onOpenTemplateEditor: () => void;
  onConfirm: () => void;
  onTestDraw?: () => void;
}

function LotterySheetBody({
  totalReplies,
  countInput,
  stepperValue,
  stepperMax,
  quickCounts,
  effectivePublishMode,
  appendDisabled,
  template,
  isBusy,
  isZeroReplies,
  canConfirm,
  validationError,
  statusText,
  submitError,
  devTestResult,
  onChangeCountInput,
  onApplyCount,
  onSelectPublishMode,
  onOpenTemplateEditor,
  onConfirm,
  onTestDraw,
}: LotterySheetBodyProps) {
  const { colors, typography } = useAppTheme();
  const [rulesExpanded, setRulesExpanded] = useState(false);
  const canDecrement = !isBusy && !isZeroReplies && stepperValue > 1;
  const canIncrement = !isBusy && !isZeroReplies && stepperValue < stepperMax;

  return (
    <ScrollView
      style={[styles.sheetRoot, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}
    >
      <Text
        style={[
          typography.sectionHeader,
          styles.sectionTitle,
          styles.firstSectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        中奖人数
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.stepperRow}>
          <View style={styles.stepperLabelWrap}>
            <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
              抽取数量
            </Text>
            {typeof totalReplies === 'number' ? (
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                当前共 {totalReplies} 条评论
              </Text>
            ) : null}
          </View>

          <View
            style={[
              styles.stepperControl,
              {
                backgroundColor: colors.surface2,
                borderColor: validationError ? colors.alert : colors.divider,
              },
            ]}
          >
            <Pressable
              disabled={!canDecrement}
              onPress={() => onApplyCount(stepperValue - 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="减少中奖人数"
              style={({ pressed }) => [
                styles.stepperBtn,
                { opacity: !canDecrement ? 0.35 : pressed ? 0.6 : 1 },
              ]}
            >
              <SymbolView name="minus" size={14} tintColor={colors.textPrimary} />
            </Pressable>

            <View style={[styles.stepperDivider, { backgroundColor: colors.divider }]} />

            <TextInput
              value={countInput}
              onChangeText={onChangeCountInput}
              editable={!isBusy && !isZeroReplies}
              keyboardType="number-pad"
              returnKeyType="done"
              selectTextOnFocus
              placeholder="1"
              placeholderTextColor={colors.textTertiary}
              accessibilityLabel="中奖人数输入框"
              style={[styles.stepperInput, { color: colors.textPrimary }]}
            />

            <View style={[styles.stepperDivider, { backgroundColor: colors.divider }]} />

            <Pressable
              disabled={!canIncrement}
              onPress={() => onApplyCount(stepperValue + 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="增加中奖人数"
              style={({ pressed }) => [
                styles.stepperBtn,
                { opacity: !canIncrement ? 0.35 : pressed ? 0.6 : 1 },
              ]}
            >
              <SymbolView name="plus" size={14} tintColor={colors.textPrimary} />
            </Pressable>
          </View>
        </View>

        {quickCounts.length > 0 ? (
          <>
            <View style={[styles.divider, { backgroundColor: colors.divider }]} />
            <View style={styles.optionRow}>
              {quickCounts.map((num) => {
                const active = countInput.trim() === String(num);
                return (
                  <Pressable
                    key={num}
                    disabled={isBusy || isZeroReplies}
                    onPress={() => onApplyCount(num)}
                    accessibilityRole="button"
                    accessibilityLabel={`抽取 ${num} 人`}
                    accessibilityState={{ selected: active, disabled: isBusy || isZeroReplies }}
                    style={({ pressed }) => [
                      styles.optionPill,
                      {
                        backgroundColor: active ? colors.brand : colors.surface2,
                        opacity: isBusy || isZeroReplies ? 0.5 : pressed ? 0.72 : 1,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        typography.nodePill,
                        styles.optionText,
                        { color: active ? '#FFFFFF' : colors.textPrimary },
                      ]}
                      allowFontScaling={false}
                    >
                      {num} 人
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        ) : null}

        {validationError ? (
          <Text style={[typography.metadata, { color: colors.alert }]}>{validationError}</Text>
        ) : null}
      </View>

      <Text
        style={[
          typography.sectionHeader,
          styles.sectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        开奖文案
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Pressable
          disabled={isBusy}
          onPress={() => {
            void Haptics.selectionAsync();
            onOpenTemplateEditor();
          }}
          accessibilityRole="button"
          accessibilityLabel="修改开奖文案"
          style={({ pressed }) => [
            styles.templatePreviewRow,
            { opacity: isBusy ? 0.5 : pressed ? 0.68 : 1 },
          ]}
        >
          <Text style={[typography.body, { color: colors.textPrimary, flex: 1, lineHeight: 21 }]}>
            {formatLotteryTemplatePreview(template)}
          </Text>
          <SymbolView name="square.and.pencil" size={16} tintColor={colors.textSecondary} />
        </Pressable>
      </View>

      <Text
        style={[
          typography.sectionHeader,
          styles.sectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        发布方式
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Pressable
          disabled={isBusy || appendDisabled}
          onPress={() => onSelectPublishMode('append')}
          accessibilityRole="radio"
          accessibilityState={{
            checked: effectivePublishMode === 'append',
            disabled: isBusy || appendDisabled,
          }}
          style={({ pressed }) => [
            styles.radioRow,
            { opacity: isBusy || appendDisabled ? 0.45 : pressed ? 0.68 : 1 },
          ]}
        >
          <SymbolView
            name="plus.circle"
            size={18}
            tintColor={
              effectivePublishMode === 'append' ? colors.brand : colors.textSecondary
            }
          />
          <View style={styles.radioBody}>
            <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
              添加附言
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              {appendDisabled ? '附言次数已达上限' : '默认方式，失败时自动回退为发表回复'}
            </Text>
          </View>
          <SymbolView
            name={effectivePublishMode === 'append' ? 'checkmark.circle.fill' : 'circle'}
            size={21}
            tintColor={
              effectivePublishMode === 'append' ? colors.brand : colors.textTertiary
            }
          />
        </Pressable>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <Pressable
          disabled={isBusy}
          onPress={() => onSelectPublishMode('reply')}
          accessibilityRole="radio"
          accessibilityState={{ checked: effectivePublishMode === 'reply', disabled: isBusy }}
          style={({ pressed }) => [
            styles.radioRow,
            { opacity: isBusy ? 0.5 : pressed ? 0.68 : 1 },
          ]}
        >
          <SymbolView
            name="bubble.left"
            size={18}
            tintColor={
              effectivePublishMode === 'reply' ? colors.brand : colors.textSecondary
            }
          />
          <View style={styles.radioBody}>
            <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
              发表回复
            </Text>
            <Text style={[typography.metadata, { color: colors.textSecondary }]}>
              直接发表评论，中奖用户可收到 @ 提醒
            </Text>
          </View>
          <SymbolView
            name={effectivePublishMode === 'reply' ? 'checkmark.circle.fill' : 'circle'}
            size={21}
            tintColor={
              effectivePublishMode === 'reply' ? colors.brand : colors.textTertiary
            }
          />
        </Pressable>
      </View>

      {statusText ? (
        <View style={[styles.statusCard, { backgroundColor: colors.card }]}>
          <ActivityIndicator size="small" color={colors.brand} />
          <Text style={[typography.body, { color: colors.textSecondary, flex: 1 }]}>
            {statusText}
          </Text>
        </View>
      ) : null}

      {submitError ? (
        <View style={[styles.statusCard, { backgroundColor: colors.card }]}>
          <SymbolView name="exclamationmark.circle.fill" size={18} tintColor={colors.alert} />
          <Text style={[typography.metadata, { color: colors.alert, flex: 1 }]}>
            {submitError}
          </Text>
        </View>
      ) : null}

      <Pressable
        disabled={!canConfirm}
        onPress={onConfirm}
        accessibilityRole="button"
        accessibilityLabel="开奖"
        style={({ pressed }) => [
          styles.primaryBtn,
          {
            backgroundColor: !canConfirm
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
            { color: canConfirm ? '#FFFFFF' : colors.textTertiary },
          ]}
        >
          {isBusy ? '开奖中…' : '开奖'}
        </Text>
      </Pressable>

      {__DEV__ && onTestDraw ? (
        <Pressable
          disabled={!canConfirm}
          onPress={onTestDraw}
          accessibilityRole="button"
          accessibilityLabel="开发测试开奖"
          style={({ pressed }) => [
            styles.devTestBtn,
            {
              backgroundColor: colors.card,
              borderColor: colors.divider,
              opacity: !canConfirm ? 0.45 : pressed ? 0.72 : 1,
            },
          ]}
        >
          <SymbolView name="flask" size={15} tintColor={colors.brand} />
          <Text style={[typography.button, { color: colors.textPrimary, fontSize: 14 }]}>
            模拟开奖（仅开发模式，不发帖）
          </Text>
        </Pressable>
      ) : null}

      {__DEV__ && devTestResult ? (
        <View style={[styles.devResultCard, { backgroundColor: colors.card }]}>
          <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
            DEV 模拟结果（未发帖）· 共 {devTestResult.totalRepliesCount} 条评论 · 有效{' '}
            {devTestResult.validCandidatesCount} 人
          </Text>
          <View style={[styles.divider, { backgroundColor: colors.divider }]} />
          <Text
            selectable
            style={[typography.body, { color: colors.textPrimary, lineHeight: 22 }]}
          >
            {devTestResult.content}
          </Text>
        </View>
      ) : null}

      <Text style={[typography.metadata, styles.hint, { color: colors.textTertiary }]}>
        自动统计全部评论，过滤楼主及重复用户（仅计首次回复），开奖后直接发布不预览、不可重抽。
      </Text>

      <View style={[styles.rulesCard, { backgroundColor: colors.card }]}>
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            setRulesExpanded((prev) => !prev);
          }}
          accessibilityRole="button"
          accessibilityLabel="抽奖规则"
          accessibilityState={{ expanded: rulesExpanded }}
          style={({ pressed }) => [styles.rulesHeader, { opacity: pressed ? 0.68 : 1 }]}
        >
          <SymbolView name="info.circle" size={16} tintColor={colors.textSecondary} />
          <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500', flex: 1 }]}>
            抽奖规则
          </Text>
          <SymbolView
            name={rulesExpanded ? 'chevron.up' : 'chevron.down'}
            size={13}
            tintColor={colors.textTertiary}
          />
        </Pressable>

        {rulesExpanded ? (
          <>
            <View style={[styles.divider, { backgroundColor: colors.divider }]} />
            <View style={styles.rulesList}>
              {LOTTERY_RULES_ITEMS.map((item) => (
                <View key={item.title} style={styles.ruleItem}>
                  <Text
                    style={[
                      typography.metadata,
                      { color: colors.textPrimary, fontWeight: '600' },
                    ]}
                  >
                    {item.title}
                  </Text>
                  <Text
                    style={[
                      typography.metadata,
                      { color: colors.textSecondary, lineHeight: 18 },
                    ]}
                  >
                    {item.description}
                  </Text>
                </View>
              ))}
            </View>
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

interface LotteryTemplateEditorBodyProps {
  draft: LotteryTemplate;
  onChangePrefix: (text: string) => void;
  onChangeSuffix: (text: string) => void;
  onResetDefault: () => void;
}

function LotteryTemplateEditorBody({
  draft,
  onChangePrefix,
  onChangeSuffix,
  onResetDefault,
}: LotteryTemplateEditorBodyProps) {
  const { colors, typography } = useAppTheme();
  const isCustomDraft =
    draft.prefix !== DEFAULT_LOTTERY_TEMPLATE.prefix ||
    draft.suffix !== DEFAULT_LOTTERY_TEMPLATE.suffix;

  return (
    <ScrollView
      style={[styles.sheetRoot, { backgroundColor: colors.canvas }]}
      contentContainerStyle={styles.scrollContent}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      showsVerticalScrollIndicator={false}
    >
      <Text
        style={[
          typography.sectionHeader,
          styles.sectionTitle,
          styles.firstSectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        文案内容
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <View style={styles.templateField}>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>前缀</Text>
          <TextInput
            value={draft.prefix}
            onChangeText={onChangePrefix}
            autoFocus
            placeholder="例如：恭喜"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.templateInput,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />
        </View>

        <View style={styles.templateField}>
          <Text style={[typography.metadata, { color: colors.textSecondary }]}>后缀</Text>
          <TextInput
            value={draft.suffix}
            onChangeText={onChangeSuffix}
            placeholder="例如：，请联系我领奖"
            placeholderTextColor={colors.textTertiary}
            style={[
              styles.templateInput,
              {
                backgroundColor: colors.surface2,
                color: colors.textPrimary,
                borderColor: colors.divider,
              },
            ]}
          />
        </View>
      </View>

      <Text
        style={[
          typography.sectionHeader,
          styles.sectionTitle,
          { color: colors.textSecondary },
        ]}
      >
        实时预览
      </Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[typography.body, { color: colors.textPrimary, lineHeight: 22 }]}>
          {formatLotteryTemplatePreview(draft)}
        </Text>
      </View>

      <Text style={[typography.metadata, styles.hint, { color: colors.textTertiary }]}>
        中间部分会自动替换为实际抽中的「#楼层 @用户名」，留空前缀和后缀则仅输出中奖名单。保存后会持久记住。
      </Text>

      {isCustomDraft ? (
        <Pressable
          onPress={() => {
            void Haptics.selectionAsync();
            onResetDefault();
          }}
          accessibilityRole="button"
          accessibilityLabel="恢复默认文案"
          style={({ pressed }) => [
            styles.resetDefaultBtn,
            {
              backgroundColor: colors.card,
              borderColor: colors.divider,
              opacity: pressed ? 0.68 : 1,
            },
          ]}
        >
          <Text style={[typography.button, { color: colors.textSecondary, fontSize: 14 }]}>
            恢复默认文案
          </Text>
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

/**
 * iOS native full-height SwiftUI sheet hosting project-styled lottery form.
 */
export function ReplyLotteryModal({
  visible,
  totalReplies,
  canAppend,
  onClose,
  onSubmit: onSubmitLottery,
  onTestDraw: onTestLottery,
}: ReplyLotteryModalProps) {
  const { colors } = useAppTheme();
  const colorScheme = colors.isDark ? 'dark' : 'light';
  const useLiquidGlass = isLiquidGlassAvailable();
  const { template, saveTemplate } = useLotteryTemplate();

  const [countInput, setCountInput] = useState('1');
  const [publishMode, setPublishMode] = useState<LotteryPublishMode>('append');
  const [phase, setPhase] = useState<ModalPhase>('idle');
  const [progress, setProgress] = useState<LotteryCollectProgress | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [devTestResult, setDevTestResult] = useState<ReplyLotteryTestResult | null>(null);
  const [templateDraft, setTemplateDraft] = useState<LotteryTemplate | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    return () => {
      mountedRef.current = false;
      abortControllerRef.current?.abort();
    };
  }, []);

  const appendDisabled = canAppend === false;
  const effectivePublishMode: LotteryPublishMode =
    publishMode === 'append' && appendDisabled ? 'reply' : publishMode;

  const validation = validateLotteryDrawCount(countInput, totalReplies);
  const isBusy = phase !== 'idle';
  const isZeroReplies = typeof totalReplies === 'number' && totalReplies <= 0;
  const canConfirm = validation.ok && !isBusy;

  const stepperMax =
    typeof totalReplies === 'number' && totalReplies > 0 ? totalReplies : 999;
  const parsedCount = Number.parseInt(countInput.trim(), 10);
  const stepperValue = Number.isInteger(parsedCount)
    ? Math.max(1, Math.min(stepperMax, parsedCount))
    : 1;

  const quickCounts = useMemo(
    () =>
      QUICK_COUNTS.filter(
        (n) => totalReplies === undefined || totalReplies <= 0 || n <= totalReplies,
      ),
    [totalReplies],
  );

  const resetState = useCallback(() => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setCountInput('1');
    setPublishMode('append');
    setPhase('idle');
    setProgress(null);
    setSubmitError(null);
    setDevTestResult(null);
    setTemplateDraft(null);
  }, []);

  const handleOpenTemplateEditor = useCallback(() => {
    Keyboard.dismiss();
    setTemplateDraft({ ...template });
  }, [template]);

  const handleCancelTemplateEditor = useCallback(() => {
    Keyboard.dismiss();
    setTemplateDraft(null);
  }, []);

  const handleSaveTemplateEditor = useCallback(() => {
    if (!templateDraft) return;
    Keyboard.dismiss();
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    saveTemplate(templateDraft);
    setTemplateDraft(null);
  }, [saveTemplate, templateDraft]);

  const handleCloseAction = useCallback(() => {
    if (phase === 'publishing') return;
    if (phase === 'collecting') {
      abortControllerRef.current?.abort();
      return;
    }
    onClose();
  }, [onClose, phase]);

  const handleIsPresentedChange = useCallback(
    (isPresented: boolean) => {
      if (!isPresented) {
        if (phase === 'publishing') return;
        abortControllerRef.current?.abort();
        onClose();
      }
    },
    [onClose, phase],
  );

  const handleChangeCountInput = useCallback((raw: string) => {
    setSubmitError(null);
    setCountInput(raw.replace(/[^\d]/g, ''));
  }, []);

  const handleApplyCount = useCallback(
    (num: number) => {
      if (isBusy || isZeroReplies) return;
      const clamped = Math.max(1, Math.min(stepperMax, Math.round(num)));
      void Haptics.selectionAsync();
      setSubmitError(null);
      setCountInput(String(clamped));
    },
    [isBusy, isZeroReplies, stepperMax],
  );

  const handleSelectPublishMode = useCallback((mode: LotteryPublishMode) => {
    void Haptics.selectionAsync();
    setSubmitError(null);
    setPublishMode(mode);
  }, []);

  const executeConfirm = useCallback(async () => {
    if (!validation.ok || isBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    setSubmitError(null);
    setProgress(null);
    setPhase('collecting');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      await onSubmitLottery({
        count: validation.count,
        publishMode: effectivePublishMode,
        template,
        signal: controller.signal,
        onProgress: (nextProgress) => {
          if (mountedRef.current) {
            setProgress(nextProgress);
          }
        },
        onPublishing: () => {
          if (mountedRef.current) {
            setPhase('publishing');
          }
        },
      });
    } catch (err) {
      if (!mountedRef.current) return;
      if (isLotteryAbortError(err)) {
        setPhase('idle');
        setProgress(null);
        return;
      }
      setPhase('idle');
      setProgress(null);
      setSubmitError(getErrorMessage(err));
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  }, [effectivePublishMode, isBusy, onSubmitLottery, template, validation]);

  const handleConfirm = useCallback(() => {
    if (!validation.ok || isBusy) return;
    Keyboard.dismiss();
    const modeLabel = effectivePublishMode === 'append' ? '添加附言' : '发表回复';
    Alert.alert(
      '确认开奖？',
      `将随机抽取 ${validation.count} 位中奖用户（自动过滤楼主及重复用户），并直接通过「${modeLabel}」发布，开奖后不可预览或重抽。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '确认开奖',
          onPress: () => {
            void executeConfirm();
          },
        },
      ],
    );
  }, [effectivePublishMode, executeConfirm, isBusy, validation]);

  const handleTestDraw = useCallback(async () => {
    if (!__DEV__ || !onTestLottery || !validation.ok || isBusy) return;
    Keyboard.dismiss();
    void Haptics.selectionAsync();
    setSubmitError(null);
    setDevTestResult(null);
    setProgress(null);
    setPhase('collecting');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await onTestLottery({
        count: validation.count,
        template,
        signal: controller.signal,
        onProgress: (nextProgress) => {
          if (mountedRef.current) {
            setProgress(nextProgress);
          }
        },
      });
      if (!mountedRef.current) return;
      setPhase('idle');
      setProgress(null);
      setDevTestResult(result);
    } catch (err) {
      if (!mountedRef.current) return;
      setPhase('idle');
      setProgress(null);
      if (!isLotteryAbortError(err)) {
        setSubmitError(getErrorMessage(err));
      }
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
      }
    }
  }, [isBusy, onTestLottery, template, validation]);

  const validationError =
    !isBusy && !validation.ok && (countInput.trim().length > 0 || isZeroReplies)
      ? validation.error
      : null;

  const statusText =
    phase === 'collecting'
      ? progress
        ? `正在统计全部评论（第 ${progress.loadedPages}${
            progress.estimatedTotalPages ? `/${progress.estimatedTotalPages}` : ''
          } 页）…`
        : '正在统计全部评论…'
      : phase === 'publishing'
        ? effectivePublishMode === 'append'
          ? '正在开奖并添加附言…'
          : '正在开奖并发表回复…'
        : null;

  const sheetModifiers = useMemo(
    () => [preferredColorScheme(colorScheme), interactiveDismissDisabled(phase === 'publishing')],
    [colorScheme, phase],
  );

  const isEditingTemplate = templateDraft !== null;

  const mainToolbarModifiers = useMemo(
    () => [navigationTitle('开奖'), navigationBarTitleDisplayMode('inline')],
    [],
  );

  const editorSheetModifiers = useMemo(
    () => [preferredColorScheme(colorScheme)],
    [colorScheme],
  );

  const editorToolbarModifiers = useMemo(
    () => [navigationTitle('编辑开奖文案'), navigationBarTitleDisplayMode('inline')],
    [],
  );

  const handleEditorPresentedChange = useCallback((isPresented: boolean) => {
    if (!isPresented) {
      Keyboard.dismiss();
      setTemplateDraft(null);
    }
  }, []);

  return (
    <SwiftUIHost
      colorScheme={colorScheme}
      seedColor={colors.brand}
      pointerEvents="none"
      style={styles.hiddenHost}
    >
      <SwiftUIBottomSheet
        isPresented={visible}
        onIsPresentedChange={handleIsPresentedChange}
        onDismiss={resetState}
      >
        <SwiftUIGroup modifiers={sheetModifiers}>
          <SwiftUINavigationStack>
            <SwiftUIToolbar modifiers={mainToolbarModifiers}>
              <RNHostView>
                <LotterySheetBody
                  totalReplies={totalReplies}
                  countInput={countInput}
                  stepperValue={stepperValue}
                  stepperMax={stepperMax}
                  quickCounts={quickCounts}
                  effectivePublishMode={effectivePublishMode}
                  appendDisabled={appendDisabled}
                  template={template}
                  isBusy={isBusy}
                  isZeroReplies={isZeroReplies}
                  canConfirm={canConfirm}
                  validationError={validationError}
                  statusText={statusText}
                  submitError={submitError}
                  devTestResult={devTestResult}
                  onChangeCountInput={handleChangeCountInput}
                  onApplyCount={handleApplyCount}
                  onSelectPublishMode={handleSelectPublishMode}
                  onOpenTemplateEditor={handleOpenTemplateEditor}
                  onConfirm={handleConfirm}
                  onTestDraw={__DEV__ && onTestLottery ? () => void handleTestDraw() : undefined}
                />
              </RNHostView>

              <SwiftUIToolbar.Content>
                <SwiftUIToolbarItem placement="topBarLeading">
                  {useLiquidGlass ? (
                    <SwiftUIButton
                      role="close"
                      modifiers={[disabled(phase === 'publishing')]}
                      onPress={handleCloseAction}
                    />
                  ) : (
                    <SwiftUIButton
                      label={phase === 'collecting' ? '取消' : '关闭'}
                      systemImage="xmark"
                      modifiers={[disabled(phase === 'publishing')]}
                      onPress={handleCloseAction}
                    />
                  )}
                </SwiftUIToolbarItem>
                <SwiftUIToolbarItem placement="topBarTrailing">
                  <SwiftUIButton
                    label={isBusy ? '开奖中…' : '开奖'}
                    modifiers={[disabled(!canConfirm)]}
                    onPress={handleConfirm}
                  />
                </SwiftUIToolbarItem>
              </SwiftUIToolbar.Content>
            </SwiftUIToolbar>
          </SwiftUINavigationStack>

          <SwiftUIBottomSheet
            isPresented={isEditingTemplate}
            onIsPresentedChange={handleEditorPresentedChange}
            onDismiss={handleCancelTemplateEditor}
          >
            <SwiftUIGroup modifiers={editorSheetModifiers}>
              <SwiftUINavigationStack>
                <SwiftUIToolbar modifiers={editorToolbarModifiers}>
                  <RNHostView>
                    <LotteryTemplateEditorBody
                      draft={templateDraft ?? template}
                      onChangePrefix={(prefix) =>
                        setTemplateDraft((prev) => ({ ...(prev ?? template), prefix }))
                      }
                      onChangeSuffix={(suffix) =>
                        setTemplateDraft((prev) => ({ ...(prev ?? template), suffix }))
                      }
                      onResetDefault={() => setTemplateDraft({ ...DEFAULT_LOTTERY_TEMPLATE })}
                    />
                  </RNHostView>

                  <SwiftUIToolbar.Content>
                    <SwiftUIToolbarItem placement="topBarLeading">
                      {useLiquidGlass ? (
                        <SwiftUIButton role="close" onPress={handleCancelTemplateEditor} />
                      ) : (
                        <SwiftUIButton
                          label="取消"
                          systemImage="xmark"
                          onPress={handleCancelTemplateEditor}
                        />
                      )}
                    </SwiftUIToolbarItem>
                    <SwiftUIToolbarItem placement="topBarTrailing">
                      <SwiftUIButton
                        label="保存"
                        systemImage="checkmark"
                        modifiers={[tint(colors.brand)]}
                        onPress={handleSaveTemplateEditor}
                      />
                    </SwiftUIToolbarItem>
                  </SwiftUIToolbar.Content>
                </SwiftUIToolbar>
              </SwiftUINavigationStack>
            </SwiftUIGroup>
          </SwiftUIBottomSheet>
        </SwiftUIGroup>
      </SwiftUIBottomSheet>
    </SwiftUIHost>
  );
}

const styles = StyleSheet.create({
  hiddenHost: {
    position: 'absolute',
    width: 0,
    height: 0,
  },
  sheetRoot: {
    flex: 1,
  },
  scrollContent: {
    padding: spacing.lg,
    paddingBottom: 40,
  },
  sectionTitle: {
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
    marginLeft: spacing.xs,
  },
  firstSectionTitle: {
    marginTop: 0,
  },
  card: {
    borderRadius: radius.card,
    borderCurve: 'continuous',
    padding: spacing.lg,
    gap: spacing.md,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  stepperLabelWrap: {
    flex: 1,
    gap: 2,
  },
  stepperControl: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 38,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  stepperBtn: {
    width: 38,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepperDivider: {
    width: StyleSheet.hairlineWidth,
    height: 18,
  },
  stepperInput: {
    minWidth: 48,
    paddingHorizontal: spacing.sm,
    textAlign: 'center',
    fontSize: 16,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    paddingVertical: 0,
  },
  optionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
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
  radioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingVertical: 2,
  },
  radioBody: {
    flex: 1,
    gap: 2,
  },
  hint: {
    marginTop: spacing.sm,
    marginHorizontal: spacing.xs,
    lineHeight: 18,
  },
  statusCard: {
    marginTop: spacing.md,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  primaryBtn: {
    marginTop: spacing.xl,
    height: 46,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devTestBtn: {
    marginTop: spacing.sm,
    height: 42,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  devResultCard: {
    marginTop: spacing.md,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    padding: spacing.lg,
    gap: spacing.sm,
  },
  templatePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  templateField: {
    gap: 6,
  },
  templateInput: {
    height: 40,
    borderRadius: radius.md,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 15,
  },
  resetDefaultBtn: {
    marginTop: spacing.lg,
    height: 42,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rulesCard: {
    marginTop: spacing.md,
    borderRadius: radius.card,
    borderCurve: 'continuous',
    padding: spacing.lg,
    gap: spacing.md,
  },
  rulesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  rulesList: {
    gap: spacing.md,
  },
  ruleItem: {
    gap: 3,
  },
});
