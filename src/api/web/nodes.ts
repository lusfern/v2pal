import { requestWeb, V2exApiError } from '@/api/client';
import { parseOnceFromHtml } from '@/api/parsers';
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
import type { NodeActionState } from '@/api/web/types';

export const webNodes = {
  /** GET /go/:nodeName 解析当前用户对该节点的收藏（关注）状态、nodeId 与 once */
  async actionState(nodeName: string): Promise<NodeActionState> {
    const nodePath = `/go/${encodeURIComponent(nodeName)}`;
    const html = await requestSignedInWeb(nodePath);
    assertNotCloudflare(html);
    assertWebLoggedIn(html);
    captureWebPageMeta(html);

    const favMatch = html.match(/\/(un)?favorite\/node\/(\d+)(?:\?once=(\d+))?/i);
    const isFavorite = Boolean(favMatch?.[1]) || /\/unfavorite\/node\/\d+/i.test(html);
    const nodeId = favMatch?.[2] ? Number(favMatch[2]) : undefined;
    const once = favMatch?.[3] ?? parseOnceFromHtml(html);
    recordSessionOnce(once);

    return { nodeId, once, isFavorite };
  },

  /** GET /favorite/node/:nodeId?once=:once 或 /unfavorite/node/:nodeId?once=:once 关注/取消关注节点 */
  async toggleFavorite(
    nodeName: string,
    currentlyFavorite: boolean,
    nodeIdOverride?: number,
    onceOverride?: string,
  ): Promise<boolean> {
    return withWebMutationLock(async () => {
      const nodePath = `/go/${encodeURIComponent(nodeName)}`;
      const expectedFavorite = !currentlyFavorite;
      const actionType: 'unfavorite' | 'favorite' = currentlyFavorite ? 'unfavorite' : 'favorite';
      const unfavoriteRegex = /\/unfavorite\/node\/(\d+)/i;
      const favoriteRegex = /\/favorite\/node\/(\d+)/i;

      const verifyFavoriteHtml = (resHtml: string): boolean => {
        const nowFavorite = unfavoriteRegex.test(resHtml);
        const nowUnfavorite = favoriteRegex.test(resHtml) && !nowFavorite;
        return (expectedFavorite && nowFavorite) || (!expectedFavorite && nowUnfavorite);
      };

      const executeFromPageHtml = async (pageHtml: string): Promise<boolean> => {
        if (expectedFavorite && unfavoriteRegex.test(pageHtml)) {
          captureWebPageMeta(pageHtml);
          return true;
        }
        if (!expectedFavorite && favoriteRegex.test(pageHtml) && !unfavoriteRegex.test(pageHtml)) {
          captureWebPageMeta(pageHtml);
          return false;
        }

        const exactHrefMatch = pageHtml.match(
          new RegExp(`href=["'](\\/${actionType}\\/node\\/\\d+[^"']*)["']`, 'i'),
        );

        let requestPath: string;
        if (exactHrefMatch?.[1]) {
          requestPath = exactHrefMatch[1].replace(/&amp;/g, '&');
        } else {
          const anyFavMatch = pageHtml.match(/\/(?:un)?favorite\/node\/(\d+)(?:\?once=(\d+))?/i);
          const resolvedNodeId =
            (anyFavMatch?.[1] ? Number(anyFavMatch[1]) : undefined) ?? nodeIdOverride;
          const freshOnce = anyFavMatch?.[2] ?? parseOnceFromHtml(pageHtml);
          assertActionOnce(pageHtml, freshOnce, '无法获取节点关注凭证，请刷新后重试');
          if (!resolvedNodeId) {
            throw new V2exApiError('无法解析节点信息，请刷新后重试', 400, 'API_ERROR');
          }
          requestPath = `/${actionType}/node/${resolvedNodeId}?once=${encodeURIComponent(freshOnce)}`;
        }

        const resHtml = await requestWeb(requestPath, {
          method: 'GET',
          refererPath: nodePath,
        });

        assertNotCloudflare(resHtml);
        assertWebLoggedIn(resHtml);

        if (!verifyFavoriteHtml(resHtml)) {
          invalidateSessionOnce();
          throw new V2exApiError(
            expectedFavorite ? '关注节点未生效，请刷新后重试' : '取消关注未生效，请刷新后重试',
            400,
            'API_ERROR',
          );
        }

        const meta = captureWebPageMeta(resHtml);
        if (!meta.once) {
          invalidateSessionOnce();
        }
        return expectedFavorite;
      };

      const candidateOnce = resolveSessionOnce(onceOverride);
      if (nodeIdOverride && candidateOnce) {
        const resHtml = await requestWeb(
          `/${actionType}/node/${nodeIdOverride}?once=${encodeURIComponent(candidateOnce)}`,
          {
            method: 'GET',
            refererPath: nodePath,
          },
        );
        assertNotCloudflare(resHtml);
        assertWebLoggedIn(resHtml);

        if (verifyFavoriteHtml(resHtml)) {
          const meta = captureWebPageMeta(resHtml);
          if (!meta.once) {
            invalidateSessionOnce();
          }
          return expectedFavorite;
        }

        const hasNodeHint =
          unfavoriteRegex.test(resHtml) ||
          favoriteRegex.test(resHtml) ||
          Boolean(parseOnceFromHtml(resHtml));
        if (hasNodeHint) {
          return executeFromPageHtml(resHtml);
        }
      }

      const pageHtml = await requestSignedInWeb(nodePath);
      assertNotCloudflare(pageHtml);
      assertWebLoggedIn(pageHtml);
      captureWebPageMeta(pageHtml);
      return executeFromPageHtml(pageHtml);
    });
  },
} as const;
