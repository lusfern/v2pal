import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';

import { pickImageForUpload, uploadImageToImgur } from '@/services/imgurUpload';
import { useImgurConfig } from '@/store/ImgurProvider';
import { toastError, toastSuccess } from '@/utils/toast';

interface UseImgurImageUploadOptions {
  onUploaded: (imageUrl: string) => void;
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
      const asset = await pickImageForUpload();
      if (!asset) return;

      setIsUploading(true);
      const imageUrl = await uploadImageToImgur(asset, clientId);
      onUploaded(imageUrl);
      toastSuccess('图片已上传', {
        iosIcon: 'photo.badge.checkmark',
      });
    } catch (err) {
      toastError(
        '上传图片失败',
        err instanceof Error ? err.message : '请检查网络或 Client-ID 配置',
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
