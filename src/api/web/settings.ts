import { requestWeb, V2exApiError } from '@/api/client';
import { parseProblemFromHtml, parseReplyThreadSettingsHtml } from '@/api/parsers';
import type { ReplyThreadSettingsInfo, ReplyThreadStyle } from '@/api/types';
import {
  assertNotCloudflare,
  assertWebLoggedIn,
  invalidateTopicPageCache,
  requestSignedInWeb,
} from '@/api/web/runtime';

export const webSettings = {
  /** GET /settings 解析当前账号的网页楼中楼样式及表单基线 */
  async getReplyThreadStyle(): Promise<ReplyThreadSettingsInfo> {
    const html = await requestSignedInWeb('/settings');
    assertNotCloudflare(html);
    assertWebLoggedIn(html);

    const info = parseReplyThreadSettingsHtml(html);
    if (!info) {
      throw new V2exApiError('未能从网页设置中解析楼中楼样式选项', 400, 'API_ERROR');
    }
    return info;
  },

  /** GET + POST /settings 修改楼中楼样式（完整保留表单中其他个人设置） */
  async setReplyThreadStyle(style: ReplyThreadStyle): Promise<ReplyThreadStyle> {
    const html = await requestSignedInWeb('/settings');
    assertNotCloudflare(html);
    assertWebLoggedIn(html);

    const info = parseReplyThreadSettingsHtml(html);
    if (!info) {
      throw new V2exApiError('未能从网页设置中解析楼中楼样式选项', 400, 'API_ERROR');
    }

    const targetOption = info.options.find((opt) => opt.style === style);
    if (!targetOption) {
      throw new V2exApiError('网页设置暂不支持该楼中楼样式', 400, 'API_ERROR');
    }

    const formPairs: [string, string][] = [
      ...info.baseFields,
      [info.fieldName, targetOption.value],
    ];

    const resHtml = await requestWeb(info.formAction || '/settings', {
      method: 'POST',
      formBody: formPairs,
      refererPath: '/settings',
      includeOrigin: true,
    });

    assertNotCloudflare(resHtml);
    assertWebLoggedIn(resHtml);

    const problem = parseProblemFromHtml(resHtml);
    if (problem) {
      throw new V2exApiError(problem, 400, 'API_ERROR');
    }

    invalidateTopicPageCache();
    const updated = parseReplyThreadSettingsHtml(resHtml);
    return updated?.currentStyle ?? style;
  },
} as const;
