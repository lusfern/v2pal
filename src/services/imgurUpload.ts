import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import { parseContentLength, startRequestDebugLog } from '@/api/requestDebugLogger';

const IMGUR_UPLOAD_ENDPOINT = 'https://api.imgur.com/3/image';
const UPLOAD_TIMEOUT_MS = 30_000;
const MAX_IMGUR_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const DEFAULT_RATE_LIMIT_COOLDOWN_MS = 15 * 60_000;
const INVALID_CLIENT_ID_COOLDOWN_MS = 60 * 60_000;
const MIN_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 60 * 60_000;
const MAX_FALLBACK_ATTEMPTS = 4;
const RATE_LIMIT_SWITCH_DELAY_MS = 300;
const EDGE_BLOCK_RETRY_DELAY_MS = 1_000;

/** 本次应用会话内处于冷却期（无效/超限）的默认 Client-ID 及其恢复时间戳（ms） */
const clientIdCooldownUntil = new Map<string, number>();

type ImgurErrorKind = 'invalid_client_id' | 'rate_limited' | 'ip_or_edge_blocked' | 'other';

class ImgurUploadError extends Error {
  readonly kind: ImgurErrorKind;
  readonly status: number;
  readonly cooldownUntilMs?: number;

  constructor(
    message: string,
    options: { kind: ImgurErrorKind; status: number; cooldownUntilMs?: number },
  ) {
    super(message);
    this.name = 'ImgurUploadError';
    this.kind = options.kind;
    this.status = options.status;
    this.cooldownUntilMs = options.cooldownUntilMs;
  }
}

type ImgurRequestInit = RequestInit & {
  referrerPolicy?: 'no-referrer';
};

