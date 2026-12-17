import bs58 from 'bs58';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import { AppState, Platform } from 'react-native';
import nacl from 'tweetnacl';

const PHANTOM_SCHEME_BASE = 'phantom://v1';
const PHANTOM_UNIVERSAL_LINK_BASE = 'https://phantom.com/ul/v1';
const PHANTOM_APP_URL = 'https://www.v2ex.com';
const APP_CALLBACK_SCHEME = 'v2pal';
const SOLANA_CALLBACK_PATH = 'solana-callback';
const PHANTOM_REQUEST_TIMEOUT_MS = 120_000;
const PHANTOM_RESUME_SETTLE_MS = 150;
const PHANTOM_RESUME_MAX_WAIT_MS = 1_500;

export const PHANTOM_APP_STORE_URL =
  'https://apps.apple.com/app/phantom-crypto-wallet/id1598432977';
export const PHANTOM_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=app.phantom';

type PhantomCallbackStep = 'connect' | 'sign';

export interface PhantomSession {
  dappPublicKeyBase58: string;
  sharedSecret: Uint8Array;
  publicKey: string;
  session: string;
}

export type PhantomWalletErrorCode = 'CANCELLED' | 'NOT_INSTALLED' | 'TIMEOUT' | 'ERROR';

export class PhantomWalletError extends Error {
  readonly cancelled: boolean;
  readonly code: PhantomWalletErrorCode;

  constructor(message: string, cancelled = false, code?: PhantomWalletErrorCode) {
    super(message);
    this.name = 'PhantomWalletError';
    this.cancelled = cancelled;
    this.code = code ?? (cancelled ? 'CANCELLED' : 'ERROR');
  }
}

interface PendingPhantomRequest {
  step: PhantomCallbackStep;
  resolve: (params: Record<string, string>) => void;
  reject: (err: Error) => void;
  cleanup: () => void;
}

let prngInitialized = false;
let pendingRequest: PendingPhantomRequest | null = null;

function ensureNaclPrng(): void {
  if (prngInitialized) return;
  nacl.setPRNG((x, n) => {
    const bytes = Crypto.getRandomBytes(n);
    x.set(bytes);
  });
  prngInitialized = true;
}

function encodeUtf8(value: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value);
  }
  const encoded = unescape(encodeURIComponent(value));
  const out = new Uint8Array(encoded.length);
  for (let i = 0; i < encoded.length; i += 1) {
    out[i] = encoded.charCodeAt(i);
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += `%${bytes[i].toString(16).padStart(2, '0')}`;
  }
  return decodeURIComponent(hex);
}

/** 将字节数组转为小写十六进制字符串（V2EX /auth/solana 的 signature 字段格式） */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function parseCallbackInfo(rawUrl: string): {
  step: PhantomCallbackStep;
  params: Record<string, string>;
} | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = Linking.parse(trimmed);
    const pathPart = [parsed.hostname, parsed.path]
      .filter((part): part is string => typeof part === 'string' && part.length > 0)
      .join('/')
      .replace(/^\/+|\/+$/g, '')
      .toLowerCase();

    const match = pathPart.match(new RegExp(`(?:^|/)${SOLANA_CALLBACK_PATH}/(connect|sign)$`));
    if (!match) return null;

    const params: Record<string, string> = {};
    if (parsed.queryParams) {
      for (const [key, value] of Object.entries(parsed.queryParams)) {
        if (typeof value === 'string') {
          params[key] = value;
        } else if (Array.isArray(value) && typeof value[0] === 'string') {
          params[key] = value[0];
        }
      }
    }

    return {
      step: match[1] as PhantomCallbackStep,
      params,
    };
  } catch {
    return null;
  }
}

export function isPhantomCallbackUrl(rawUrl: string): boolean {
  return parseCallbackInfo(rawUrl) !== null;
}

export function handlePhantomCallbackUrl(rawUrl: string): boolean {
  const info = parseCallbackInfo(rawUrl);
  if (!info) return false;

  try {
    Linking.clearInitialURL?.();
  } catch {
    // Best-effort cleanup so JS reloads do not re-trigger stale initialURL callbacks
  }

  const active = pendingRequest;
  if (!active || active.step !== info.step) {
    return true;
  }

  pendingRequest = null;
  active.cleanup();
  active.resolve(info.params);
  return true;
}

export function cancelPendingPhantomRequest(reason = '已取消 Phantom 钱包操作'): void {
  const active = pendingRequest;
  if (!active) return;
  pendingRequest = null;
  active.cleanup();
  active.reject(new PhantomWalletError(reason, true));
}

