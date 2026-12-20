import { captureAuthCookieAfterLogin } from '@/api/authCookie';
import {
  clearNativeCookies,
  getWebSession,
  hasWebSession,
  isWebSessionExpired,
  requestWeb,
  requestWebImageDataUri,
  requestWebWithMeta,
  V2exApiError,
} from '@/api/client';
import {
  parseMainNoticeFromHtml,
  parseMessageFromHtml,
  parseOnceFromHtml,
  parseProblemFromHtml,
  parseSigninFormHtml,
  parseTwoFactorOnceFromHtml,
  parseWebUserFromHtml,
} from '@/api/parsers';
import {
  assertNotCloudflare,
  captureWebPageMeta,
  invalidateTopicPageCache,
  isCloudflareChallenge,
  isSignedInHtml,
  isTwoFactorPage,
  runWithSolanaNetworkRetry,
  syncWebSessionHealthFromHtml,
  throwIfAborted,
} from '@/api/web/runtime';
import type {
  SigninInfo,
  SigninParams,
  SigninResult,
  SolanaNonceResponse,
  SolanaSigninParams,
  TwoStepSigninParams,
  TwoStepSigninResult,
} from '@/api/web/types';

export function buildSolanaSiwsMessage(
  nonceData: Omit<SolanaNonceResponse, 'signinHost'>,
  publicKey: string,
): string {
  return [
    `${nonceData.domain} wants you to sign in with your Solana account:`,
    publicKey,
    '',
    nonceData.statement,
    '',
    `URI: ${nonceData.uri}`,
    `Version: ${nonceData.version}`,
    `Chain ID: ${nonceData.chainId}`,
    `Nonce: ${nonceData.nonce}`,
    `Issued At: ${nonceData.issuedAt}`,
    `Expiration Time: ${nonceData.expirationTime}`,
  ].join('\n');
}

