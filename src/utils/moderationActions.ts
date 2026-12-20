import Constants from 'expo-constants';
import { ActionSheetIOS, Alert, Platform } from 'react-native';

import { openExternalUrl } from '@/utils/externalLink';

export const SUPPORT_FORM_URL = 'https://tally.so/r/NqWKLp';

export const REPORT_REASONS = [
  '垃圾广告或推广信息',
  '人身攻击、骚扰或仇恨言论',
  '色情低俗或令人不适的内容',
  '欺诈、违法或违规内容',
  '其他违反社区规范的内容',
] as const;

export interface ActionOption {
  label: string;
  destructive?: boolean;
  onPress: () => void;
}

export interface ActionMenuRequest {
  title?: string;
  message?: string;
  options: ActionOption[];
}

type ActionMenuPresenter = (request: ActionMenuRequest) => void;

let androidActionMenuPresenter: ActionMenuPresenter | null = null;

/**
 * Register the Android modal presenter used by showActionMenu so menus with >2 options
 * are not truncated by Android AlertDialog's 3-button limit.
 */
export function registerActionMenuPresenter(presenter: ActionMenuPresenter): () => void {
  androidActionMenuPresenter = presenter;
  return () => {
    if (androidActionMenuPresenter === presenter) {
      androidActionMenuPresenter = null;
    }
  };
}

export interface ModerationReportPayload {
  targetType: 'topic' | 'reply' | 'member';
  targetId: string;
  targetTitle?: string;
  authorUsername?: string;
  v2exUrl?: string;
  reason: string;
}

const TARGET_TYPE_LABEL: Record<ModerationReportPayload['targetType'], string> = {
  topic: '主题',
  reply: '回复',
  member: '用户',
};

/**
 * Build a pre-filled Tally form URL so users can submit formal UGC violation reports.
 */
export function buildModerationReportUrl(payload: ModerationReportPayload): string {
  const typeLabel = TARGET_TYPE_LABEL[payload.targetType];
  const appVersion = Constants.expoConfig?.version ?? '1.0.0';

  const entries: [string, string][] = [
    ['type', typeLabel],
    ['reason', payload.reason],
    ['targetId', payload.targetId],
  ];

  if (payload.targetTitle) {
    entries.push(['targetTitle', payload.targetTitle]);
  }
  if (payload.authorUsername) {
    entries.push(['author', `@${payload.authorUsername}`]);
  }
  if (payload.v2exUrl) {
    entries.push(['v2exUrl', payload.v2exUrl]);
  }

  entries.push(['appVersion', `V2Pal v${appVersion} (${Platform.OS})`]);

  const query = entries
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
  return `${SUPPORT_FORM_URL}?${query}`;
}

/**
 * Open the public Tally form for feedback or general support.
 */
export async function openSupportForm(): Promise<void> {
  await openExternalUrl(SUPPORT_FORM_URL);
}

/**
 * Prompt user to optionally submit the pre-filled report to the online form after local hiding/blocking.
 */
export function promptSubmitModerationReport(payload: ModerationReportPayload): void {
  const isMember = payload.targetType === 'member';
  Alert.alert(
    isMember ? '已屏蔽该用户' : '已隐藏该内容',
    isMember
      ? '该用户的全部主题与回复已立即从你的界面中隐藏。你可以前往在线表单提交正式举报，开发者将在 24 小时内跟进处理。'
      : '相关内容已立即从你的界面中隐藏。你可以前往在线表单提交正式举报，开发者将在 24 小时内跟进处理。',
    [
      { text: '完成', style: 'cancel' },
      {
        text: '前往提交举报',
        onPress: () => {
          void openExternalUrl(buildModerationReportUrl(payload));
        },
      },
    ],
  );
}

/**
 * Cross-platform action sheet: native ActionSheetIOS on iOS, Alert dialog on Android/web.
 */
export function showActionMenu(
  title: string | undefined,
  message: string | undefined,
  options: ActionOption[],
) {
  if (Platform.OS === 'ios') {
    const labels = [...options.map((o) => o.label), '取消'];
    const destructiveIndex = options.findIndex((o) => o.destructive);
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title,
        message,
        options: labels,
        cancelButtonIndex: labels.length - 1,
        destructiveButtonIndex: destructiveIndex >= 0 ? destructiveIndex : undefined,
      },
      (buttonIndex) => {
        if (buttonIndex >= 0 && buttonIndex < options.length) {
          options[buttonIndex]?.onPress();
        }
      },
    );
    return;
  }

  if (Platform.OS === 'android' && androidActionMenuPresenter) {
    androidActionMenuPresenter({ title, message, options });
    return;
  }

  Alert.alert(
    title ?? '更多操作',
    message,
    [
      ...options.map((o) => ({
        text: o.label,
        style: (o.destructive ? 'destructive' : 'default') as 'destructive' | 'default',
        onPress: o.onPress,
      })),
      { text: '取消', style: 'cancel' },
    ],
    { cancelable: true },
  );
}

/**
 * Prompt user to select a report reason for UGC content.
 */
export function showReportReasonSheet(
  targetLabel: string,
  onSelectReason: (reason: string) => void,
) {
  showActionMenu(
    `举报${targetLabel}`,
    '请选择举报原因。选择后相关内容将立即隐藏，你也可以继续向开发者提交举报单。',
    REPORT_REASONS.map((reason) => ({
      label: reason,
      destructive: false,
      onPress: () => onSelectReason(reason),
    })),
  );
}

/**
 * Prompt user to confirm community EULA before publishing UGC for the first time.
 */
export function promptEulaConsent(onAccept: () => void, onViewTerms?: () => void) {
  const buttons: {
    text: string;
    style?: 'cancel' | 'default' | 'destructive';
    onPress?: () => void;
  }[] = [{ text: '暂不同意', style: 'cancel' }];
  if (onViewTerms) {
    buttons.push({
      text: '查看条款',
      onPress: onViewTerms,
    });
  }
  buttons.push({
    text: '同意并继续',
    onPress: onAccept,
  });

  Alert.alert(
    '社区内容规范与用户协议',
    '使用 V2Pal 发布主题或回复前，请确认你已阅读并同意《用户协议与社区规范》。本应用对违法、色情、骚扰、仇恨言论及垃圾广告等不当内容采取零容忍政策，违规内容将被隐藏或举报处理。',
    buttons,
  );
}