/**
 * iOS 从 Phantom 回调跳回时，URL 事件往往在 `applicationDidBecomeActive:` 之前触发，
 * 此时 `AppState.currentState` 仍为 `background`/`inactive`，底层网络路径与连接池尚未恢复。
 * 等待应用回到前台 `active` 并短暂稳定后再发起后续 HTTP POST，避免被挂起的连接立即报网络错误。
 */
export async function waitForAppActiveAfterCallback(options?: {
  settleMs?: number;
  maxWaitMs?: number;
}): Promise<void> {
  if (Platform.OS === 'web') return;

  const settleMs = options?.settleMs ?? PHANTOM_RESUME_SETTLE_MS;
  const maxWaitMs = options?.maxWaitMs ?? PHANTOM_RESUME_MAX_WAIT_MS;

  if (AppState.currentState !== 'active') {
    await new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      let sub: { remove: () => void } | undefined;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        sub?.remove();
        resolve();
      };

      sub = AppState.addEventListener('change', (nextState) => {
        if (nextState === 'active') {
          finish();
        }
      });

      if (AppState.currentState === 'active') {
        finish();
        return;
      }

      timer = setTimeout(finish, maxWaitMs);
    });
  }

  if (settleMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, settleMs));
  }
}

function waitForPhantomCallback(step: PhantomCallbackStep): Promise<Record<string, string>> {
  if (pendingRequest) {
    cancelPendingPhantomRequest('已有新的 Phantom 请求，已取消上一次等待');
  }

  return new Promise<Record<string, string>>((resolve, reject) => {
    const subscription = Linking.addEventListener('url', (event) => {
      handlePhantomCallbackUrl(event.url);
    });

    const timer = setTimeout(() => {
      if (pendingRequest?.step === step) {
        pendingRequest = null;
        cleanup();
        reject(new PhantomWalletError('等待 Phantom 钱包响应超时，请重试', false, 'TIMEOUT'));
      }
    }, PHANTOM_REQUEST_TIMEOUT_MS);

    const cleanup = () => {
      clearTimeout(timer);
      subscription.remove();
    };

    pendingRequest = {
      step,
      resolve,
      reject,
      cleanup,
    };
  });
}

function assertNoPhantomError(params: Record<string, string>, step: PhantomCallbackStep): void {
  const errorCode = params.errorCode?.trim();
  const errorMessage = params.errorMessage?.trim();
  if (!errorCode && !errorMessage) return;

  if (errorCode === '4001') {
    throw new PhantomWalletError(
      step === 'connect' ? '已在 Phantom 中取消连接' : '已在 Phantom 中取消签名',
      true,
    );
  }
  throw new PhantomWalletError(errorMessage || `Phantom 返回错误 (${errorCode || 'unknown'})`);
}

function decryptPhantomPayload<T extends object>(
  encryptedBase58: string,
  nonceBase58: string,
  sharedSecret: Uint8Array,
): T {
  const encryptedBytes = bs58.decode(encryptedBase58);
  const nonceBytes = bs58.decode(nonceBase58);
  const decrypted = nacl.box.open.after(encryptedBytes, nonceBytes, sharedSecret);
  if (!decrypted) {
    throw new PhantomWalletError('无法解密 Phantom 返回的数据，请重新尝试登录');
  }
  try {
    return JSON.parse(decodeUtf8(decrypted)) as T;
  } catch {
    throw new PhantomWalletError('Phantom 返回的数据格式无效，请重试');
  }
}

export function encryptPhantomPayload(
  payload: Record<string, unknown>,
  sharedSecret: Uint8Array,
): { nonceBase58: string; payloadBase58: string } {
  ensureNaclPrng();
  const nonce = nacl.randomBytes(24);
  const encrypted = nacl.box.after(encodeUtf8(JSON.stringify(payload)), nonce, sharedSecret);
  return {
    nonceBase58: bs58.encode(nonce),
    payloadBase58: bs58.encode(encrypted),
  };
}

function buildQueryString(params: Record<string, string>): string {
  return Object.entries(params)
    .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
    .join('&');
}

function buildRedirectLink(step: PhantomCallbackStep): string {
  return `${APP_CALLBACK_SCHEME}://${SOLANA_CALLBACK_PATH}/${step}`;
}

async function openPhantomEndpoint(
  endpoint: 'connect' | 'signMessage',
  params: Record<string, string>,
  preferUniversalLink = false,
): Promise<void> {
  const query = buildQueryString(params);

  if (preferUniversalLink) {
    const universalUrl = `${PHANTOM_UNIVERSAL_LINK_BASE}/${endpoint}?${query}`;
    try {
      await Linking.openURL(universalUrl);
      return;
    } catch (err) {
      throw new PhantomWalletError(
        err instanceof Error ? `无法打开 Phantom 链接：${err.message}` : '无法打开 Phantom 链接',
        false,
        'ERROR',
      );
    }
  }

  const schemeUrl = `${PHANTOM_SCHEME_BASE}/${endpoint}?${query}`;
  try {
    await Linking.openURL(schemeUrl);
    return;
  } catch {
    if (Platform.OS === 'android') {
      const universalUrl = `${PHANTOM_UNIVERSAL_LINK_BASE}/${endpoint}?${query}`;
      try {
        await Linking.openURL(universalUrl);
        return;
      } catch {
        // fall through to NOT_INSTALLED
      }
    }
    throw new PhantomWalletError(
      '未能唤起 Phantom 钱包，请确认已安装 Phantom。',
      false,
      'NOT_INSTALLED',
    );
  }
}

