import {
  decodeHtmlEntities,
  parseMainNoticeFromHtml,
  parseMessageFromHtml,
  parseOnceFromHtml,
  parseProblemFromHtml,
  parseWebUserFromHtml,
} from '@/api/parsers/common';

export interface ParsedSigninForm {
  isRateLimited: boolean;
  formUnavailable: boolean;
  alreadyLoggedIn?: {
    username?: string;
    avatar?: string;
    once?: string;
  };
  captchaPath?: string;
  once?: string;
  next: string;
  usernameField?: string;
  passwordField?: string;
  codeField?: string;
  problem?: string;
}

/**
 * 解析 V2EX `/signin` 表单中的动态字段名、once、验证码图片路径及页面提示
 * （参考 liaoliao666/v2ex servicies/auth.ts signinInfo）
 */
export function parseSigninFormHtml(html: string): ParsedSigninForm {
  const problem = parseProblemFromHtml(html) ?? parseMessageFromHtml(html);
  const formMatch = html.match(/<form[^>]+action=["']\/signin["'][^>]*>([\s\S]*?)<\/form>/i);

  if (!formMatch && (html.includes('/signout') || html.includes('登出'))) {
    return {
      isRateLimited: false,
      formUnavailable: false,
      alreadyLoggedIn: parseWebUserFromHtml(html),
      next: '/',
      problem,
    };
  }

  const formHtml = formMatch ? formMatch[1] : html;

  let captchaPath: string | undefined;
  const captchaTagMatch = formHtml.match(/<[^>]+id=["']captcha-image["'][^>]*>/i);
  if (captchaTagMatch) {
    const tag = captchaTagMatch[0];
    const srcMatch = tag.match(/\bsrc=["']([^"']+)["']/i);
    const bgMatch = tag.match(/url\(\s*['"]?([^'")]+)['"]?\s*\)/i);
    captchaPath = srcMatch?.[1] ?? bgMatch?.[1];
  }
  if (!captchaPath) {
    const fallbackMatch = formHtml.match(/(\/_captcha(?:\?[^"'\s)]*)?)/i);
    captchaPath = fallbackMatch?.[1];
  }
  if (captchaPath) {
    captchaPath = decodeHtmlEntities(captchaPath);
  }

  const once = parseOnceFromHtml(formHtml) ?? parseOnceFromHtml(html);

  const nextMatch =
    formHtml.match(/<input[^>]+name=["']next["'][^>]+value=["']([^"']*)["']/i) ||
    formHtml.match(/<input[^>]+value=["']([^"']*)["'][^>]+name=["']next["']/i);
  const next = nextMatch ? decodeHtmlEntities(nextMatch[1]) || '/' : '/';

  const visibleInputs: { type: string; name: string }[] = [];
  const inputRegex = /<input\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = inputRegex.exec(formHtml)) !== null) {
    const tag = match[0];
    const nameMatch = tag.match(/\bname=["']([^"']+)["']/i);
    if (!nameMatch) continue;
    const typeMatch = tag.match(/\btype=["']([^"']+)["']/i);
    const type = (typeMatch?.[1] ?? 'text').toLowerCase();
    if (type === 'hidden' || type === 'submit' || type === 'button' || type === 'checkbox') {
      continue;
    }
    visibleInputs.push({ type, name: nameMatch[1] });
  }

  const passwordIndex = visibleInputs.findIndex((item) => item.type === 'password');
  const passwordField = passwordIndex >= 0 ? visibleInputs[passwordIndex].name : undefined;
  const usernameField =
    passwordIndex > 0
      ? visibleInputs
          .slice(0, passwordIndex)
          .find((item) => item.type === 'text' || item.type === 'email')?.name
      : visibleInputs[0]?.name;
  const codeField =
    passwordIndex >= 0
      ? visibleInputs.slice(passwordIndex + 1).find((item) => item.type === 'text')?.name
      : undefined;

  const isRateLimited = html.includes('登录尝试次数太多') || /too many/i.test(html);
  const formUnavailable = isRateLimited || !captchaPath || !usernameField || !passwordField;
  const resolvedProblem = problem ?? (formUnavailable ? parseMainNoticeFromHtml(html) : undefined);

  return {
    isRateLimited,
    formUnavailable,
    captchaPath,
    once,
    next,
    usernameField,
    passwordField,
    codeField,
    problem: resolvedProblem,
  };
}
