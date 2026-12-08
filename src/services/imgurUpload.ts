import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

const IMGUR_UPLOAD_ENDPOINT = 'https://api.imgur.com/3/image';
const UPLOAD_TIMEOUT_MS = 30_000;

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

function extractImgurErrorMessage(payload: ImgurUploadResponse | null, status: number): string {
  if (status === 401 || status === 403) {
    return 'Imgur Client-ID 无效或无权限，请检查配置';
  }
  if (status === 429) {
    return 'Imgur 上传频率受限，请稍后再试';
  }
  const rawError = payload?.data?.error;
  if (typeof rawError === 'string' && rawError.trim()) {
    return rawError.trim();
  }
  if (rawError && typeof rawError === 'object' && typeof rawError.message === 'string') {
    return rawError.message;
  }
  return `图片上传失败（HTTP ${status}）`;
}

export async function pickImageForUpload(): Promise<ImagePicker.ImagePickerAsset | null> {
  const result = await ImagePicker.launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false,
    quality: 0.9,
    preferredAssetRepresentationMode:
      ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
  });

  if (result.canceled || !result.assets?.length) {
    return null;
  }

  return result.assets[0];
}

export async function uploadImageToImgur(
  asset: ImagePicker.ImagePickerAsset,
  clientId: string,
): Promise<string> {
  const trimmedClientId = clientId.trim();
  if (!trimmedClientId) {
    throw new Error('请先配置 Imgur Client-ID');
  }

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
    formData.append('image', {
      uri: asset.uri,
      name: fileName,
      type: mimeType,
    } as unknown as Blob);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS);

  try {
    const response = await fetch(IMGUR_UPLOAD_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Client-ID ${trimmedClientId}`,
        Accept: 'application/json',
      },
      body: formData,
      signal: controller.signal,
    });

    let payload: ImgurUploadResponse | null = null;
    try {
      payload = (await response.json()) as ImgurUploadResponse;
    } catch {
      payload = null;
    }

    if (!response.ok || !payload?.success || !payload.data?.link) {
      throw new Error(extractImgurErrorMessage(payload, response.status));
    }

    return payload.data.link.replace(/^http:\/\//i, 'https://');
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('上传超时，请检查网络后重试');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
}
