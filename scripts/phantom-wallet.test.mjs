// Run with node --test scripts/phantom-wallet.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { registerHooks } from 'node:module';
import { after, afterEach, beforeEach, test } from 'node:test';
import bs58 from 'bs58';
import nacl from 'tweetnacl';

const platformState = { OS: 'ios' };
const appStateListeners = new Set();
const appState = {
  currentState: 'active',
  addEventListener(_event, listener) {
    appStateListeners.add(listener);
    return {
      remove() {
        appStateListeners.delete(listener);
      },
    };
  },
};

const urlListeners = new Set();
const linkingState = {
  canOpen: true,
  canOpenError: null,
  openedUrls: [],
  clearInitialUrlCount: 0,
  openHandler: async () => {},
};

function emitLinkingUrl(url) {
  for (const cb of [...urlListeners]) {
    cb({ url });
  }
}

function emitAppState(next) {
  appState.currentState = next;
  for (const cb of [...appStateListeners]) {
    cb(next);
  }
}

globalThis.__PW_PLATFORM__ = platformState;
globalThis.__PW_APP_STATE__ = appState;
globalThis.__PW_CRYPTO__ = {
  getRandomBytes(n) {
    const buf = randomBytes(n);
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  },
};
globalThis.__PW_LINKING__ = {
  addEventListener(_event, cb) {
    urlListeners.add(cb);
    return {
      remove() {
        urlListeners.delete(cb);
      },
    };
  },
  parse(rawUrl) {
    const u = new URL(rawUrl);
    const queryParams = {};
    for (const [k, v] of u.searchParams.entries()) {
      if (Object.hasOwn(queryParams, k)) {
        const existing = queryParams[k];
        queryParams[k] = Array.isArray(existing) ? [...existing, v] : [existing, v];
      } else {
        queryParams[k] = v;
      }
    }
    return {
      hostname: u.hostname,
      path: u.pathname.replace(/^\/+/, ''),
      queryParams,
    };
  },
  async openURL(url) {
    linkingState.openedUrls.push(url);
    return linkingState.openHandler(url);
  },
  async canOpenURL() {
    if (linkingState.canOpenError) throw linkingState.canOpenError;
    return linkingState.canOpen;
  },
  clearInitialURL() {
    linkingState.clearInitialUrlCount += 1;
  },
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (name === 'react-native') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const Platform = globalThis.__PW_PLATFORM__;
            export const AppState = globalThis.__PW_APP_STATE__;
          `),
      };
    }
    if (name === 'expo-crypto') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent('export const getRandomBytes = (n) => globalThis.__PW_CRYPTO__.getRandomBytes(n);'),
      };
    }
    if (name === 'expo-linking') {
      return {
        shortCircuit: true,
        url:
          'data:text/javascript,' +
          encodeURIComponent(`
            export const addEventListener = (...args) => globalThis.__PW_LINKING__.addEventListener(...args);
            export const parse = (...args) => globalThis.__PW_LINKING__.parse(...args);
            export const openURL = (...args) => globalThis.__PW_LINKING__.openURL(...args);
            export const canOpenURL = (...args) => globalThis.__PW_LINKING__.canOpenURL(...args);
            export const clearInitialURL = (...args) => globalThis.__PW_LINKING__.clearInitialURL(...args);
          `),
      };
    }
    return next(name, context);
  },
});

const phantom = await import('../src/services/solana/phantom.ts');
hooks.deregister();

beforeEach(() => {
  platformState.OS = 'ios';
  appState.currentState = 'active';
  appStateListeners.clear();
  urlListeners.clear();
  linkingState.canOpen = true;
  linkingState.canOpenError = null;
  linkingState.openedUrls = [];
  linkingState.clearInitialUrlCount = 0;
  linkingState.openHandler = async () => {};
});

afterEach(() => {
  phantom.cancelPendingPhantomRequest();
});

after(() => {
  phantom.cancelPendingPhantomRequest();
});

function encryptForClient(payload, sharedSecret) {
  const nonce = new Uint8Array(randomBytes(24));
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encrypted = nacl.box.after(encoded, nonce, sharedSecret);
  return {
    nonce: bs58.encode(nonce),
    data: bs58.encode(encrypted),
  };
}

test('PhantomWalletError, bytesToHex, and callback URL helpers behave accurately', () => {
  const errCancelled = new phantom.PhantomWalletError('cancelled', true);
  assert.equal(errCancelled.name, 'PhantomWalletError');
  assert.equal(errCancelled.cancelled, true);
  assert.equal(errCancelled.code, 'CANCELLED');

  const errTimeout = new phantom.PhantomWalletError('timeout', false, 'TIMEOUT');
  assert.equal(errTimeout.code, 'TIMEOUT');

  const errDefault = new phantom.PhantomWalletError('failed');
  assert.equal(errDefault.code, 'ERROR');

  assert.equal(phantom.bytesToHex(new Uint8Array([])), '');
  assert.equal(phantom.bytesToHex(new Uint8Array([0, 15, 255])), '000fff');

  assert.equal(phantom.isPhantomCallbackUrl('   '), false);
  assert.equal(phantom.isPhantomCallbackUrl('not-a-valid-url'), false);
  assert.equal(phantom.isPhantomCallbackUrl('v2pal://other-path'), false);
  assert.equal(phantom.isPhantomCallbackUrl('v2pal://solana-callback/connect?nonce=1'), true);
  assert.equal(phantom.isPhantomCallbackUrl('v2pal://solana-callback/sign?data=abc'), true);

  assert.equal(phantom.handlePhantomCallbackUrl('v2pal://other/path'), false);
  assert.equal(linkingState.clearInitialUrlCount, 0);
  assert.equal(phantom.handlePhantomCallbackUrl('v2pal://solana-callback/connect?a=1&a=2'), true);
  assert.equal(linkingState.clearInitialUrlCount, 1);

  // Idle cancel is a no-op
  phantom.cancelPendingPhantomRequest();
});

test('isPhantomInstalled checks platform, canOpenURL, and errors', async () => {
  platformState.OS = 'web';
  assert.equal(await phantom.isPhantomInstalled(), false);

  platformState.OS = 'ios';
  assert.equal(await phantom.isPhantomInstalled(), true);
  linkingState.canOpen = false;
  assert.equal(await phantom.isPhantomInstalled(), false);

  linkingState.canOpenError = new Error('not allowed');
  assert.equal(await phantom.isPhantomInstalled(), false);
});

test('connectPhantom completes NaCl handshake and handles errors, cancellation, and universal links', async () => {
  const phantomKeys = nacl.box.keyPair();
  const phantomPub58 = bs58.encode(phantomKeys.publicKey);

  // Happy path
  linkingState.openHandler = async (url) => {
    const parsed = new URL(url);
    assert.equal(parsed.protocol, 'phantom:');
    const dappPub = bs58.decode(parsed.searchParams.get('dapp_encryption_public_key'));
    const shared = nacl.box.before(dappPub, phantomKeys.secretKey);
    const { nonce, data } = encryptForClient(
      { public_key: 'So11111111111111111111111111111111111111112', session: 'sess_ok' },
      shared,
    );
    queueMicrotask(() => {
      emitLinkingUrl(
        `v2pal://solana-callback/connect?phantom_encryption_public_key=${phantomPub58}&nonce=${nonce}&data=${data}`,
      );
    });
  };

  const session = await phantom.connectPhantom();
  assert.equal(session.publicKey, 'So11111111111111111111111111111111111111112');
  assert.equal(session.session, 'sess_ok');

  // Android scheme fallback to universal link
  platformState.OS = 'android';
  let openAttempt = 0;
  linkingState.openHandler = async (url) => {
    openAttempt += 1;
    if (openAttempt === 1) {
      assert.ok(url.startsWith('phantom://'));
      throw new Error('scheme unavailable');
    }
    assert.ok(url.startsWith('https://phantom.com/ul/v1/connect'));
    const parsed = new URL(url);
    const dappPub = bs58.decode(parsed.searchParams.get('dapp_encryption_public_key'));
    const shared = nacl.box.before(dappPub, phantomKeys.secretKey);
    const { nonce, data } = encryptForClient({ public_key: 'pk2', session: 's2' }, shared);
    queueMicrotask(() => {
      emitLinkingUrl(
        `v2pal://solana-callback/connect?phantom_encryption_public_key=${phantomPub58}&nonce=${nonce}&data=${data}`,
      );
    });
  };
  const androidSession = await phantom.connectPhantom();
  assert.equal(androidSession.publicKey, 'pk2');

  // Android double failure -> NOT_INSTALLED
  linkingState.openHandler = async () => {
    throw new Error('cannot open');
  };
  await assert.rejects(() => phantom.connectPhantom(), (err) => err.code === 'NOT_INSTALLED');

  // preferUniversalLink error -> ERROR
  await assert.rejects(
    () => phantom.connectPhantom({ preferUniversalLink: true }),
    (err) => err.code === 'ERROR' && /无法打开 Phantom 链接/.test(err.message),
  );

  // Callback errorCode 4001 -> cancelled
  linkingState.openHandler = async () => {
    queueMicrotask(() => {
      emitLinkingUrl('v2pal://solana-callback/connect?errorCode=4001');
    });
  };
  await assert.rejects(() => phantom.connectPhantom(), (err) => err.cancelled === true);

  // Callback generic errorMessage
  linkingState.openHandler = async () => {
    queueMicrotask(() => {
      emitLinkingUrl('v2pal://solana-callback/connect?errorCode=500&errorMessage=Rejected');
    });
  };
  await assert.rejects(() => phantom.connectPhantom(), /Rejected/);

  // Missing params
  linkingState.openHandler = async () => {
    queueMicrotask(() => {
      emitLinkingUrl('v2pal://solana-callback/connect?nonce=abc');
    });
  };
  await assert.rejects(() => phantom.connectPhantom(), /未返回完整的连接凭证/);

  // Invalid encrypted payload (decrypt failure)
  linkingState.openHandler = async () => {
    const badNonce = bs58.encode(new Uint8Array(24));
    const badData = bs58.encode(new Uint8Array(32));
    queueMicrotask(() => {
      emitLinkingUrl(
        `v2pal://solana-callback/connect?phantom_encryption_public_key=${phantomPub58}&nonce=${badNonce}&data=${badData}`,
      );
    });
  };
  await assert.rejects(() => phantom.connectPhantom(), /无法解密/);

  // Non-JSON decrypted payload
  linkingState.openHandler = async (url) => {
    const parsed = new URL(url);
    const dappPub = bs58.decode(parsed.searchParams.get('dapp_encryption_public_key'));
    const shared = nacl.box.before(dappPub, phantomKeys.secretKey);
    const nonce = new Uint8Array(randomBytes(24));
    const encrypted = nacl.box.after(new TextEncoder().encode('{not-json'), nonce, shared);
    queueMicrotask(() => {
      emitLinkingUrl(
        `v2pal://solana-callback/connect?phantom_encryption_public_key=${phantomPub58}&nonce=${bs58.encode(nonce)}&data=${bs58.encode(encrypted)}`,
      );
    });
  };
  await assert.rejects(() => phantom.connectPhantom(), /数据格式无效/);

  // Missing public_key/session in decrypted JSON
  linkingState.openHandler = async (url) => {
    const parsed = new URL(url);
    const dappPub = bs58.decode(parsed.searchParams.get('dapp_encryption_public_key'));
    const shared = nacl.box.before(dappPub, phantomKeys.secretKey);
    const { nonce, data } = encryptForClient({ public_key: '' }, shared);
    queueMicrotask(() => {
      emitLinkingUrl(
        `v2pal://solana-callback/connect?phantom_encryption_public_key=${phantomPub58}&nonce=${nonce}&data=${data}`,
      );
    });
  };
  await assert.rejects(() => phantom.connectPhantom(), /未返回钱包公钥或会话令牌/);

  // Concurrent call cancels first request
  let holdSecond = false;
  linkingState.openHandler = async () => {
    if (holdSecond) {
      queueMicrotask(() => {
        emitLinkingUrl('v2pal://solana-callback/connect?errorCode=4001');
      });
    }
  };
  const first = phantom.connectPhantom();
  holdSecond = true;
  const second = phantom.connectPhantom();
  await assert.rejects(() => first, /已有新的 Phantom 请求/);
  await assert.rejects(() => second, /取消连接/);
});

