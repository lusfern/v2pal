import * as Haptics from '@/utils/haptics';
import { Image } from 'expo-image';
import type * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Keyboard, Linking, Platform } from 'react-native';

import { isPhotoEditorAvailable, openPhotoEditor } from '@/components/PhotoEditorModal';
import {
  CameraPermissionDeniedError,
  pickImageForUpload,
  uploadImageWithFallback,
  type ImageUploadSource,
} from '@/services/imgurUpload';
import { getDefaultImgurClientIds, useImgurConfig } from '@/store/ImgurProvider';
import { useUploadedImages } from '@/store/UploadedImagesProvider';
import { showActionMenu } from '@/utils/moderationActions';
import { toastError, toastSuccess } from '@/utils/toast';
import { openUploadedImagePicker } from '@/utils/uploadedImagePickerSession';

async function seedUploadedImageDiskCache(
  localUri: string | undefined,
  imageUrl: string,
): Promise<void> {
  const trimmedLocal = localUri?.trim();
  const normalizedLocalUri = trimmedLocal
    ? trimmedLocal.startsWith('/')
      ? `file://${trimmedLocal}`
      : trimmedLocal
    : '';

  if (
    Platform.OS !== 'web' &&
    normalizedLocalUri &&
    typeof Image.writeToCacheAsync === 'function'
  ) {
    try {
      await Image.writeToCacheAsync(normalizedLocalUri, imageUrl);
      return;
    } catch {
      // Fall back to disk prefetch below if direct cache seeding fails
    }
  }

  try {
    await Image.prefetch([imageUrl], { cachePolicy: 'disk' });
  } catch {
    // Ignore prefetch failure
  }
}

function isGifAsset(asset: ImagePicker.ImagePickerAsset): boolean {
  if (asset.mimeType?.toLowerCase() === 'image/gif') {
    return true;
  }
  const source = asset.fileName || asset.uri || '';
  return /\.gif($|\?)/i.test(source);
}

function replaceFileExtension(fileName: string | null | undefined, ext: string): string {
  const trimmed = fileName?.trim();
  if (!trimmed) {
    return `upload.${ext}`;
  }
  if (/\.[^./\\]+$/.test(trimmed)) {
    return trimmed.replace(/\.[^./\\]+$/, `.${ext}`);
  }
  return `${trimmed}.${ext}`;
}

export interface UploadedImageItem {
  id: string;
  url: string;
  previewUri: string;
}

export interface TextSelection {
  start: number;
  end: number;
}

export function formatUploadedImageSnippet(
  url: string,
  syntax: 'default' | 'markdown' = 'default',
): string {
  const cleanUrl = url.trim();
  return syntax === 'markdown' ? `![](${cleanUrl})` : cleanUrl;
}

