import type { PhotoExportResult } from '@dahab-tech/react-native-media-editor/photoEditor';
import { router } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import {
  claimActivePhotoEditRequest,
  isPhotoEditorAvailable,
  PhotoEditorView,
  settlePhotoEditRequest,
} from '@/components/PhotoEditorModal';
import { useAppTheme } from '@/theme/ThemeProvider';
import { toastError } from '@/utils/toast';

export default function PhotoEditorScreen() {
  const { colors } = useAppTheme();
  const [request] = useState(() => claimActivePhotoEditRequest());
  const settledRef = useRef(false);

  const finish = useCallback(
    (result: PhotoExportResult | null, shouldGoBack: boolean) => {
      if (settledRef.current) return;
      settledRef.current = true;
      if (request) {
        settlePhotoEditRequest(request.id, result);
      }
      if (shouldGoBack && router.canGoBack()) {
        router.back();
      }
    },
    [request],
  );

  useEffect(() => {
    if (!request || !isPhotoEditorAvailable()) {
      finish(null, true);
      return;
    }
    return () => {
      finish(null, false);
    };
  }, [finish, request]);

  if (!request || !isPhotoEditorAvailable()) {
    return <View style={[styles.container, { backgroundColor: colors.canvas }]} />;
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.canvas }]}>
      <PhotoEditorView
        uri={request.uri}
        onCancel={() => finish(null, true)}
        onExport={(result) => finish(result, true)}
        onError={(err) => {
          console.warn('[PhotoEditor] Error:', err);
          toastError('图片编辑失败', err.message || '请重试');
          finish(null, true);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
