import { stripHtml } from '@/api/parsers/common';
import {
  detectNotificationTargetKind,
  extractNotificationActionText,
  extractWebNotificationHeaderHtml,
} from '@/api/parsers/notifications';
import type { NotificationItem, NotificationTargetKind } from '@/api/types';

export interface NotificationDisplayModel {
  actionLabel?: string;
  bodyText?: string;
  quoteText?: string;
  topicTitle?: string;
  emphasizeTopicTitle: boolean;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cleanNotificationSummary(item: NotificationItem): string {
  const payloadText = item.payload?.replace(/\s+/g, ' ').trim();
  const rawText = item.rawText?.trim() ?? '';

  if (
    rawText &&
    (/<div[^>]+class=["'][^"']*\bpayload\b/i.test(rawText) ||
      /<span[^>]+class=["'][^"']*\bsnow\b/i.test(rawText) ||
      /deleteNotification/i.test(rawText))
  ) {
    const extracted = stripHtml(extractWebNotificationHeaderHtml(rawText))
      .replace(/\s+/g, ' ')
      .trim();
    if (extracted) {
      return extracted;
    }
  }

  let text = item.summary.replace(/\s+/g, ' ').trim();
  if (!text) return '';

  if (payloadText && text.length > payloadText.length && text.endsWith(payloadText)) {
    text = text.slice(0, text.length - payloadText.length).trim();
  }

  const timeText = item.timeText?.replace(/\s+/g, ' ').trim();
  if (timeText) {
    const timeDeletePattern = new RegExp(`\\s+${escapeRegExp(timeText)}(?:\\s+删除)?$`);
    text = text.replace(timeDeletePattern, '').trim();
  }

  text = text
    .replace(/\s+(?:\d+\s*(?:秒|分钟|小时|天|个月|年)前|刚刚)\s+删除$/, '')
    .replace(/\s+删除$/, '')
    .trim();

  return text;
}

function resolveTargetKind(item: NotificationItem): NotificationTargetKind | undefined {
  if (item.targetKind === 'topic' || item.targetKind === 'reply') {
    return item.targetKind;
  }

  const payloadText = item.payload?.trim();
  const rawText = item.rawText?.trim() ?? '';

  let actionSource = '';
  if (rawText && /<a\b/i.test(rawText)) {
    const headerHtml = extractWebNotificationHeaderHtml(rawText);
    actionSource = extractNotificationActionText(headerHtml);
  } else {
    actionSource = cleanNotificationSummary(item);
    const topicTitle = item.topicTitle?.replace(/\s+/g, ' ').trim();
    if (topicTitle) {
      actionSource = actionSource.replace(topicTitle, ' ');
    }
    const actor = item.actorUsername?.trim();
    if (actor && actionSource.startsWith(actor)) {
      actionSource = actionSource.slice(actor.length);
    }
    actionSource = actionSource.replace(/\s+/g, ' ').trim();
  }

  return detectNotificationTargetKind(actionSource, item.kind, Boolean(payloadText));
}

export function resolveNotificationDisplay(item: NotificationItem): NotificationDisplayModel {
  const payloadText = item.payload?.trim() || undefined;
  const topicTitle = item.topicTitle?.trim() || undefined;

  if (item.kind === 'reply' || item.kind === 'mention') {
    return {
      actionLabel: undefined,
      bodyText: payloadText || cleanNotificationSummary(item) || undefined,
      topicTitle,
      emphasizeTopicTitle: false,
    };
  }

  if (item.kind === 'collect') {
    const targetKind = resolveTargetKind(item) ?? 'topic';
    const actionLabel = targetKind === 'reply' ? '收藏了你的回复' : '收藏了你的主题';
    const bodyText = topicTitle
      ? payloadText
      : payloadText || cleanNotificationSummary(item) || undefined;
    return {
      actionLabel,
      bodyText,
      topicTitle,
      emphasizeTopicTitle: Boolean(topicTitle && !bodyText),
    };
  }

  if (item.kind === 'thank') {
    const targetKind = resolveTargetKind(item) ?? (payloadText ? 'reply' : 'topic');
    const actionLabel = targetKind === 'reply' ? '感谢了你的回复' : '感谢了你的主题';
    const bodyText = topicTitle
      ? payloadText
      : payloadText || cleanNotificationSummary(item) || undefined;
    return {
      actionLabel,
      bodyText,
      topicTitle,
      emphasizeTopicTitle: Boolean(topicTitle && !bodyText),
    };
  }

  const bodyText = cleanNotificationSummary(item) || undefined;
  return {
    actionLabel: undefined,
    bodyText,
    quoteText: payloadText && payloadText !== bodyText ? payloadText : undefined,
    topicTitle,
    emphasizeTopicTitle: false,
  };
}