export async function isPhantomInstalled(): Promise<boolean> {
  if (Platform.OS === 'web') return false;

  try {
    return await Linking.canOpenURL('phantom://');
  } catch {
    return false;
  }
}

export async function connectPhantom(options?: {
  preferUniversalLink?: boolean;
}): Promise<PhantomSession> {
  ensureNaclPrng();
  const dappKeyPair = nacl.box.keyPair();
  const dappPublicKeyBase58 = bs58.encode(dappKeyPair.publicKey);
  const redirectLink = buildRedirectLink('connect');

  const callbackPromise = waitForPhantomCallback('connect');
  callbackPromise.catch(() => {});

  try {
    await openPhantomEndpoint(
      'connect',
      {
        app_url: PHANTOM_APP_URL,
        dapp_encryption_public_key: dappPublicKeyBase58,
        redirect_link: redirectLink,
        cluster: 'mainnet-beta',
      },
      options?.preferUniversalLink,
    );
  } catch (err) {
    cancelPendingPhantomRequest('无法打开 Phantom 钱包');
    throw err;
  }

  const params = await callbackPromise;
  assertNoPhantomError(params, 'connect');

  const phantomPubKeyBase58 = params.phantom_encryption_public_key;
  const nonceBase58 = params.nonce;
  const dataBase58 = params.data;
  if (!phantomPubKeyBase58 || !nonceBase58 || !dataBase58) {
    throw new PhantomWalletError('Phantom 未返回完整的连接凭证，请重试');
  }

  const sharedSecret = nacl.box.before(bs58.decode(phantomPubKeyBase58), dappKeyPair.secretKey);
  const decrypted = decryptPhantomPayload<{ public_key?: string; session?: string }>(
    dataBase58,
    nonceBase58,
    sharedSecret,
  );

  if (!decrypted.public_key || !decrypted.session) {
    throw new PhantomWalletError('Phantom 未返回钱包公钥或会话令牌，请重试');
  }

  await waitForAppActiveAfterCallback();

  return {
    dappPublicKeyBase58,
    sharedSecret,
    publicKey: decrypted.public_key,
    session: decrypted.session,
  };
}

export async function signMessageWithPhantom(
  session: PhantomSession,
  message: string,
  options?: { preferUniversalLink?: boolean },
): Promise<{ signatureBase58: string; signatureHex: string }> {
  const encodedMessageBase58 = bs58.encode(encodeUtf8(message));
  const { nonceBase58, payloadBase58 } = encryptPhantomPayload(
    {
      message: encodedMessageBase58,
      session: session.session,
      display: 'utf8',
    },
    session.sharedSecret,
  );

  const redirectLink = buildRedirectLink('sign');
  const callbackPromise = waitForPhantomCallback('sign');
  callbackPromise.catch(() => {});

  try {
    await openPhantomEndpoint(
      'signMessage',
      {
        dapp_encryption_public_key: session.dappPublicKeyBase58,
        nonce: nonceBase58,
        redirect_link: redirectLink,
        payload: payloadBase58,
      },
      options?.preferUniversalLink,
    );
  } catch (err) {
    cancelPendingPhantomRequest('无法打开 Phantom 进行签名');
    throw err;
  }

  const params = await callbackPromise;
  assertNoPhantomError(params, 'sign');

  const nonceOutBase58 = params.nonce;
  const dataBase58 = params.data;
  if (!nonceOutBase58 || !dataBase58) {
    throw new PhantomWalletError('Phantom 未返回签名结果，请重试');
  }

  const decrypted = decryptPhantomPayload<{ signature?: string }>(
    dataBase58,
    nonceOutBase58,
    session.sharedSecret,
  );
  if (!decrypted.signature) {
    throw new PhantomWalletError('Phantom 返回的签名数据为空，请重试');
  }

  const signatureBytes = bs58.decode(decrypted.signature);
  if (signatureBytes.length !== 64) {
    throw new PhantomWalletError('Phantom 返回的签名长度无效，请重试');
  }

  await waitForAppActiveAfterCallback();

  return {
    signatureBase58: decrypted.signature,
    signatureHex: bytesToHex(signatureBytes),
  };
}