export function insertImageAtSelection(
  text: string,
  selection: TextSelection | null,
  snippet: string,
): { nextText: string; nextCursor: number } {
  const rawStart = selection ? selection.start : text.length;
  const rawEnd = selection ? selection.end : text.length;
  const clampedStart = Math.max(0, Math.min(text.length, rawStart));
  const clampedEnd = Math.max(0, Math.min(text.length, rawEnd));
  const start = Math.min(clampedStart, clampedEnd);
  const end = Math.max(clampedStart, clampedEnd);

  const before = text.slice(0, start);
  const after = text.slice(end);
  const prefix = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
  const suffix = after.length > 0 && !after.startsWith('\n') ? '\n' : '';

  const nextText = `${before}${prefix}${snippet}${suffix}${after}`;
  const nextCursor = before.length + prefix.length + snippet.length;
  return { nextText, nextCursor };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function removeUploadedImageFromContent(text: string, url: string): string {
  const cleanUrl = url.trim();
  if (!cleanUrl || !text) return text;
  const escaped = escapeRegExp(cleanUrl);
  const token = `(?:!\\[[^\\]]*\\]\\(${escaped}\\)|${escaped})`;
  let next = text.replace(new RegExp(`\\n[ \\t]*${token}[ \\t]*(?=\\n|$)`, 'g'), '');
  next = next.replace(new RegExp(`^[ \\t]*${token}[ \\t]*\\n?`, 'g'), '');
  next = next.replace(new RegExp(token, 'g'), '');
  return next;
}

export function composeContentWithAttachments(
  text: string,
  images: readonly Pick<UploadedImageItem, 'url'>[],
  syntax: 'default' | 'markdown' = 'default',
): string {
  const seen = new Set<string>();
  const pendingSnippets: string[] = [];

  for (const item of images) {
    const cleanUrl = item.url.trim();
    if (!cleanUrl || seen.has(cleanUrl)) continue;
    seen.add(cleanUrl);
    if (text.includes(cleanUrl)) continue;
    pendingSnippets.push(formatUploadedImageSnippet(cleanUrl, syntax));
  }

  if (pendingSnippets.length === 0) {
    return text;
  }

  const joined = pendingSnippets.join(syntax === 'markdown' ? '\n\n' : '\n');
  if (text.trim().length === 0) {
    return joined;
  }
  return `${text.trimEnd()}\n\n${joined}`;
}

export function stripDamagedInlineImageToken(
  prevText: string,
  nextText: string,
  urls: readonly string[],
): { text: string; cursor: number } | null {
  if (urls.length === 0 || nextText.length >= prevText.length || prevText === nextText) {
    return null;
  }

  let prefixLen = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefixLen < minLen && prevText[prefixLen] === nextText[prefixLen]) {
    prefixLen += 1;
  }

  let suffixLen = 0;
  const maxSuffix = minLen - prefixLen;
  while (
    suffixLen < maxSuffix &&
    prevText[prevText.length - 1 - suffixLen] === nextText[nextText.length - 1 - suffixLen]
  ) {
    suffixLen += 1;
  }

  const delStart = prefixLen;
  const delEnd = prevText.length - suffixLen;

  let removeStart = delStart;
  let removeEnd = delEnd;
  let foundDamaged = false;

  for (const rawUrl of urls) {
    const cleanUrl = rawUrl.trim();
    if (!cleanUrl) continue;
    const escaped = escapeRegExp(cleanUrl);
    const regex = new RegExp(`!\\[[^\\]]*\\]\\(${escaped}\\)|${escaped}`, 'g');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(prevText)) !== null) {
      const mStart = match.index;
      const mEnd = mStart + match[0].length;
      const overlaps = delStart < mEnd && delEnd > mStart;
      const fullyDeleted = delStart <= mStart && delEnd >= mEnd;
      if (overlaps && !fullyDeleted) {
        foundDamaged = true;
        removeStart = Math.min(removeStart, mStart);
        removeEnd = Math.max(removeEnd, mEnd);
      }
    }
  }

  if (!foundDamaged) {
    return null;
  }

  if (removeStart > 0 && prevText[removeStart - 1] === '\n' && prevText[removeEnd] === '\n') {
    removeEnd += 1;
  } else if (removeStart === 0 && prevText[removeEnd] === '\n') {
    removeEnd += 1;
  } else if (
    removeStart > 0 &&
    prevText[removeStart - 1] === '\n' &&
    removeEnd === prevText.length
  ) {
    removeStart -= 1;
  }

  return {
    text: `${prevText.slice(0, removeStart)}${prevText.slice(removeEnd)}`,
    cursor: removeStart,
  };
}

const IOS_ACTION_SHEET_DISMISS_DELAY_MS = 120;
const IOS_PICKER_DISMISS_DELAY_MS = 420;

function waitForIosActionSheetDismissal(): Promise<void> {
  if (Platform.OS !== 'ios') return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, IOS_ACTION_SHEET_DISMISS_DELAY_MS));
}

function waitForIosPickerDismissal(): Promise<void> {
  if (Platform.OS !== 'ios') return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, IOS_PICKER_DISMISS_DELAY_MS));
}

interface UseImgurImageUploadOptions {
  onUploaded: (image: UploadedImageItem) => void;
  allowPickFromGallery?: boolean;
  existingUrls?: readonly string[];
}

