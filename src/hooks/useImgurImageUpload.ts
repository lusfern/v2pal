import * as Haptics from 'expo-haptics';
import type * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Keyboard, Platform } from 'react-native';

import { isPhotoEditorAvailable, openPhotoEditor } from '@/components/PhotoEditorModal';
import { pickImageForUpload, uploadImageWithFallback } from '@/services/imgurUpload';
import { getDefaultImgurClientIds, useImgurConfig } from '@/store/ImgurProvider';
import { toastError, toastSuccess } from '@/utils/toast';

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

const IOS_PICKER_DISMISS_DELAY_MS = 420;

function waitForIosPickerDismissal(): Promise<void> {
  if (Platform.OS !== 'ios') return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, IOS_PICKER_DISMISS_DELAY_MS));
}

interface UseImgurImageUploadOptions {
  onUploaded: (image: UploadedImageItem) => void;
}

export function useImgurImageUpload({ onUploaded }: UseImgurImageUploadOptions) {
  const { clientId, isConfigured } = useImgurConfig();
  const [isUploading, setIsUploading] = useState(false);
  const uploadingRef = useRef(false);

  const pickAndUpload = useCallback(async () => {
    if (uploadingRef.current) return;

    void Haptics.selectionAsync();

    if (!isConfigured) {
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
      return;
    }

    uploadingRef.current = true;
    try {
      Keyboard.dismiss();
      const asset = await pickImageForUpload();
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
      onUploaded({
        id: `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        url: imageUrl,
        previewUri: uploadAsset.uri || imageUrl,
      });
      toastSuccess('图片已上传', {
        iosIcon: 'photo.badge.checkmark',
      });
    } catch (err) {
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
  }, [clientId, isConfigured, onUploaded]);

  return {
    isUploading,
    isConfigured,
    pickAndUpload,
  };
}
