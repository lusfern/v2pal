import { requestWeb, V2exApiError } from '@/api/client';
import { parseOnceFromHtml, parseWebNotificationsHtml } from '@/api/parsers';
import type { NotificationItem, PaginatedResult } from '@/api/types';
import {
  assertActionOnce,
  assertNotCloudflare,
  assertWebLoggedIn,
  captureWebPageMeta,
  invalidateSessionOnce,
  recordSessionOnce,
  requestSignedInWeb,
  resolveSessionOnce,
  withWebMutationLock,
} from '@/api/web/runtime';

export const webNotifications = {
  /** GET /notifications?p=:page */
  async list(page = 1): Promise<PaginatedResult<NotificationItem>> {
    const path = page > 1 ? `/notifications?p=${page}` : '/notifications';
    const html = await requestSignedInWeb(path);
    if (
      html.includes('cf-browser-verification') ||
      html.includes('challenge-platform') ||
      /<title>\s*Just a moment/i.test(html)
    ) {
      throw new V2exApiError(
        '网页请求触发了 Cloudflare 验证，请稍后重试或绑定 API Token',
        403,
        'API_ERROR',
      );
    }
    assertWebLoggedIn(html);
    captureWebPageMeta(html);
    return parseWebNotificationsHtml(html, page);
  },

  /** POST /delete/notification/:id?once=:once */
  async remove(notificationId: number, onceOverride?: string): Promise<void> {
    return withWebMutationLock(async () => {
      const submitRemove = async (once: string) => {
        const resText = await requestWeb(
          `/delete/notification/${notificationId}?once=${encodeURIComponent(once)}`,
          {
            method: 'POST',
            refererPath: '/notifications',
            isAjax: true,
          },
        );

        assertNotCloudflare(resText);
        assertWebLoggedIn(resText);

        const trimmed = resText.trim();
        if (trimmed.startsWith('{')) {
          let parsed: { success?: boolean; message?: string; once?: unknown } | null = null;
          try {
            parsed = JSON.parse(trimmed) as {
              success?: boolean;
              message?: string;
              once?: unknown;
            };
          } catch {
            throw new V2exApiError('删除提醒响应异常，请刷新后重试', 400, 'API_ERROR');
          }
          if (parsed.success === false) {
            throw new V2exApiError(
              parsed.message || '删除提醒失败，请刷新后重试',
              400,
              'API_ERROR',
            );
          }
          const rawOnce =
            typeof parsed.once === 'number'
              ? String(parsed.once)
              : typeof parsed.once === 'string'
                ? parsed.once.trim()
                : undefined;
          if (rawOnce && /^\d+$/.test(rawOnce)) {
            recordSessionOnce(rawOnce);
          } else {
            invalidateSessionOnce();
          }
          return;
        }

        if (
          /<(?:!doctype|html|head|body)\b/i.test(trimmed) ||
          new RegExp(`id=["']n_${notificationId}["']`, 'i').test(trimmed)
        ) {
          throw new V2exApiError('删除提醒未生效，请刷新后重试', 400, 'API_ERROR');
        }

        invalidateSessionOnce();
      };

      const candidateOnce = resolveSessionOnce(onceOverride);
      if (candidateOnce) {
        try {
          await submitRemove(candidateOnce);
          return;
        } catch (err) {
          if (
            err instanceof V2exApiError &&
            (err.code === 'UNAUTHORIZED' ||
              err.code === 'RATE_LIMITED' ||
              err.code === 'NETWORK_ERROR' ||
              err.status === 403 ||
              /Cloudflare/i.test(err.message))
          ) {
            throw err;
          }
        }
      }

      const html = await requestSignedInWeb('/notifications');
      assertNotCloudflare(html, '网页请求触发了 Cloudflare 验证，请稍后重试或绑定 API Token');
      assertWebLoggedIn(html);
      captureWebPageMeta(html);

      const itemOnceMatch = html.match(
        new RegExp(`deleteNotification\\(${notificationId},\\s*['"]?(\\d+)['"]?\\)`, 'i'),
      );
      const once = itemOnceMatch?.[1] ?? parseOnceFromHtml(html);
      assertActionOnce(html, once, '无法获取删除提醒凭证，请刷新后重试');
      await submitRemove(once);
    });
  },
} as const;