export const webAuth = {
  /** GET / 解析当前网页登录状态与 once */
  async sessionStatus(): Promise<{ username?: string; avatar?: string; once?: string }> {
    const html = await requestWeb('/');
    captureWebPageMeta(html);
    return parseWebUserFromHtml(html);
  },

  /**
   * GET /signin 获取登录表单动态字段名、once 与同会话验证码图片（Data URI）
   * （参考 liaoliao666/v2ex servicies/auth.ts signinInfo）
   */
  async signinInfo(options?: {
    forceClearSession?: boolean;
    signal?: AbortSignal;
  }): Promise<SigninInfo> {
    const signal = options?.signal;
    throwIfAborted(signal);
    const shouldClearExisting =
      Boolean(options?.forceClearSession) || !hasWebSession() || isWebSessionExpired();
    // 仅在显式重置、未登录或会话已失效时清理原生 Cookie，避免误进登录页清空有效登录态
    if (shouldClearExisting) {
      await clearNativeCookies();
      throwIfAborted(signal);
    }

    let { html, finalOrigin } = await requestWebWithMeta('/signin', {
      method: 'GET',
      refererPath: '/',
      skipStoredCookie: shouldClearExisting,
      signal,
    });
    throwIfAborted(signal);
    assertNotCloudflare(html, '获取登录页触发了 Cloudflare 验证，请稍后重试或点击底部「网页登录」');

    let parsed = parseSigninFormHtml(html);

    if (parsed.alreadyLoggedIn) {
      if (!shouldClearExisting) {
        syncWebSessionHealthFromHtml(html);
        const activeUser = parseWebUserFromHtml(html);
        return {
          isRateLimited: false,
          formUnavailable: false,
          alreadyLoggedIn: true,
          alreadyLoggedInUsername: activeUser.username ?? getWebSession()?.username,
          next: parsed.next,
          signinHost: finalOrigin,
        };
      }

      // 若原生 Cookie 池中残留旧登录态导致 /signin 重定向到首页，清理后再拉一次干净的登录表单
      await clearNativeCookies();
      throwIfAborted(signal);
      ({ html, finalOrigin } = await requestWebWithMeta('/signin', {
        method: 'GET',
        refererPath: '/',
        skipStoredCookie: true,
        signal,
      }));
      throwIfAborted(signal);
      assertNotCloudflare(
        html,
        '获取登录页触发了 Cloudflare 验证，请稍后重试或点击底部「网页登录」',
      );
      parsed = parseSigninFormHtml(html);
    }

    if (parsed.formUnavailable || !parsed.captchaPath) {
      return {
        isRateLimited: parsed.isRateLimited,
        formUnavailable: true,
        next: parsed.next,
        problem: parsed.problem,
        signinHost: finalOrigin,
      };
    }

    const sep = parsed.captchaPath.includes('?') ? '&' : '?';
    const captchaUrl = `${parsed.captchaPath}${sep}now=${Date.now()}`;
    const captchaDataUri = await requestWebImageDataUri(captchaUrl, {
      refererPath: '/signin',
      hostOverride: finalOrigin,
      signal,
    });
    throwIfAborted(signal);

    return {
      isRateLimited: false,
      formUnavailable: false,
      captchaDataUri,
      once: parsed.once,
      next: parsed.next,
      usernameField: parsed.usernameField,
      passwordField: parsed.passwordField,
      codeField: parsed.codeField,
      problem: parsed.problem,
      signinHost: finalOrigin,
    };
  },

  /**
   * POST /signin 账号密码 + 图形验证码直连登录（支持 2FA 检测）
   * （参考 liaoliao666/v2ex servicies/auth.ts signin）
   */
  async signin(params: SigninParams): Promise<SigninResult> {
    const trimmedUsername = params.username.trim();
    const formBody: Record<string, string> = {
      [params.usernameField]: trimmedUsername,
      [params.passwordField]: params.password,
      [params.codeField]: params.code.trim(),
      once: params.once,
      next: params.next || '/',
    };

    let { html, finalOrigin, capturedA2, capturedA2O } = await requestWebWithMeta('/signin', {
      method: 'POST',
      formBody,
      refererPath: '/signin',
      includeOrigin: true,
      skipStoredCookie: true,
      hostOverride: params.signinHost,
    });

    assertNotCloudflare(html, '登录提交触发了 Cloudflare 验证，请点击底部「网页登录」完成登录');

    // iOS 原生网络层在 POST /signin -> 302 跳转那一跳可能尚未附带刚种下的 A2 Cookie，
    // 导致返回未登录首页（或未把 /2fa 渲染出来）；若已离开 /signin 表单且无报错，补发一次 GET / 确认真实会话/2FA 状态。
    const hasSigninForm =
      /action=["']\/signin["']/i.test(html) || /id=["']captcha-image["']|\/_captcha/i.test(html);
    if (
      !isTwoFactorPage(html) &&
      !parseProblemFromHtml(html) &&
      !isSignedInHtml(html) &&
      !hasSigninForm
    ) {
      try {
        const check = await requestWebWithMeta('/', {
          method: 'GET',
          refererPath: '/signin',
          skipStoredCookie: true,
          hostOverride: finalOrigin,
        });
        capturedA2 = check.capturedA2 ?? capturedA2;
        capturedA2O = check.capturedA2O ?? capturedA2O;
        if (!isCloudflareChallenge(check.html)) {
          html = check.html;
          finalOrigin = check.finalOrigin;
        }
      } catch {
        // keep original html
      }
    }

    if (isTwoFactorPage(html)) {
      // POST /signin -> 302 -> /2fa 过程中 iOS NSURLSession 可能在 Set-Cookie 落盘前跟随重定向，
      // 补发一次独立的 GET /2fa 确保拿到的 once 与已落盘的 PB3_SESSION / A2 Cookie 完全同步。
      try {
        const fresh2fa = await requestWebWithMeta('/2fa', {
          method: 'GET',
          refererPath: '/signin',
          skipStoredCookie: true,
          hostOverride: finalOrigin,
        });
        if (!isCloudflareChallenge(fresh2fa.html)) {
          html = fresh2fa.html;
          finalOrigin = fresh2fa.finalOrigin;
        }
      } catch {
        // keep original 2fa html
      }
    }

    if (isTwoFactorPage(html)) {
      const twoStepOnce = parseTwoFactorOnceFromHtml(html);
      if (!twoStepOnce) {
        throw new V2exApiError(
          '需要两步验证但未能解析凭证，请点击底部「网页登录」',
          400,
          'API_ERROR',
        );
      }
      return {
        requires2fa: true,
        once: twoStepOnce,
        signinHost: finalOrigin,
      };
    }

    const problem = parseProblemFromHtml(html);
    if (problem) {
      throw new V2exApiError(problem, 400, 'API_ERROR');
    }

    if (isSignedInHtml(html)) {
      let user = parseWebUserFromHtml(html);
      if (!user.username) {
        try {
          const freshHome = await requestWebWithMeta('/', {
            method: 'GET',
            refererPath: '/signin',
            skipStoredCookie: true,
            hostOverride: finalOrigin,
          });
          capturedA2 = freshHome.capturedA2 ?? capturedA2;
          capturedA2O = freshHome.capturedA2O ?? capturedA2O;
          if (!isCloudflareChallenge(freshHome.html)) {
            const fresh = parseWebUserFromHtml(freshHome.html);
            user = {
              username: fresh.username ?? user.username,
              avatar: fresh.avatar ?? user.avatar,
              once: fresh.once ?? user.once,
            };
          }
        } catch {
          // ignore fallback failure
        }
      }

      const resolvedUsername =
        user.username || (!trimmedUsername.includes('@') ? trimmedUsername : '');
      if (!resolvedUsername) {
        throw new V2exApiError(
          '登录成功但未能识别用户名，请点击底部「网页登录」重试',
          400,
          'API_ERROR',
        );
      }

      const cookie = await captureAuthCookieAfterLogin(capturedA2, capturedA2O);

      return {
        requires2fa: false,
        session: {
          username: resolvedUsername,
          avatar: user.avatar,
          once: user.once,
          cookie,
        },
      };
    }

    const pageMessage = parseMessageFromHtml(html);
    if (pageMessage) {
      throw new V2exApiError(pageMessage, 400, 'API_ERROR');
    }

    const hasCaptcha = /id=["']captcha-image["']|\/_captcha/i.test(html);
    const mainNotice = !hasCaptcha ? parseMainNoticeFromHtml(html) : undefined;
    throw new V2exApiError(
      mainNotice ||
        (hasCaptcha
          ? '登录失败，请检查账号、密码和验证码后重试'
          : '登录失败，未能从 V2EX 页面获取到具体原因，请重试或点击底部「网页登录」'),
      400,
      'API_ERROR',
    );
  },

  /**
   * POST /2fa 两步验证提交（参考 liaoliao666/v2ex servicies/auth.ts twoStepSignin）
   */
  async twoStepSignin({
    code,
    once,
    signinHost,
  }: TwoStepSigninParams): Promise<TwoStepSigninResult> {
    const trimmedCode = code.trim();

    const submit2faOnce = async (targetOnce: string, host?: string) => {
      const res = await requestWebWithMeta('/2fa', {
        method: 'POST',
        formBody: {
          code: trimmedCode,
          once: targetOnce,
        },
        refererPath: '/2fa',
        includeOrigin: true,
        skipStoredCookie: true,
        hostOverride: host,
      });
      assertNotCloudflare(
        res.html,
        '两步验证触发了 Cloudflare 验证，请点击底部「网页登录」完成登录',
      );
      return res;
    };

    const verifySettledHome = async (currentHtml: string, currentOrigin: string) => {
      try {
        const check = await requestWebWithMeta('/', {
          method: 'GET',
          refererPath: '/2fa',
          skipStoredCookie: true,
          hostOverride: currentOrigin,
        });
        if (!isCloudflareChallenge(check.html)) {
          return check;
        }
      } catch {
        // keep original html
      }
      return { html: currentHtml, finalOrigin: currentOrigin };
    };

    let { html, finalOrigin, capturedA2, capturedA2O } = await submit2faOnce(once, signinHost);

    // 注意：iOS NSURLSession 在 POST /2fa 验证通过返回 302 -> / 时，跟随重定向的那一跳可能尚未附带
    // 刚落盘的 2FA 已验证 Cookie，导致 GET / 又被 302 回 /2fa（此时 isTwoFactorPage 为 true 且无 problem，
    // 同时 /2fa 顶栏也含 /signout）。因此只要没有明确 problem，若仍停留在 /2fa 或未登录，都必须补发一次
    // 独立的 GET / 读取已落盘 Cookie 下的真实状态。
    if (!parseProblemFromHtml(html) && (isTwoFactorPage(html) || !isSignedInHtml(html))) {
      const settledHome = await verifySettledHome(html, finalOrigin);
      html = settledHome.html;
      finalOrigin = settledHome.finalOrigin;
      if ('capturedA2' in settledHome && settledHome.capturedA2) {
        capturedA2 = settledHome.capturedA2;
      }
      if ('capturedA2O' in settledHome && settledHome.capturedA2O) {
        capturedA2O = settledHome.capturedA2O;
      }

      // 若独立 GET / 后仍在 /2fa 且无报错，说明首次提交的 once 已静默失效/轮换（未消耗 TOTP 验证码），
      // 使用页面返回的最新 once 自动补交一次。
      if (!parseProblemFromHtml(html) && isTwoFactorPage(html)) {
        const refreshedOnce = parseTwoFactorOnceFromHtml(html);
        if (refreshedOnce && refreshedOnce !== once) {
          ({ html, finalOrigin, capturedA2, capturedA2O } = await submit2faOnce(
            refreshedOnce,
            finalOrigin,
          ));
          if (!parseProblemFromHtml(html) && (isTwoFactorPage(html) || !isSignedInHtml(html))) {
            const retriedHome = await verifySettledHome(html, finalOrigin);
            html = retriedHome.html;
            finalOrigin = retriedHome.finalOrigin;
            if ('capturedA2' in retriedHome && retriedHome.capturedA2) {
              capturedA2 = retriedHome.capturedA2;
            }
            if ('capturedA2O' in retriedHome && retriedHome.capturedA2O) {
              capturedA2O = retriedHome.capturedA2O;
            }
          }
        }
      }
    }

    const problem = parseProblemFromHtml(html);
    if (problem) {
      return {
        ok: false,
        message: problem,
        nextOnce: parseTwoFactorOnceFromHtml(html),
      };
    }

    if (isTwoFactorPage(html)) {
      return {
        ok: false,
        message: '两步验证码不正确或已过期，请重试',
        nextOnce: parseTwoFactorOnceFromHtml(html),
      };
    }

    if (isSignedInHtml(html)) {
      let user = parseWebUserFromHtml(html);
      if (!user.username) {
        try {
          const freshHome = await requestWebWithMeta('/', {
            method: 'GET',
            refererPath: '/2fa',
            skipStoredCookie: true,
            hostOverride: finalOrigin,
          });
          capturedA2 = freshHome.capturedA2 ?? capturedA2;
          capturedA2O = freshHome.capturedA2O ?? capturedA2O;
          if (!isCloudflareChallenge(freshHome.html)) {
            const fresh = parseWebUserFromHtml(freshHome.html);
            user = {
              username: fresh.username ?? user.username,
              avatar: fresh.avatar ?? user.avatar,
              once: fresh.once ?? user.once,
            };
          }
        } catch {
          // ignore fallback failure
        }
      }
      if (!user.username) {
        return {
          ok: false,
          message: '验证成功但未能识别用户名，请点击底部「网页登录」重试',
        };
      }
      const cookie = await captureAuthCookieAfterLogin(capturedA2, capturedA2O);
      return {
        ok: true,
        session: {
          username: user.username,
          avatar: user.avatar,
          once: user.once,
          cookie,
        },
      };
    }

    return {
      ok: false,
      message: '两步验证失败，请重试',
      nextOnce: parseTwoFactorOnceFromHtml(html),
    };
  },

  /** POST /auth/solana/nonce 获取 SIWS 签名挑战 */
  async solanaNonce(options?: {
    signinHost?: string;
    forceClearSession?: boolean;
  }): Promise<SolanaNonceResponse> {
    let targetHost = options?.signinHost;
    const shouldClearExisting =
      Boolean(options?.forceClearSession) || !hasWebSession() || isWebSessionExpired();

    const refreshSigninSession = async (clearCookiesFirst: boolean) => {
      if (clearCookiesFirst) {
        await clearNativeCookies();
      }
      const signinRes = await requestWebWithMeta('/signin', {
        method: 'GET',
        refererPath: '/',
        skipStoredCookie: true,
        hostOverride: targetHost,
      });
      assertNotCloudflare(
        signinRes.html,
        '获取登录页触发了 Cloudflare 验证，请稍后重试或点击底部「网页登录」',
      );
      targetHost = signinRes.finalOrigin;
    };

    if (!targetHost) {
      await runWithSolanaNetworkRetry((attempt) =>
        refreshSigninSession(attempt === 0 && shouldClearExisting),
      );
    }

    const { html, finalOrigin } = await runWithSolanaNetworkRetry(async (attempt) => {
      if (attempt > 0) {
        await refreshSigninSession(false);
      }
      return requestWebWithMeta('/auth/solana/nonce', {
        method: 'POST',
        isAjax: true,
        includeOrigin: true,
        refererPath: '/signin',
        skipStoredCookie: true,
        hostOverride: targetHost,
      });
    });

    assertNotCloudflare(html, '获取 Solana 登录凭证触发了 Cloudflare 验证，请稍后重试');

    let parsed: Partial<Omit<SolanaNonceResponse, 'signinHost'>> | null = null;
    try {
      parsed = JSON.parse(html) as Partial<Omit<SolanaNonceResponse, 'signinHost'>>;
    } catch {
      parsed = null;
    }

    if (
      !parsed ||
      typeof parsed.domain !== 'string' ||
      typeof parsed.uri !== 'string' ||
      typeof parsed.statement !== 'string' ||
      typeof parsed.version !== 'string' ||
      typeof parsed.chainId !== 'string' ||
      typeof parsed.nonce !== 'string' ||
      typeof parsed.issuedAt !== 'string' ||
      typeof parsed.expirationTime !== 'string'
    ) {
      throw new V2exApiError('未能获取有效的 Solana 登录凭证，请稍后重试', 502, 'API_ERROR');
    }

    return {
      domain: parsed.domain,
      uri: parsed.uri,
      statement: parsed.statement,
      version: parsed.version,
      chainId: parsed.chainId,
      nonce: parsed.nonce,
      issuedAt: parsed.issuedAt,
      expirationTime: parsed.expirationTime,
      signinHost: finalOrigin,
    };
  },

  /** POST /auth/solana 提交 SIWS 签名并确认网页会话（支持 2FA 检测） */
  async solanaSignin(params: SolanaSigninParams): Promise<SigninResult> {
    const {
      html: resText,
      finalOrigin,
      capturedA2: initialCapturedA2,
      capturedA2O: initialCapturedA2O,
    } = await runWithSolanaNetworkRetry(() =>
      requestWebWithMeta('/auth/solana', {
        method: 'POST',
        isAjax: true,
        includeOrigin: true,
        refererPath: '/signin',
        skipStoredCookie: true,
        hostOverride: params.signinHost,
        jsonBody: {
          signature: params.signatureHex,
          message: params.message,
          public_key: params.publicKey,
          mode: 'siws',
        },
      }),
    );

    assertNotCloudflare(resText, 'Solana 登录验证触发了 Cloudflare 验证，请稍后重试');

    let parsed: {
      success?: boolean;
      member_id?: number;
      auth_mode?: string;
      message?: string;
      error?: string;
    } | null = null;
    try {
      parsed = JSON.parse(resText) as {
        success?: boolean;
        member_id?: number;
        auth_mode?: string;
        message?: string;
        error?: string;
      };
    } catch {
      parsed = null;
    }

    if (!parsed || parsed.success !== true) {
      throw new V2exApiError(
        parsed?.message || parsed?.error || 'Solana 钱包登录失败，请确认该钱包已绑定 V2EX 账号',
        400,
        'API_ERROR',
      );
    }

    let capturedA2 = initialCapturedA2;
    let capturedA2O = initialCapturedA2O;

    const fetchHome = async () =>
      runWithSolanaNetworkRetry(
        () =>
          requestWebWithMeta('/', {
            method: 'GET',
            refererPath: '/signin',
            skipStoredCookie: true,
            hostOverride: finalOrigin,
          }),
        [250],
      );

    let homeRes = await fetchHome();
    if (homeRes.capturedA2) {
      capturedA2 = homeRes.capturedA2;
    }
    if (homeRes.capturedA2O) {
      capturedA2O = homeRes.capturedA2O;
    }
    assertNotCloudflare(homeRes.html, '读取登录态触发了 Cloudflare 验证，请稍后重试');

    if (!isTwoFactorPage(homeRes.html) && !isSignedInHtml(homeRes.html)) {
      await new Promise<void>((resolve) => setTimeout(resolve, 250));
      homeRes = await fetchHome();
      if (homeRes.capturedA2) {
        capturedA2 = homeRes.capturedA2;
      }
      if (homeRes.capturedA2O) {
        capturedA2O = homeRes.capturedA2O;
      }
      assertNotCloudflare(homeRes.html, '读取登录态触发了 Cloudflare 验证，请稍后重试');
    }

    if (isTwoFactorPage(homeRes.html)) {
      let twoFaHtml = homeRes.html;
      let twoFaOrigin = homeRes.finalOrigin;
      try {
        const fresh2fa = await requestWebWithMeta('/2fa', {
          method: 'GET',
          refererPath: '/signin',
          skipStoredCookie: true,
          hostOverride: homeRes.finalOrigin,
        });
        if (!isCloudflareChallenge(fresh2fa.html)) {
          twoFaHtml = fresh2fa.html;
          twoFaOrigin = fresh2fa.finalOrigin;
        }
      } catch {
        // keep homeRes.html
      }

      const twoStepOnce = parseTwoFactorOnceFromHtml(twoFaHtml);
      if (!twoStepOnce) {
        throw new V2exApiError(
          '需要两步验证但未能解析凭证，请点击底部「网页登录」',
          400,
          'API_ERROR',
        );
      }
      return {
        requires2fa: true,
        once: twoStepOnce,
        signinHost: twoFaOrigin,
      };
    }

    if (isSignedInHtml(homeRes.html)) {
      let user = parseWebUserFromHtml(homeRes.html);
      if (!user.username) {
        await new Promise<void>((resolve) => setTimeout(resolve, 250));
        try {
          const retryHome = await fetchHome();
          if (retryHome.capturedA2) {
            capturedA2 = retryHome.capturedA2;
          }
          if (retryHome.capturedA2O) {
            capturedA2O = retryHome.capturedA2O;
          }
          if (!isCloudflareChallenge(retryHome.html)) {
            const fresh = parseWebUserFromHtml(retryHome.html);
            user = {
              username: fresh.username ?? user.username,
              avatar: fresh.avatar ?? user.avatar,
              once: fresh.once ?? user.once,
            };
          }
        } catch {
          // ignore fallback failure
        }
      }

      if (!user.username) {
        throw new V2exApiError(
          'Solana 钱包验证已通过，但未能识别用户名，请点击底部「网页登录」重试',
          400,
          'API_ERROR',
        );
      }

      const cookie = await captureAuthCookieAfterLogin(capturedA2, capturedA2O);

      return {
        requires2fa: false,
        session: {
          username: user.username,
          avatar: user.avatar,
          once: user.once,
          cookie,
        },
      };
    }

    throw new V2exApiError(
      'Solana 验证通过但未能同步登录会话，请稍后重试或点击底部「网页登录」',
      400,
      'API_ERROR',
    );
  },

  /** GET /signout?once=:once 退出网页登录态并清理原生 Cookie（短超时不阻塞登出） */
  async signout(onceFallback?: string): Promise<void> {
    const REMOTE_SIGNOUT_TIMEOUT_MS = 3_500;
    const controller = new AbortController();

    const remoteSignout = async () => {
      let once: string | undefined;
      try {
        const html = await requestWeb('/', { timeoutMs: 1_500, signal: controller.signal });
        once = parseOnceFromHtml(html);
      } catch {
        if (controller.signal.aborted) return;
        once = onceFallback ?? getWebSession()?.once;
      }
      if (controller.signal.aborted) return;
      if (once) {
        await requestWeb(`/signout?once=${encodeURIComponent(once)}`, {
          method: 'GET',
          refererPath: '/',
          timeoutMs: 1_500,
          signal: controller.signal,
        });
      }
    };

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        remoteSignout(),
        new Promise<void>((resolve) => {
          timer = setTimeout(() => {
            controller.abort();
            resolve();
          }, REMOTE_SIGNOUT_TIMEOUT_MS);
        }),
      ]);
    } catch {
      // Best-effort remote signout; local cookies and session will still be cleared
    } finally {
      if (timer) {
        clearTimeout(timer);
      }
      controller.abort();
      invalidateTopicPageCache();
      await clearNativeCookies();
    }
  },
} as const;
