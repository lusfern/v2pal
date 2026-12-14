import { router, type Href } from 'expo-router';

import type { OpenImageViewerParams } from '@/components/rich-content/types';

export interface ImageViewerSession extends OpenImageViewerParams {
  id: number;
}

let activeSession: ImageViewerSession | null = null;
let nextSessionId = 1;

function clampIndex(index: number, length: number): number {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, Math.round(index)));
}

export function openImageViewer(params: OpenImageViewerParams): void {
  if (params.uris.length === 0) return;

  activeSession = {
    id: nextSessionId++,
    uris: [...params.uris],
    initialIndex: clampIndex(params.initialIndex, params.uris.length),
    knownSizes: { ...params.knownSizes },
    onMeasureImage: params.onMeasureImage,
  };

  router.push('/image-viewer' as Href);
}

export function getActiveImageViewerSession(): ImageViewerSession | null {
  return activeSession;
}

export function clearImageViewerSession(id: number): void {
  if (activeSession?.id === id) {
    activeSession = null;
  }
}
