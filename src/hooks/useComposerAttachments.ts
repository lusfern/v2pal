import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  composeContentWithAttachments,
  type UploadedImageItem,
  useImgurImageUpload,
} from '@/hooks/useImgurImageUpload';

export interface UseComposerAttachmentsOptions {
  initialImages?: readonly UploadedImageItem[];
  onAfterUpload?: (image: UploadedImageItem) => void;
  onBeforeRemove?: (image: UploadedImageItem) => void;
  allowPickFromGallery?: boolean;
}

export function useComposerAttachments({
  initialImages,
  onAfterUpload,
  onBeforeRemove,
  allowPickFromGallery = true,
}: UseComposerAttachmentsOptions = {}) {
  const [images, setImages] = useState<UploadedImageItem[]>(() =>
    initialImages ? [...initialImages] : [],
  );

  const imagesRef = useRef(images);
  const onAfterUploadRef = useRef(onAfterUpload);
  const onBeforeRemoveRef = useRef(onBeforeRemove);

  useEffect(() => {
    imagesRef.current = images;
  }, [images]);

  useEffect(() => {
    onAfterUploadRef.current = onAfterUpload;
    onBeforeRemoveRef.current = onBeforeRemove;
  }, [onAfterUpload, onBeforeRemove]);

  const handleUploaded = useCallback((image: UploadedImageItem) => {
    setImages((prev) => (prev.some((item) => item.url === image.url) ? prev : [...prev, image]));
    onAfterUploadRef.current?.(image);
  }, []);

  const removeImage = useCallback((id: string) => {
    const target = imagesRef.current.find((item) => item.id === id);
    if (target) {
      onBeforeRemoveRef.current?.(target);
    }
    setImages((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearImages = useCallback(() => {
    setImages([]);
  }, []);

  const existingUrls = useMemo(() => images.map((item) => item.url), [images]);

  const { isUploading, pickAndUpload } = useImgurImageUpload({
    onUploaded: handleUploaded,
    allowPickFromGallery,
    existingUrls,
  });

  const composePayload = useCallback(
    (text: string, syntax: 'default' | 'markdown' = 'default') =>
      composeContentWithAttachments(text, images, syntax),
    [images],
  );

  return {
    images,
    setImages,
    existingUrls,
    isUploading,
    pickAndUpload,
    removeImage,
    clearImages,
    composePayload,
  };
}
