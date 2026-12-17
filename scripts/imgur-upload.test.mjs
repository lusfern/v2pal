// Run with node --test scripts/imgur-upload.test.mjs (Node 24).
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, beforeEach, test } from 'node:test';

const platformState = { OS: 'ios' };
const pickerState = {
  permission: { granted: true, canAskAgain: true },
  requestedPermission: { granted: true, canAskAgain: true },
  cameraResult: { canceled: true, assets: [] },
  cameraError: null,
  libraryResult: { canceled: true, assets: [] },
};
const fileState = {
  size: 1024,
  type: 'image/png',
  name: 'photo.png',
};

globalThis.__TEST_PLATFORM__ = platformState;
globalThis.__TEST_PICKER__ = pickerState;
globalThis.__TEST_FILE__ = fileState;

const stubs = {
  'react-native': `
    export const Platform = globalThis.__TEST_PLATFORM__;
  `,
  'expo-file-system': `
    export class File {
      constructor(uri) {
        this.uri = uri;
        this.size = globalThis.__TEST_FILE__.size;
        this.type = globalThis.__TEST_FILE__.type;
        this.name = globalThis.__TEST_FILE__.name;
      }
      async bytes() {
        return new Uint8Array([1, 2, 3]);
      }
    }
  `,
  'expo-image-picker': `
    export const CameraType = { back: 'back' };
    export const UIImagePickerPreferredAssetRepresentationMode = { Compatible: 'compatible' };
    export async function getCameraPermissionsAsync() {
      return globalThis.__TEST_PICKER__.permission;
    }
    export async function requestCameraPermissionsAsync() {
      return globalThis.__TEST_PICKER__.requestedPermission;
    }
    export async function launchCameraAsync() {
      if (globalThis.__TEST_PICKER__.cameraError) {
        throw globalThis.__TEST_PICKER__.cameraError;
      }
      return globalThis.__TEST_PICKER__.cameraResult;
    }
    export async function launchImageLibraryAsync() {
      return globalThis.__TEST_PICKER__.libraryResult;
    }
  `,
};

const hooks = registerHooks({
  resolve(name, context, next) {
    if (Object.hasOwn(stubs, name)) {
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(stubs[name]) };
    }
    return next(name, context);
  },
});

const {
  CameraPermissionDeniedError,
  pickImageForUpload,
  takePhotoForUpload,
  uploadImageToImgur,
  uploadImageWithFallback,
} = await import('../src/services/imgurUpload.ts');
hooks.deregister();

const originalFetch = globalThis.fetch;
const originalSetTimeout = globalThis.setTimeout;
const originalWarn = console.warn;

// Fast-forward short retry sleeps (300ms / 1000ms) while preserving AbortController 30s timeouts
globalThis.setTimeout = (fn, ms, ...args) =>
  originalSetTimeout(fn, typeof ms === 'number' && ms <= 2000 ? 0 : ms, ...args);
console.warn = () => {};

beforeEach(() => {
  platformState.OS = 'ios';
  fileState.size = 1024;
  fileState.type = 'image/png';
  fileState.name = 'photo.png';
  pickerState.permission = { granted: true, canAskAgain: true };
  pickerState.requestedPermission = { granted: true, canAskAgain: true };
  pickerState.cameraResult = { canceled: true, assets: [] };
  pickerState.cameraError = null;
  pickerState.libraryResult = { canceled: true, assets: [] };
  globalThis.fetch = originalFetch;
});

after(() => {
  globalThis.fetch = originalFetch;
  globalThis.setTimeout = originalSetTimeout;
  console.warn = originalWarn;
});

test('uploadImageToImgur validates Client-ID and 10MB limit, sends base64 and file payloads, and maps errors', async () => {
  await assert.rejects(() => uploadImageToImgur({ uri: '' }, '   '), /请先配置 Imgur Client-ID/);

  await assert.rejects(
    () => uploadImageToImgur({ uri: '/tmp/a.png', fileSize: 10 * 1024 * 1024 + 1 }, 'cid'),
    /超过 10MB/,
  );

  fileState.size = 10 * 1024 * 1024 + 5;
  await assert.rejects(() => uploadImageToImgur({ uri: '/tmp/a.png' }, 'cid'), /超过 10MB/);
  fileState.size = 1024;

  // Base64 payload strips data: prefix and normalizes http -> https link
  const seenRequests = [];
  globalThis.fetch = async (url, init) => {
    seenRequests.push({ url, init });
    return new Response(
      JSON.stringify({ success: true, data: { link: 'http://i.imgur.com/abc.png' } }),
      { status: 200 },
    );
  };
  const base64Link = await uploadImageToImgur(
    { uri: '', base64: 'data:image/png;base64, AAAA BBBB ' },
    'my-cid',
  );
  assert.equal(base64Link, 'https://i.imgur.com/abc.png');
  assert.equal(seenRequests[0].init.headers.Authorization, 'Client-ID my-cid');
  assert.deepEqual(JSON.parse(seenRequests[0].init.body), {
    image: 'AAAABBBB',
    type: 'base64',
    name: 'upload.jpg',
  });

  // Native File FormData payload
  globalThis.fetch = async (_url, init) => {
    seenRequests.push({ init });
    return new Response(
      JSON.stringify({ success: true, data: { link: 'https://i.imgur.com/file.jpg' } }),
      { status: 200 },
    );
  };
  const fileLink = await uploadImageToImgur({ uri: '/var/mobile/photo.jpg' }, 'my-cid');
  assert.equal(fileLink, 'https://i.imgur.com/file.jpg');
  assert.ok(seenRequests[1].init.body instanceof FormData);

  // AbortError maps to timeout error
  globalThis.fetch = async () => {
    const err = new Error('aborted');
    err.name = 'AbortError';
    throw err;
  };
  await assert.rejects(
    () => uploadImageToImgur({ uri: '', base64: 'AAAA' }, 'my-cid'),
    /上传超时/,
  );
});

