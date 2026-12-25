import Ionicons from '@react-native-vector-icons/ionicons';
import * as Haptics from '@/utils/haptics';
import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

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

export interface ReplyLotterySubmitPayload {
  count: number;
  publishMode: LotteryPublishMode;
  template: LotteryTemplate;
  signal: AbortSignal;
  onProgress: (progress: LotteryCollectProgress) => void;
  onPublishing: () => void;
}

export interface ReplyLotteryTestResult {
  content: string;
  totalRepliesCount: number;
  validCandidatesCount: number;
  winnersCount: number;
}

export interface ReplyLotteryTestPayload {
  count: number;
  template: LotteryTemplate;
  signal: AbortSignal;
  onProgress: (progress: LotteryCollectProgress) => void;
}

export interface ReplyLotteryModalProps {
  visible: boolean;
  totalReplies?: number;
  canAppend?: boolean;
  onClose: () => void;
  onSubmit: (payload: ReplyLotterySubmitPayload) => Promise<void>;
  onTestDraw?: (payload: ReplyLotteryTestPayload) => Promise<ReplyLotteryTestResult>;
}

const QUICK_COUNTS = [1, 3, 5, 10] as const;

type ModalPhase = 'idle' | 'collecting' | 'publishing';

interface ReplyLotteryDialogProps {
  totalReplies?: number;
  canAppend?: boolean;
  onClose: () => void;
  onPhaseChange: (phase: ModalPhase) => void;
  onSubmit: (payload: ReplyLotterySubmitPayload) => Promise<void>;
  onTestDraw?: (payload: ReplyLotteryTestPayload) => Promise<ReplyLotteryTestResult>;
}

