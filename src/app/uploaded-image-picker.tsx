import { router, Stack } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';

import { SafeScreen } from '@/components/SafeScreen';
import { UploadedImageGallery } from '@/components/UploadedImageGallery';
import type { UploadedImageRecord } from '@/store/UploadedImagesProvider';
import {
  claimActiveUploadedImagePickerRequest,
  settleUploadedImagePickerRequest,
} from '@/utils/uploadedImagePickerSession';

export default function UploadedImagePickerScreen() {
  const [request] = useState(() => claimActiveUploadedImagePickerRequest());
  const settledRef = useRef(false);

  const finish = useCallback(
    (result: UploadedImageRecord[] | null, shouldGoBack: boolean) => {
      if (settledRef.current) return;
      settledRef.current = true;
      if (request) {
        settleUploadedImagePickerRequest(request.id, result);
      }
      if (shouldGoBack && router.canGoBack()) {
        router.back();
      }
    },
    [request],
  );

  useEffect(() => {
    if (!request) {
      finish(null, true);
      return;
    }
    return () => {
      finish(null, false);
    };
  }, [finish, request]);

  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '已上传图库' }} />
      {request ? (
        <UploadedImageGallery
          mode="pick"
          excludedUrls={request.excludedUrls}
          onConfirm={(records) => finish(records, true)}
          onCancel={() => finish(null, true)}
        />
      ) : null}
    </SafeScreen>
  );
}
