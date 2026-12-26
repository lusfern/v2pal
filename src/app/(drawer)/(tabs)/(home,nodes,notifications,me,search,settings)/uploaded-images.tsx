import { Stack } from 'expo-router';
import React from 'react';

import { SafeScreen } from '@/components/SafeScreen';
import { UploadedImageGallery } from '@/components/UploadedImageGallery';

export default function UploadedImagesScreen() {
  return (
    <SafeScreen>
      <Stack.Screen options={{ title: '已上传图库' }} />
      <UploadedImageGallery mode="manage" />
    </SafeScreen>
  );
}