function ReplyLotteryDialog({
  totalReplies,
  canAppend,
  onClose,
  onPhaseChange,
  onSubmit,
  onTestDraw,
}: ReplyLotteryDialogProps) {
  const { colors, typography } = useAppTheme();
  const { template, saveTemplate } = useLotteryTemplate();
  const [templateDraft, setTemplateDraft] = useState<LotteryTemplate | null>(null);
  const [rulesExpanded, setRulesExpanded] = useState(false);
  const [countInput, setCountInput] = useState('1');
  const [publishMode, setPublishMode] = useState<LotteryPublishMode>('append');
  const [phase, setPhase] = useState<ModalPhase>('idle');
  const [progress, setProgress] = useState<LotteryCollectProgress | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [devTestResult, setDevTestResult] = useState<ReplyLotteryTestResult | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    onPhaseChange(phase);
  }, [onPhaseChange, phase]);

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
  const canDecrement = !isBusy && !isZeroReplies && stepperValue > 1;
  const canIncrement = !isBusy && !isZeroReplies && stepperValue < stepperMax;

  const quickCounts = QUICK_COUNTS.filter(
    (n) => totalReplies === undefined || totalReplies <= 0 || n <= totalReplies,
  );

  const applyCount = (num: number) => {
    if (isBusy || isZeroReplies) return;
    const clamped = Math.max(1, Math.min(stepperMax, Math.round(num)));
    void Haptics.selectionAsync();
    setSubmitError(null);
    setCountInput(String(clamped));
  };

  const handleCancel = () => {
    if (phase === 'publishing') return;
    if (phase === 'collecting') {
      abortControllerRef.current?.abort();
      return;
    }
    onClose();
  };

  const executeConfirm = async () => {
    if (!validation.ok || isBusy) return;
    void Haptics.selectionAsync();
    setSubmitError(null);
    setProgress(null);
    setPhase('collecting');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      await onSubmit({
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
  };

  const handleConfirm = () => {
    if (!validation.ok || isBusy) return;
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
  };

  const handleTestDraw = async () => {
    if (!__DEV__ || !onTestDraw || !validation.ok || isBusy) return;
    void Haptics.selectionAsync();
    setSubmitError(null);
    setDevTestResult(null);
    setProgress(null);
    setPhase('collecting');

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await onTestDraw({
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
  };

  const showInputError = !isBusy && !validation.ok && (countInput.trim().length > 0 || isZeroReplies);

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

  return (
    <KeyboardAvoidingView
      style={styles.backdrop}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 24 : 0}
    >
      <Pressable
        style={StyleSheet.absoluteFill}
        disabled={phase === 'publishing'}
        onPress={handleCancel}
      />

      <View style={[styles.dialog, { backgroundColor: colors.card, borderColor: colors.divider }]}>
        {templateDraft ? (
          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.dialogContent}
          >
            <View style={styles.header}>
              <Ionicons name="create-outline" size={18} color={colors.brand} />
              <Text style={[typography.navTitle, { color: colors.textPrimary, flex: 1 }]}>
                编辑开奖文案
              </Text>
              {templateDraft.prefix !== DEFAULT_LOTTERY_TEMPLATE.prefix ||
              templateDraft.suffix !== DEFAULT_LOTTERY_TEMPLATE.suffix ? (
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setTemplateDraft({ ...DEFAULT_LOTTERY_TEMPLATE });
                  }}
                >
                  <Text
                    style={[
                      typography.metadata,
                      { color: colors.textSecondary, fontWeight: '600' },
                    ]}
                  >
                    恢复默认
                  </Text>
                </Pressable>
              ) : null}
            </View>

            <View style={styles.templateFieldsRow}>
              <View style={styles.templateField}>
                <Text style={[typography.metadata, { color: colors.textSecondary }]}>前缀</Text>
                <TextInput
                  value={templateDraft.prefix}
                  onChangeText={(prefix) =>
                    setTemplateDraft((prev) => (prev ? { ...prev, prefix } : prev))
                  }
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
                  value={templateDraft.suffix}
                  onChangeText={(suffix) =>
                    setTemplateDraft((prev) => (prev ? { ...prev, suffix } : prev))
                  }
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

            <View style={[styles.previewBox, { backgroundColor: colors.surface2 }]}>
              <Text
                style={[typography.metadata, { color: colors.textSecondary, lineHeight: 18 }]}
                numberOfLines={3}
              >
                预览：{formatLotteryTemplatePreview(templateDraft)}
              </Text>
            </View>

            <View style={styles.actions}>
              <Pressable
                onPress={() => setTemplateDraft(null)}
                style={({ pressed }) => [
                  styles.btn,
                  { backgroundColor: colors.surface2, opacity: pressed ? 0.7 : 1 },
                ]}
              >
                <Text style={[typography.button, { color: colors.textSecondary }]}>取消</Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                  saveTemplate(templateDraft);
                  setTemplateDraft(null);
                }}
                style={({ pressed }) => [
                  styles.btn,
                  styles.confirmBtn,
                  { backgroundColor: pressed ? colors.brandPressed : colors.brand },
                ]}
              >
                <Text style={[typography.button, { color: '#FFFFFF' }]}>保存</Text>
              </Pressable>
            </View>
          </ScrollView>
        ) : (
        <ScrollView
          bounces={false}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={styles.dialogContent}
        >
        <View style={styles.header}>
          <Ionicons name="gift-outline" size={18} color={colors.brand} />
          <View style={styles.headerTitleWrap}>
            <Text style={[typography.navTitle, { color: colors.textPrimary }]}>开奖</Text>
            {typeof totalReplies === 'number' ? (
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                当前共 {totalReplies} 条评论
              </Text>
            ) : null}
          </View>
          <Pressable
            hitSlop={8}
            disabled={phase === 'publishing'}
            onPress={handleCancel}
            accessibilityRole="button"
            accessibilityLabel="关闭"
            style={({ pressed }) => ({
              opacity: phase === 'publishing' ? 0.35 : pressed ? 0.6 : 1,
            })}
          >
            <Ionicons name="close" size={20} color={colors.textSecondary} />
          </Pressable>
        </View>

        <View style={styles.stepperRow}>
          <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
            中奖数量
          </Text>
          <View
            style={[
              styles.stepperControl,
              {
                backgroundColor: colors.surface2,
                borderColor: showInputError ? colors.alert : colors.divider,
              },
            ]}
          >
            <Pressable
              disabled={!canDecrement}
              onPress={() => applyCount(stepperValue - 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="减少中奖人数"
              style={({ pressed }) => [
                styles.stepperBtn,
                { opacity: !canDecrement ? 0.35 : pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="remove" size={16} color={colors.textPrimary} />
            </Pressable>
            <View style={[styles.stepperDivider, { backgroundColor: colors.divider }]} />
            <TextInput
              value={countInput}
              onChangeText={(text) => {
                setSubmitError(null);
                setCountInput(text.replace(/[^\d]/g, ''));
              }}
              placeholder="1"
              placeholderTextColor={colors.textTertiary}
              editable={!isBusy && !isZeroReplies}
              keyboardType="number-pad"
              returnKeyType="done"
              selectTextOnFocus
              onSubmitEditing={handleConfirm}
              style={[styles.stepperInput, { color: colors.textPrimary }]}
            />
            <View style={[styles.stepperDivider, { backgroundColor: colors.divider }]} />
            <Pressable
              disabled={!canIncrement}
              onPress={() => applyCount(stepperValue + 1)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="增加中奖人数"
              style={({ pressed }) => [
                styles.stepperBtn,
                { opacity: !canIncrement ? 0.35 : pressed ? 0.6 : 1 },
              ]}
            >
              <Ionicons name="add" size={16} color={colors.textPrimary} />
            </Pressable>
          </View>
        </View>

        {quickCounts.length > 0 ? (
          <View style={styles.quickRow}>
            {quickCounts.map((num) => {
              const selected = countInput.trim() === String(num);
              return (
                <Pressable
                  key={num}
                  disabled={isBusy || isZeroReplies}
                  onPress={() => applyCount(num)}
                  accessibilityRole="button"
                  accessibilityLabel={`抽取 ${num} 人`}
                  style={({ pressed }) => [
                    styles.quickPill,
                    {
                      backgroundColor: selected ? colors.brand : colors.surface2,
                      opacity: isBusy || isZeroReplies ? 0.5 : pressed ? 0.72 : 1,
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.quickPillText,
                      { color: selected ? '#FFFFFF' : colors.textPrimary },
                    ]}
                    allowFontScaling={false}
                  >
                    {num} 人
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {showInputError ? (
          <Text style={[styles.errorText, { color: colors.alert }]}>{validation.error}</Text>
        ) : null}

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <View style={styles.templateSection}>
          <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
            开奖文案
          </Text>
          <Pressable
            disabled={isBusy}
            onPress={() => {
              void Haptics.selectionAsync();
              setTemplateDraft({ ...template });
            }}
            accessibilityRole="button"
            accessibilityLabel="修改开奖文案"
            style={({ pressed }) => [
              styles.previewBox,
              styles.templatePreviewRow,
              {
                backgroundColor: colors.surface2,
                opacity: isBusy ? 0.5 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text
              style={[typography.metadata, { color: colors.textPrimary, flex: 1, lineHeight: 19 }]}
              numberOfLines={3}
            >
              {formatLotteryTemplatePreview(template)}
            </Text>
            <Ionicons name="create-outline" size={16} color={colors.textSecondary} />
          </Pressable>
        </View>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />

        <View style={styles.radioList}>
          <Pressable
            disabled={isBusy || appendDisabled}
            onPress={() => {
              void Haptics.selectionAsync();
              setSubmitError(null);
              setPublishMode('append');
            }}
            accessibilityRole="radio"
            accessibilityState={{
              checked: effectivePublishMode === 'append',
              disabled: isBusy || appendDisabled,
            }}
            style={({ pressed }) => [
              styles.radioRow,
              { opacity: isBusy || appendDisabled ? 0.45 : pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons
              name="add-circle-outline"
              size={18}
              color={effectivePublishMode === 'append' ? colors.brand : colors.textSecondary}
            />
            <View style={styles.radioBody}>
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
                添加附言
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                {appendDisabled ? '附言次数已达上限' : '默认方式，失败时自动回退为发表回复'}
              </Text>
            </View>
            <Ionicons
              name={
                effectivePublishMode === 'append' ? 'checkmark-circle' : 'ellipse-outline'
              }
              size={20}
              color={effectivePublishMode === 'append' ? colors.brand : colors.textTertiary}
            />
          </Pressable>

          <View style={[styles.divider, { backgroundColor: colors.divider }]} />

          <Pressable
            disabled={isBusy}
            onPress={() => {
              void Haptics.selectionAsync();
              setSubmitError(null);
              setPublishMode('reply');
            }}
            accessibilityRole="radio"
            accessibilityState={{ checked: effectivePublishMode === 'reply', disabled: isBusy }}
            style={({ pressed }) => [
              styles.radioRow,
              { opacity: isBusy ? 0.5 : pressed ? 0.7 : 1 },
            ]}
          >
            <Ionicons
              name="chatbubble-outline"
              size={18}
              color={effectivePublishMode === 'reply' ? colors.brand : colors.textSecondary}
            />
            <View style={styles.radioBody}>
              <Text style={[typography.body, { color: colors.textPrimary, fontWeight: '500' }]}>
                发表回复
              </Text>
              <Text style={[typography.metadata, { color: colors.textSecondary }]}>
                直接发表评论，中奖用户可收到 @ 提醒
              </Text>
            </View>
            <Ionicons
              name={
                effectivePublishMode === 'reply' ? 'checkmark-circle' : 'ellipse-outline'
              }
              size={20}
              color={effectivePublishMode === 'reply' ? colors.brand : colors.textTertiary}
            />
          </Pressable>
        </View>

        {statusText ? (
          <View style={styles.statusRow}>
            <ActivityIndicator size="small" color={colors.brand} />
            <Text style={[styles.statusText, { color: colors.textSecondary }]}>{statusText}</Text>
          </View>
        ) : null}

        {submitError ? (
          <Text style={[styles.errorText, { color: colors.alert }]}>{submitError}</Text>
        ) : null}

        <View style={styles.actions}>
          <Pressable
            onPress={handleCancel}
            disabled={phase === 'publishing'}
            style={({ pressed }) => [
              styles.btn,
              {
                backgroundColor: colors.surface2,
                opacity: phase === 'publishing' ? 0.45 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text style={[typography.button, { color: colors.textSecondary }]}>取消</Text>
          </Pressable>

          <Pressable
            onPress={handleConfirm}
            disabled={!canConfirm}
            style={({ pressed }) => [
              styles.btn,
              styles.confirmBtn,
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
              style={[typography.button, { color: canConfirm ? '#FFFFFF' : colors.textTertiary }]}
            >
              {isBusy ? '开奖中…' : '开奖'}
            </Text>
          </Pressable>
        </View>

        {__DEV__ && onTestDraw ? (
          <Pressable
            onPress={() => void handleTestDraw()}
            disabled={!canConfirm}
            accessibilityRole="button"
            accessibilityLabel="开发测试开奖"
            style={({ pressed }) => [
              styles.devTestBtn,
              {
                backgroundColor: colors.surface2,
                borderColor: colors.divider,
                opacity: !canConfirm ? 0.45 : pressed ? 0.7 : 1,
              },
            ]}
          >
            <Text
              style={[
                typography.metadata,
                { color: colors.textPrimary, fontWeight: '600' },
              ]}
            >
              模拟开奖（仅开发模式，不发帖）
            </Text>
          </Pressable>
        ) : null}

        {__DEV__ && devTestResult ? (
          <View
            style={[
              styles.devResultBox,
              { backgroundColor: colors.surface2, borderColor: colors.divider },
            ]}
          >
            <Text style={[typography.metadata, { color: colors.brand, fontWeight: '600' }]}>
              DEV 模拟结果（未发帖）· 共 {devTestResult.totalRepliesCount} 条评论 · 有效{' '}
              {devTestResult.validCandidatesCount} 人
            </Text>
            <Text
              selectable
              style={[typography.body, { color: colors.textPrimary, lineHeight: 21 }]}
            >
              {devTestResult.content}
            </Text>
          </View>
        ) : null}

        <Text style={[typography.metadata, styles.hintText, { color: colors.textTertiary }]}>
          自动统计全部评论，过滤楼主及重复用户（仅计首次回复），开奖后直接发布不预览、不可重抽。
        </Text>

        <View
          style={[
            styles.rulesBox,
            { backgroundColor: colors.surface2, borderColor: colors.divider },
          ]}
        >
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
            <Ionicons
              name="information-circle-outline"
              size={16}
              color={colors.textSecondary}
            />
            <Text
              style={[
                typography.metadata,
                { color: colors.textPrimary, fontWeight: '600', flex: 1 },
              ]}
            >
              抽奖规则
            </Text>
            <Ionicons
              name={rulesExpanded ? 'chevron-up' : 'chevron-down'}
              size={15}
              color={colors.textTertiary}
            />
          </Pressable>

          {rulesExpanded ? (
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
                      { color: colors.textSecondary, lineHeight: 17 },
                    ]}
                  >
                    {item.description}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
        </View>
        </ScrollView>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

export function ReplyLotteryModal({
  visible,
  totalReplies,
  canAppend,
  onClose,
  onSubmit,
  onTestDraw,
}: ReplyLotteryModalProps) {
  const phaseRef = useRef<ModalPhase>('idle');

  const handleRequestClose = () => {
    if (phaseRef.current === 'publishing') return;
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleRequestClose}
    >
      {visible ? (
        <ReplyLotteryDialog
          totalReplies={totalReplies}
          canAppend={canAppend}
          onClose={onClose}
          onPhaseChange={(nextPhase) => {
            phaseRef.current = nextPhase;
          }}
          onSubmit={onSubmit}
          onTestDraw={onTestDraw}
        />
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.45)',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  dialog: {
    ...(Platform.OS === 'ios' && Platform.isPad
      ? { alignSelf: 'center' as const, width: '100%' as const, maxWidth: 520 }
      : {}),
    maxHeight: '88%',
    borderRadius: radius.card,
    borderCurve: 'continuous',
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
  },
  dialogContent: {
    padding: spacing.lg,
    gap: spacing.md,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  headerTitleWrap: {
    flex: 1,
    gap: 2,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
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
  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  quickPill: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radius.pill,
  },
  quickPillText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 16,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  radioList: {
    gap: spacing.sm,
  },
  radioRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: 2,
  },
  radioBody: {
    flex: 1,
    gap: 2,
  },
  hintText: {
    lineHeight: 17,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  statusText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.xs,
  },
  btn: {
    flex: 1,
    height: 42,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmBtn: {
    flex: 1.4,
  },
  devTestBtn: {
    height: 38,
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  devResultBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    padding: spacing.md,
    gap: 6,
  },
  templateSection: {
    gap: spacing.sm,
  },
  templatePreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  templateFieldsRow: {
    gap: spacing.sm,
  },
  templateField: {
    gap: 4,
  },
  templateInput: {
    height: 38,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    fontSize: 14,
  },
  previewBox: {
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  rulesBox: {
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    gap: spacing.sm,
  },
  rulesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rulesList: {
    gap: spacing.sm,
    paddingTop: 2,
  },
  ruleItem: {
    gap: 2,
  },
});
