import { router, type Href } from 'expo-router';

import type { UploadedImageRecord } from '@/store/UploadedImagesProvider';
import { toastError } from '@/utils/toast';

const PICKER_MOUNT_TIMEOUT_MS = 2500;

export interface ActiveUploadedImagePickerRequest {
  id: number;
  excludedUrls: string[];
  mounted: boolean;
  mountTimer: ReturnType<typeof setTimeout> | null;
  resolve: (result: UploadedImageRecord[] | null) => void;
}

let nextRequestId = 1;
let activeRequest: ActiveUploadedImagePickerRequest | null = null;

function finalizeActiveRequest(result: UploadedImageRecord[] | null) {
  const current = activeRequest;
  if (!current) return;
  if (current.mountTimer) {
    clearTimeout(current.mountTimer);
    current.mountTimer = null;
  }
  activeRequest = null;
  current.resolve(result);
}

export function openUploadedImagePicker(options?: {
  excludedUrls?: readonly string[];
}): Promise<UploadedImageRecord[] | null> {
  if (activeRequest) {
    finalizeActiveRequest(null);
  }

  const id = nextRequestId++;
  const excludedUrls = options?.excludedUrls ? [...options.excludedUrls] : [];

  return new Promise((resolve) => {
    const mountTimer = setTimeout(() => {
      if (activeRequest && activeRequest.id === id && !activeRequest.mounted) {
        console.warn('[UploadedImagePicker] Picker screen failed to mount in time');
        toastError('图库未能打开', '请重试');
        finalizeActiveRequest(null);
      }
    }, PICKER_MOUNT_TIMEOUT_MS);

    activeRequest = {
      id,
      excludedUrls,
      mounted: false,
      mountTimer,
      resolve,
    };

    try {
      router.push('/uploaded-image-picker' as Href);
    } catch (err) {
      console.warn('[UploadedImagePicker] Failed to navigate to picker:', err);
      finalizeActiveRequest(null);
    }
  });
}

export function claimActiveUploadedImagePickerRequest(): {
  id: number;
  excludedUrls: string[];
} | null {
  if (!activeRequest) return null;
  activeRequest.mounted = true;
  if (activeRequest.mountTimer) {
    clearTimeout(activeRequest.mountTimer);
    activeRequest.mountTimer = null;
  }
  return { id: activeRequest.id, excludedUrls: activeRequest.excludedUrls };
}

export function settleUploadedImagePickerRequest(
  id: number,
  result: UploadedImageRecord[] | null,
): void {
  if (activeRequest && activeRequest.id === id) {
    finalizeActiveRequest(result);
  }
}