test('uploadImageWithFallback handles custom ID success/failure, edge retries, fallback rotation, and cooldown reset', async () => {
  const asset = { uri: '', base64: 'AAAA' };

  // Custom invalid Client-ID fails immediately without trying defaults
  const triedAuth = [];
  globalThis.fetch = async (_url, init) => {
    triedAuth.push(init.headers.Authorization);
    return new Response(JSON.stringify({ success: false, status: 403 }), { status: 403 });
  };
  await assert.rejects(
    () =>
      uploadImageWithFallback(asset, {
        customClientId: 'bad-custom',
        defaultClientIds: ['def-1'],
      }),
    /Client-ID 无效/,
  );
  assert.deepEqual(triedAuth, ['Client-ID bad-custom']);

  // Custom rate-limited falls back to single default -> puts def-a into cooldown deterministically on 401
  const fallbackCalls = [];
  globalThis.fetch = async (_url, init) => {
    const auth = init.headers.Authorization;
    fallbackCalls.push(auth);
    if (auth === 'Client-ID custom-rl') {
      return new Response(JSON.stringify({ success: false }), {
        status: 429,
        headers: { 'x-post-rate-limit-remaining': '0', 'x-post-rate-limit-reset': '60' },
      });
    }
    return new Response(JSON.stringify({ success: false }), { status: 401 });
  };
  await assert.rejects(
    () =>
      uploadImageWithFallback(asset, {
        customClientId: 'custom-rl',
        defaultClientIds: ['def-a'],
      }),
    /默认 Imgur 额度暂不可用/,
  );
  assert.deepEqual(fallbackCalls, ['Client-ID custom-rl', 'Client-ID def-a']);

  // Calling again with ['def-a', 'def-b'] deterministically skips cooled-down def-a and uses def-b
  const secondRunAuths = [];
  globalThis.fetch = async (_url, init) => {
    secondRunAuths.push(init.headers.Authorization);
    return new Response(
      JSON.stringify({ success: true, data: { link: 'https://i.imgur.com/fast.png' } }),
      { status: 200 },
    );
  };
  const secondUrl = await uploadImageWithFallback(asset, { defaultClientIds: ['def-a', 'def-b'] });
  assert.equal(secondUrl, 'https://i.imgur.com/fast.png');
  assert.deepEqual(secondRunAuths, ['Client-ID def-b']);

  // Default edge/IP block retries once before throwing proxy/IP error
  let edgeAttempts = 0;
  globalThis.fetch = async () => {
    edgeAttempts += 1;
    return new Response(
      JSON.stringify({ success: false, status: 403, data: { error: 'Imgur is over capacity' } }),
      { status: 429 },
    );
  };
  await assert.rejects(
    () => uploadImageWithFallback(asset, { defaultClientIds: ['edge-id'] }),
    /切换代理节点/,
  );
  assert.equal(edgeAttempts, 2);

  // If all defaults become cooled down, cooldown map resets on next invocation instead of throwing missing-ID error
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ success: false }), {
      status: 429,
      headers: { 'x-post-rate-limit-remaining': '0', 'retry-after': '120' },
    });
  await assert.rejects(
    () => uploadImageWithFallback(asset, { defaultClientIds: ['pool-only'] }),
    /默认 Imgur 额度暂不可用/,
  );
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ success: true, data: { link: 'https://i.imgur.com/recovered.png' } }),
      { status: 200 },
    );
  const recovered = await uploadImageWithFallback(asset, { defaultClientIds: ['pool-only'] });
  assert.equal(recovered, 'https://i.imgur.com/recovered.png');
});

test('takePhotoForUpload and pickImageForUpload handle permissions, simulator errors, cancellation, and assets', async () => {
  pickerState.permission = { granted: false, canAskAgain: false };
  pickerState.requestedPermission = { granted: false, canAskAgain: false };
  await assert.rejects(
    () => takePhotoForUpload(),
    (err) => err instanceof CameraPermissionDeniedError && err.canAskAgain === false,
  );

  pickerState.permission = { granted: true, canAskAgain: true };
  pickerState.cameraError = new Error('Camera not available on simulator');
  await assert.rejects(() => takePhotoForUpload(), /不支持拍照/);

  pickerState.cameraError = null;
  pickerState.cameraResult = { canceled: true, assets: [] };
  assert.equal(await takePhotoForUpload(), null);

  const selected = { uri: 'file:///lib.png', width: 100, height: 100 };
  pickerState.libraryResult = { canceled: false, assets: [selected] };
  assert.deepEqual(await pickImageForUpload('library'), selected);
});