export function useImgurImageUpload({
  onUploaded,
  allowPickFromGallery = true,
  existingUrls,
}: UseImgurImageUploadOptions) {
  const { clientId, isConfigured } = useImgurConfig();
  const {
    items: uploadedGalleryItems,
    recordUploadedImage,
    getPreviewUri,
  } = useUploadedImages();
  const uploadedGalleryCount = uploadedGalleryItems.length;
  const [isUploading, setIsUploading] = useState(false);
  const uploadingRef = useRef(false);

  const runPickAndUpload = useCallback(
    async (source: ImageUploadSource, fromActionSheet: boolean) => {
      if (uploadingRef.current) return;

      uploadingRef.current = true;
      try {
        Keyboard.dismiss();
        if (fromActionSheet) {
          await waitForIosActionSheetDismissal();
        }
        const asset = await pickImageForUpload(source);
        if (!asset) return;

        let uploadAsset = asset;
        if (!isGifAsset(asset) && isPhotoEditorAvailable()) {
          await waitForIosPickerDismissal();
          const edited = await openPhotoEditor(asset.uri);
          if (!edited) return;

          const ext = edited.format === 'png' ? 'png' : 'jpg';
          uploadAsset = {
            ...asset,
            uri: edited.uri,
            width: edited.width,
            height: edited.height,
            mimeType: edited.format === 'png' ? 'image/png' : 'image/jpeg',
            fileName: replaceFileExtension(asset.fileName, ext),
            fileSize: undefined,
            base64: undefined,
          };
        }

        setIsUploading(true);
        const imageUrl = await uploadImageWithFallback(uploadAsset, {
          customClientId: clientId,
          defaultClientIds: getDefaultImgurClientIds(),
        });
        recordUploadedImage({
          url: imageUrl,
          width: uploadAsset.width,
          height: uploadAsset.height,
          previewUri: uploadAsset.uri,
        });
        void seedUploadedImageDiskCache(uploadAsset.uri, imageUrl);
        onUploaded({
          id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          url: imageUrl,
          previewUri: uploadAsset.uri || imageUrl,
        });
        toastSuccess('图片已上传', {
          iosIcon: 'photo.badge.checkmark',
        });
      } catch (err) {
        if (err instanceof CameraPermissionDeniedError) {
          if (!err.canAskAgain) {
            Alert.alert('无法打开相机', '请在系统设置中允许 V2Pal 使用相机拍照上传图片。', [
              { text: '取消', style: 'cancel' },
              { text: '前往设置', onPress: () => void Linking.openSettings() },
            ]);
          } else {
            toastError('未授予相机权限', '请允许使用相机以拍照上传图片');
          }
          return;
        }
        console.warn('[ImgurUpload] Failed:', err);
        toastError(
          '上传图片失败',
          err instanceof Error ? err.message : '请检查网络或 Client-ID 配置',
          4,
        );
      } finally {
        uploadingRef.current = false;
        setIsUploading(false);
      }
    },
    [clientId, onUploaded, recordUploadedImage],
  );

  const runPickFromGallery = useCallback(
    async (fromActionSheet: boolean) => {
      if (uploadingRef.current) return;

      uploadingRef.current = true;
      try {
        Keyboard.dismiss();
        if (fromActionSheet) {
          await waitForIosActionSheetDismissal();
        }
        const picked = await openUploadedImagePicker({ excludedUrls: existingUrls });
        if (!picked || picked.length === 0) return;

        picked.forEach((record, index) => {
          onUploaded({
            id: `img_${Date.now()}_${index}_${Math.random().toString(36).slice(2, 7)}`,
            url: record.url,
            previewUri: getPreviewUri(record.url),
          });
        });
        toastSuccess(picked.length > 1 ? `已添加 ${picked.length} 张图片` : '已添加图片', {
          iosIcon: 'photo.badge.checkmark',
        });
      } catch (err) {
        console.warn('[ImgurUpload] Pick from gallery failed:', err);
        toastError('选择图片失败', err instanceof Error ? err.message : '请重试');
      } finally {
        uploadingRef.current = false;
      }
    },
    [existingUrls, getPreviewUri, onUploaded],
  );

  const promptImgurConfig = useCallback(() => {
    Alert.alert(
      '未配置 Imgur Client-ID',
      '上传图片需要你自己的 Imgur Client-ID，是否现在前往设置？',
      [
        { text: '取消', style: 'cancel' },
        {
          text: '去配置',
          onPress: () => {
            router.push('/imgur-config');
          },
        },
      ],
    );
  }, []);

  const pickAndUpload = useCallback(
    async (source?: ImageUploadSource) => {
      if (uploadingRef.current) return;

      void Haptics.selectionAsync();

      if (source) {
        if (!isConfigured) {
          promptImgurConfig();
          return;
        }
        await runPickAndUpload(source, false);
        return;
      }

      const canPickGallery = allowPickFromGallery;
      if (!isConfigured && !canPickGallery) {
        promptImgurConfig();
        return;
      }

      if (Platform.OS === 'web' && !canPickGallery) {
        await runPickAndUpload('library', false);
        return;
      }

      const options = [
        ...(Platform.OS !== 'web'
          ? [
              {
                label: '拍照',
                onPress: () => {
                  if (!isConfigured) {
                    promptImgurConfig();
                    return;
                  }
                  void runPickAndUpload('camera', true);
                },
              },
            ]
          : []),
        {
          label: '从相册选择',
          onPress: () => {
            if (!isConfigured) {
              promptImgurConfig();
              return;
            }
            void runPickAndUpload('library', true);
          },
        },
        ...(canPickGallery
          ? [
              {
                label:
                  uploadedGalleryCount > 0
                    ? `从已上传图库选择（${uploadedGalleryCount}）`
                    : '从已上传图库选择',
                onPress: () => {
                  void runPickFromGallery(true);
                },
              },
            ]
          : []),
      ];

      showActionMenu(undefined, undefined, options);
    },
    [
      allowPickFromGallery,
      isConfigured,
      promptImgurConfig,
      runPickAndUpload,
      runPickFromGallery,
      uploadedGalleryCount,
    ],
  );

  return {
    isUploading,
    isConfigured,
    pickAndUpload,
  };
}