test('signMessageWithPhantom encrypts request, decrypts signature, and validates errors', async () => {
  const dappKeys = nacl.box.keyPair();
  const phantomKeys = nacl.box.keyPair();
  const sharedSecret = nacl.box.before(phantomKeys.publicKey, dappKeys.secretKey);
  const session = {
    dappPublicKeyBase58: bs58.encode(dappKeys.publicKey),
    sharedSecret,
    publicKey: 'pk',
    session: 'sess_1',
  };

  const rawSig = new Uint8Array(64).fill(0xab);
  const sigBase58 = bs58.encode(rawSig);

  linkingState.openHandler = async (url) => {
    const parsed = new URL(url);
    const payload = bs58.decode(parsed.searchParams.get('payload'));
    const reqNonce = bs58.decode(parsed.searchParams.get('nonce'));
    const plain = nacl.box.open.after(payload, reqNonce, sharedSecret);
    const decodedReq = JSON.parse(new TextDecoder().decode(plain));
    assert.equal(decodedReq.session, 'sess_1');
    assert.equal(decodedReq.display, 'utf8');

    const { nonce, data } = encryptForClient({ signature: sigBase58 }, sharedSecret);
    queueMicrotask(() => {
      emitLinkingUrl(`v2pal://solana-callback/sign?nonce=${nonce}&data=${data}`);
    });
  };

  const signed = await phantom.signMessageWithPhantom(session, 'hello v2ex', {
    preferUniversalLink: true,
  });
  assert.equal(signed.signatureBase58, sigBase58);
  assert.equal(signed.signatureHex, 'ab'.repeat(64));

  // Missing signature field
  linkingState.openHandler = async () => {
    const { nonce, data } = encryptForClient({}, sharedSecret);
    queueMicrotask(() => {
      emitLinkingUrl(`v2pal://solana-callback/sign?nonce=${nonce}&data=${data}`);
    });
  };
  await assert.rejects(() => phantom.signMessageWithPhantom(session, 'hi'), /签名数据为空/);

  // Wrong signature length
  linkingState.openHandler = async () => {
    const { nonce, data } = encryptForClient({ signature: bs58.encode(new Uint8Array(10)) }, sharedSecret);
    queueMicrotask(() => {
      emitLinkingUrl(`v2pal://solana-callback/sign?nonce=${nonce}&data=${data}`);
    });
  };
  await assert.rejects(() => phantom.signMessageWithPhantom(session, 'hi'), /签名长度无效/);

  // Missing callback params
  linkingState.openHandler = async () => {
    queueMicrotask(() => {
      emitLinkingUrl('v2pal://solana-callback/sign');
    });
  };
  await assert.rejects(() => phantom.signMessageWithPhantom(session, 'hi'), /未返回签名结果/);

  // openURL failure
  linkingState.openHandler = async () => {
    throw new Error('open failed');
  };
  await assert.rejects(
    () => phantom.signMessageWithPhantom(session, 'hi'),
    (err) => err.code === 'NOT_INSTALLED',
  );
});

test('waitForAppActiveAfterCallback handles web, immediate active, background->active, and timeout', async () => {
  platformState.OS = 'web';
  await phantom.waitForAppActiveAfterCallback({ settleMs: 0, maxWaitMs: 10 });

  platformState.OS = 'ios';
  appState.currentState = 'active';
  await phantom.waitForAppActiveAfterCallback({ settleMs: 1, maxWaitMs: 10 });

  appState.currentState = 'background';
  const waitP = phantom.waitForAppActiveAfterCallback({ settleMs: 1, maxWaitMs: 200 });
  queueMicrotask(() => emitAppState('active'));
  await waitP;

  appState.currentState = 'background';
  await phantom.waitForAppActiveAfterCallback({ settleMs: 0, maxWaitMs: 10 });
});