interface ImgurUploadResponse {
  success?: boolean;
  status?: number;
  data?: {
    id?: string;
    link?: string;
    deletehash?: string;
    error?: string | { message?: string };
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isClientIdInCooldown(id: string, now = Date.now()): boolean {
  const until = clientIdCooldownUntil.get(id);
  if (until === undefined) return false;
  if (until <= now) {
    clientIdCooldownUntil.delete(id);
    return false;
  }
  return true;
}

function parseCooldownUntilMs(headers: Headers): number {
  const now = Date.now();
  const candidates = [
    headers.get('retry-after'),
    headers.get('x-post-rate-limit-reset'),
    headers.get('x-ratelimit-userreset'),
  ];

  for (const raw of candidates) {
    if (!raw) continue;
    const parsed = Number(raw.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) continue;

    // Imgur returns relative seconds on POST /3/image, while some headers/endpoints use Unix epoch seconds.
    const deltaMs = parsed > 1_000_000_000 ? parsed * 1000 - now : parsed * 1000;
    if (deltaMs <= 0) continue;

    const clampedMs = Math.min(MAX_COOLDOWN_MS, Math.max(MIN_COOLDOWN_MS, deltaMs));
    return now + clampedMs;
  }

  return now + DEFAULT_RATE_LIMIT_COOLDOWN_MS;
}

function shuffleIds(ids: string[]): string[] {
  const result = [...ids];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function inferMimeType(asset: ImagePicker.ImagePickerAsset): string {
  if (asset.mimeType && asset.mimeType.startsWith('image/')) {
    return asset.mimeType;
  }
  const source = (asset.fileName || asset.uri || '').toLowerCase();
  if (source.endsWith('.png')) return 'image/png';
  if (source.endsWith('.gif')) return 'image/gif';
  if (source.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

function inferFileName(asset: ImagePicker.ImagePickerAsset, mimeType: string): string {
  if (asset.fileName && asset.fileName.trim()) {
    return asset.fileName.trim();
  }
  const ext = mimeType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
  return `upload.${ext}`;
}

function extractRawImgurError(payload: ImgurUploadResponse | null): string {
  const rawError = payload?.data?.error;
  if (typeof rawError === 'string' && rawError.trim()) {
    return rawError.trim();
  }
  if (rawError && typeof rawError === 'object' && typeof rawError.message === 'string') {
    return rawError.message.trim();
  }
  return '';
}

function classifyImgurError(
  response: Response,
  payload: ImgurUploadResponse | null,
): ImgurUploadError {
  const clientRemaining = response.headers.get('x-ratelimit-clientremaining');
  const userRemaining = response.headers.get('x-ratelimit-userremaining');
  const postRemaining = response.headers.get('x-post-rate-limit-remaining');
  const retryAfter = response.headers.get('retry-after');
  const rawError = extractRawImgurError(payload);

  const hasRateLimitHeaders =
    clientRemaining !== null || userRemaining !== null || postRemaining !== null;
  const isOverCapacity = /over capacity|temporarily unavailable/i.test(rawError);
  const isEdgeOrIpBlock =
    (response.status === 429 &&
      (isOverCapacity || payload?.status === 403 || !hasRateLimitHeaders)) ||
    (response.status === 403 && isOverCapacity);

  console.warn('[ImgurUpload] API error:', {
    status: response.status,
    payloadStatus: payload?.status,
    error: rawError || null,
    retryAfter,
    clientRemaining,
    userRemaining,
    postRemaining,
  });

  if (isEdgeOrIpBlock) {
    return new ImgurUploadError('当前网络或代理 IP 被 Imgur 临时限制，请切换代理节点后重试', {
      kind: 'ip_or_edge_blocked',
      status: response.status,
    });
  }

  if (response.status === 401 || response.status === 403) {
    return new ImgurUploadError('Imgur Client-ID 无效或无权限，请检查配置', {
      kind: 'invalid_client_id',
      status: response.status,
      cooldownUntilMs: Date.now() + INVALID_CLIENT_ID_COOLDOWN_MS,
    });
  }

  if (
    response.status === 429 ||
    /rate.?limit|too fast|quota/i.test(rawError) ||
    clientRemaining === '0' ||
    userRemaining === '0' ||
    postRemaining === '0'
  ) {
    return new ImgurUploadError('Imgur 上传频率受限，请稍后再试', {
      kind: 'rate_limited',
      status: response.status,
      cooldownUntilMs: parseCooldownUntilMs(response.headers),
    });
  }

  if (response.status === 413) {
    return new ImgurUploadError('图片体积过大，超过 Imgur 上传限制', {
      kind: 'other',
      status: response.status,
    });
  }

  return new ImgurUploadError(rawError || `图片上传失败（HTTP ${response.status}）`, {
    kind: 'other',
    status: response.status,
  });
}

export type ImageUploadSource = 'library' | 'camera';

export class CameraPermissionDeniedError extends Error {
  readonly canAskAgain: boolean;

  constructor(canAskAgain: boolean) {
    super('未授予相机权限');
    this.name = 'CameraPermissionDeniedError';
    this.canAskAgain = canAskAgain;
  }
}

export async function takePhotoForUpload(): Promise<ImagePicker.ImagePickerAsset | null> {
  if (Platform.OS !== 'web') {
    let permission = await ImagePicker.getCameraPermissionsAsync();
    if (!permission.granted) {
      permission = await ImagePicker.requestCameraPermissionsAsync();
    }
    if (!permission.granted) {
      throw new CameraPermissionDeniedError(permission.canAskAgain);
    }
  }

  let result: ImagePicker.ImagePickerResult;
  try {
    result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 0.85,
      cameraType: ImagePicker.CameraType.back,
      preferredAssetRepresentationMode:
        ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/simulator|not available|no camera/i.test(message)) {
      throw new Error('当前设备不支持拍照功能');
    }
    throw err;
  }

  if (result.canceled || !result.assets?.length) {
    return null;
  }

  return result.assets[0];
}

export async function pickImageForUpload(
  source: ImageUploadSource = 'library',
): Promise<ImagePicker.ImagePickerAsset | null> {
  if (source === 'camera') {
    return takePhotoForUpload();
  }

  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 0.85,
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });

  if (result.canceled || !result.assets?.length) {
    return null;
  }

  return result.assets[0];
}

async function createUploadFormData(asset: ImagePicker.ImagePickerAsset): Promise<FormData> {
  const formData = new FormData();
  const mimeType = inferMimeType(asset);
  const fileName = inferFileName(asset, mimeType);

  if (Platform.OS === 'web') {
    if (asset.file) {
      formData.append('image', asset.file);
    } else {
      const blobRes = await fetch(asset.uri);
      const blob = await blobRes.blob();
      formData.append('image', blob, fileName);
    }
  } else {
    const normalizedUri = asset.uri.startsWith('/') ? `file://${asset.uri}` : asset.uri;
    const file = new File(normalizedUri);
    if (file.size > MAX_IMGUR_FILE_SIZE_BYTES) {
      throw new Error('图片体积超过 10MB，无法上传到 Imgur');
    }
    const uploadPart = file.type
      ? file
      : {
          name: file.name || fileName,
          type: mimeType,
          bytes: () => file.bytes(),
        };
    formData.append('image', uploadPart as unknown as Blob);
  }

  return formData;
}

export async function uploadImageToImgur(
  asset: ImagePicker.ImagePickerAsset,
  clientId: string,
): Promise<string> {
  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) {
    throw new Error('请先配置 Imgur Client-ID');
  }

  if (typeof asset.fileSize === 'number' && asset.fileSize > MAX_IMGUR_FILE_SIZE_BYTES) {
    throw new Error('图片体积超过 10MB，无法上传到 Imgur');
  }

  const mimeType = inferMimeType(asset);
  const fileName = inferFileName(asset, mimeType);

  const headers: Record<string, string> = {
    Authorization: `Client-ID ${trimmedClientId}`,
    Accept: 'application/json',
  };

  let body: BodyInit;
  if (asset.uri || asset.file) {
    body = await createUploadFormData(asset);
  } else {
    const cleanBase64 = asset.base64?.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '') ?? '';
    if (!cleanBase64) {
      throw new Error('未获取到有效的图片文件');
    }
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify({
      image: cleanBase64,
      type: 'base64',
      name: fileName,
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);
  const reqLog = startRequestDebugLog('IMGUR', 'POST', IMGUR_UPLOAD_ENDPOINT);

  try {
    const requestInit: ImgurRequestInit = {
      method: 'POST',
      headers,
      body,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    };

    const response = await fetch(IMGUR_UPLOAD_ENDPOINT, requestInit);
    const headerBytes = parseContentLength(response.headers);

    let payload: ImgurUploadResponse | null = null;
    try {
      payload = (await response.json()) as ImgurUploadResponse;
    } catch {
      payload = null;
    }

    if (!response.ok || !payload?.success || !payload.data?.link) {
      const uploadErr = classifyImgurError(response, payload);
      reqLog?.finish({
        status: response.status,
        bytes: headerBytes,
        note: uploadErr.kind,
      });
      throw uploadErr;
    }

    reqLog?.finish({ status: response.status, bytes: headerBytes });
    return payload.data.link.replace(/^http:\/\//i, 'https://');
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      const timeoutErr = new Error('上传超时，请检查网络后重试');
      reqLog?.fail(timeoutErr);
      throw timeoutErr;
    }
    reqLog?.fail(err);
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function uploadImageWithFallback(
  asset: ImagePicker.ImagePickerAsset,
  options: {
    customClientId?: string;
    defaultClientIds?: string[];
  },
): Promise<string> {
  const customId = options.customClientId?.trim() ?? '';
  const allDefaults = Array.from(
    new Set((options.defaultClientIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0)),
  );

  let availableDefaults = allDefaults.filter((id) => !isClientIdInCooldown(id));
  if (availableDefaults.length === 0 && allDefaults.length > 0) {
    // All defaults were in cooldown earlier; reset and retry.
    clientIdCooldownUntil.clear();
    availableDefaults = allDefaults;
  }

  const candidates = shuffleIds(availableDefaults).slice(0, MAX_FALLBACK_ATTEMPTS);

  if (customId) {
    try {
      return await uploadImageToImgur(asset, customId);
    } catch (err) {
      if (!(err instanceof ImgurUploadError)) {
        throw err;
      }
      if (err.kind === 'invalid_client_id' || err.kind === 'other') {
        throw err;
      }
      if (err.kind === 'ip_or_edge_blocked') {
        await delay(EDGE_BLOCK_RETRY_DELAY_MS);
        return uploadImageToImgur(asset, customId);
      }
      if (err.kind === 'rate_limited') {
        if (candidates.length === 0) {
          throw err;
        }
        console.warn('[ImgurUpload] 自定义 Client-ID 频率受限，尝试回退到默认 Client-ID');
      }
    }
  }

  if (candidates.length === 0) {
    throw new Error('请先配置 Imgur Client-ID');
  }

  let edgeBlockRetries = 0;
  let lastError: Error | null = null;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidateId = candidates[i];
    try {
      return await uploadImageToImgur(asset, candidateId);
    } catch (err) {
      if (!(err instanceof ImgurUploadError)) {
        throw err;
      }

      if (err.kind === 'ip_or_edge_blocked') {
        if (edgeBlockRetries < 1) {
          edgeBlockRetries += 1;
          await delay(EDGE_BLOCK_RETRY_DELAY_MS);
          i -= 1;
          continue;
        }
        throw err;
      }

      if (err.kind === 'rate_limited' || err.kind === 'invalid_client_id') {
        clientIdCooldownUntil.set(
          candidateId,
          err.cooldownUntilMs ?? Date.now() + DEFAULT_RATE_LIMIT_COOLDOWN_MS,
        );
        lastError = err;
        console.warn(
          `[ImgurUpload] Client-ID ${candidateId.slice(0, 4)}*** 不可用，尝试切换下一个:`,
          err.message,
        );
        if (i < candidates.length - 1) {
          await delay(RATE_LIMIT_SWITCH_DELAY_MS);
        }
        continue;
      }

      throw err;
    }
  }

  throw new Error(
    lastError
      ? `默认 Imgur 额度暂不可用（${lastError.message}），请稍后再试或配置个人 Client-ID`
      : '默认 Imgur 额度暂不可用，请稍后再试或配置个人 Client-ID',
  );
}
