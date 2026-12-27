import type {
  EditorIconsOverride,
  MediaEditorStrings,
} from '@dahab-tech/react-native-media-editor';
import type {
  PhotoEditor,
  PhotoExportResult,
  PhotoToolId,
} from '@dahab-tech/react-native-media-editor/photoEditor';
import Ionicons from '@react-native-vector-icons/ionicons';
import { requireOptionalNativeModule } from 'expo';
import { router } from 'expo-router';
import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { useAppTheme } from '@/theme/ThemeProvider';
import { toastError } from '@/utils/toast';

type PhotoEditorComponent = typeof PhotoEditor;
type IoniconName = React.ComponentProps<typeof Ionicons>['name'];

// PascalCase required so React Compiler does not lower-case the JSX tag into a string literal.
let CachedPhotoEditor: PhotoEditorComponent | null | undefined;

export function isPhotoEditorAvailable(): boolean {
  if (Platform.OS === 'web') return false;
  try {
    return requireOptionalNativeModule('MediaEditor') != null;
  } catch {
    return false;
  }
}

function getPhotoEditorComponent(): PhotoEditorComponent | null {
  if (CachedPhotoEditor !== undefined) {
    return CachedPhotoEditor;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('@dahab-tech/react-native-media-editor/photoEditor') as {
      PhotoEditor?: PhotoEditorComponent;
    };
    CachedPhotoEditor = typeof mod?.PhotoEditor === 'function' ? mod.PhotoEditor : null;
  } catch (err) {
    console.warn('[PhotoEditor] Failed to load module:', err);
    CachedPhotoEditor = null;
  }
  return CachedPhotoEditor;
}

function resolvePhotoEditor(): PhotoEditorComponent | null {
  return isPhotoEditorAvailable() ? getPhotoEditorComponent() : null;
}

function renderIonicon(name: IoniconName) {
  return function EditorIonicon({ size, color }: { size: number; color: string }) {
    return <Ionicons name={name} size={size} color={color} />;
  };
}

function renderAlignIcon(align: 'left' | 'center' | 'right') {
  const alignItems = align === 'left' ? 'flex-start' : align === 'center' ? 'center' : 'flex-end';

  return function EditorAlignIcon({ size, color }: { size: number; color: string }) {
    const barHeight = Math.max(1.5, Math.round(size * 0.1));
    const fullWidth = Math.round(size * 0.72);
    const midWidth = Math.round(size * 0.48);

    return (
      <View
        style={[
          styles.alignIconBox,
          {
            width: size,
            height: size,
            alignItems,
          },
        ]}
      >
        <View
          style={{ width: fullWidth, height: barHeight, backgroundColor: color, borderRadius: 1 }}
        />
        <View
          style={{ width: midWidth, height: barHeight, backgroundColor: color, borderRadius: 1 }}
        />
        <View
          style={{ width: fullWidth, height: barHeight, backgroundColor: color, borderRadius: 1 }}
        />
      </View>
    );
  };
}

const PHOTO_EDITOR_TOOLS: readonly PhotoToolId[] = ['crop', 'mosaic', 'draw', 'text', 'stickers'];

export const PHOTO_EDITOR_DRAW_COLORS = [
  '#FF3B30',
  '#FF9500',
  '#FFCC00',
  '#34C759',
  '#00C7BE',
  '#4F8EF7',
  '#AF52DE',
  '#000000',
  '#FFFFFF',
] as const;

const PHOTO_EDITOR_ICONS: EditorIconsOverride = {
  close: renderIonicon('close'),
  check: renderIonicon('checkmark'),
  crop: renderIonicon('crop'),
  rotate: renderIonicon('reload-outline'),
  flip: renderIonicon('swap-horizontal'),
  adjust: renderIonicon('options-outline'),
  effects: renderIonicon('color-wand-outline'),
  text: renderIonicon('text-outline'),
  stickers: renderIonicon('happy-outline'),
  mosaic: renderIonicon('grid-outline'),
  draw: renderIonicon('brush-outline'),
  focus: renderIonicon('aperture-outline'),
  trash: renderIonicon('trash-outline'),
  reset: renderIonicon('refresh'),
  play: renderIonicon('play'),
  pause: renderIonicon('pause'),
  trim: renderIonicon('cut-outline'),
  cover: renderIonicon('image-outline'),
  add: renderIonicon('add'),
  bold: ({ size, color }) => (
    <Text
      style={{
        color,
        fontSize: Math.round(size * 0.8),
        fontWeight: '800',
        lineHeight: size,
      }}
    >
      B
    </Text>
  ),
  italic: ({ size, color }) => (
    <Text
      style={{
        color,
        fontSize: Math.round(size * 0.8),
        fontWeight: '600',
        fontStyle: 'italic',
        lineHeight: size,
      }}
    >
      I
    </Text>
  ),
  undo: renderIonicon('arrow-undo-outline'),
  redo: renderIonicon('arrow-redo-outline'),
  duplicate: renderIonicon('copy-outline'),
  bringForward: renderIonicon('arrow-up-outline'),
  sendBackward: renderIonicon('arrow-down-outline'),
  alignLeft: renderAlignIcon('left'),
  alignCenter: renderAlignIcon('center'),
  alignRight: renderAlignIcon('right'),
  backgroundFill: renderIonicon('color-fill-outline'),
  font: renderIonicon('text'),
  chevronForward: renderIonicon('chevron-forward'),
  ai: renderIonicon('sparkles-outline'),
};

const PHOTO_EDITOR_ZH_STRINGS: Partial<MediaEditorStrings> = {
  cancel: '取消',
  done: '完成',
  add: '添加',
  update: '更新',
  export: '完成',
  editPhoto: '编辑图片',
  filters: '滤镜',
  effects: '效果',
  adjust: '调节',
  text: '文字',
  stickers: '贴纸',
  mosaic: '马赛克',
  draw: '涂鸦',
  brushPen: '画笔',
  brushMarker: '马克笔',
  brushNeon: '霓虹',
  brushMosaic: '马赛克',
  brushEraser: '橡皮擦',
  drawSize: '粗细',
  clearDrawing: '清除涂鸦',
  clearMosaic: '清除马赛克',
  focus: '虚化',
  focusOff: '关闭',
  focusRadial: '径向',
  focusLinear: '线性',
  focusIntensity: '强度',
  focusHint: '选择虚化模式以突出主体',
  crop: '裁剪',
  rotate: '旋转',
  straighten: '拉直',
  flip: '翻转',
  reset: '重置',
  resetAll: '全部重置',
  apply: '应用',
  brightness: '亮度',
  contrast: '对比度',
  saturation: '饱和度',
  adjExposure: '曝光',
  adjHighlights: '高光',
  adjShadows: '阴影',
  adjWhites: '白色色阶',
  adjBlacks: '黑色色阶',
  adjTemperature: '色温',
  adjTint: '色调',
  adjVibrance: '自然饱和度',
  adjHue: '色相',
  adjSharpness: '锐化',
  adjVignette: '暗角',
  adjGrain: '颗粒',
  addText: '添加文字',
  typeHere: '输入文字...',
  textFocusHint: '再次点击文字进入编辑',
  textFocusOpen: '编辑文字',
  paintTargetText: '文字',
  paintTargetBackground: '背景',
  remove: '删除',
  duplicate: '复制',
  bringForward: '上移一层',
  sendBackward: '下移一层',
  original: '原图',
  free: '自由',
  bold: '粗体',
  italic: '斜体',
  customColor: '自定义颜色',
  textAlignment: '对齐',
  textAlignLeft: '左对齐',
  textAlignCenter: '居中',
  textAlignRight: '右对齐',
  textBackground: '文字背景',
  textBackgroundOn: '开启',
  textBackgroundOff: '关闭',
  textFont: '字体',
  hidePanel: '收起面板',
  showPanel: '展开面板',
  filterIntensity: '滤镜强度',
  filterPackFilm: '胶片',
  filterPackVintage: '复古',
  filterPackBW: '黑白',
  filterPackWarm: '暖调',
  filterPackCool: '冷调',
  filterPackCinematic: '电影',
  filterPackVivid: '鲜明',
  filterPackPastel: '柔和',
  overlays: '叠加',
  overlayIntensity: '叠加强度',
  overlayPackLight: '光效',
  overlayPackMood: '氛围',
  stickerPackSmileys: '表情',
  stickerPackHearts: '爱心',
  stickerPackHands: '手势',
  stickerPackAnimals: '动物',
  stickerPackFood: '美食',
  stickerPackNature: '自然',
  stickerPackCelebration: '庆祝',
  stickerPackSymbols: '符号',
  loading: '加载中...',
  processing: '处理中...',
  undo: '撤销',
  redo: '重做',
  photoLoadError: '图片加载失败',
};

const EDITOR_MOUNT_TIMEOUT_MS = 2500;

export interface ActivePhotoEditRequest {
  id: number;
  uri: string;
  mounted: boolean;
  mountTimer: ReturnType<typeof setTimeout> | null;
  resolve: (result: PhotoExportResult | null) => void;
}

let nextRequestId = 1;
let activeRequest: ActivePhotoEditRequest | null = null;

function finalizeActiveRequest(result: PhotoExportResult | null) {
  const current = activeRequest;
  if (!current) return;
  if (current.mountTimer) {
    clearTimeout(current.mountTimer);
    current.mountTimer = null;
  }
  activeRequest = null;
  current.resolve(result);
}

export function openPhotoEditor(uri: string): Promise<PhotoExportResult | null> {
  if (!resolvePhotoEditor()) {
    return Promise.resolve(null);
  }

  if (activeRequest) {
    finalizeActiveRequest(null);
  }

  const id = nextRequestId++;

  return new Promise((resolve) => {
    const mountTimer = setTimeout(() => {
      if (activeRequest && activeRequest.id === id && !activeRequest.mounted) {
        console.warn('[PhotoEditor] Editor screen failed to mount in time');
        toastError('图片编辑器未能打开', '请重试');
        finalizeActiveRequest(null);
      }
    }, EDITOR_MOUNT_TIMEOUT_MS);

    activeRequest = {
      id,
      uri,
      mounted: false,
      mountTimer,
      resolve,
    };

    try {
      router.push('/photo-editor');
    } catch (err) {
      console.warn('[PhotoEditor] Failed to navigate to editor:', err);
      finalizeActiveRequest(null);
    }
  });
}

export function claimActivePhotoEditRequest(): { id: number; uri: string } | null {
  if (!activeRequest) return null;
  resolvePhotoEditor();
  activeRequest.mounted = true;
  if (activeRequest.mountTimer) {
    clearTimeout(activeRequest.mountTimer);
    activeRequest.mountTimer = null;
  }
  return { id: activeRequest.id, uri: activeRequest.uri };
}

export function settlePhotoEditRequest(id: number, result: PhotoExportResult | null): void {
  if (activeRequest && activeRequest.id === id) {
    finalizeActiveRequest(result);
  }
}

interface PhotoEditorViewProps {
  uri: string;
  onCancel: () => void;
  onExport: (result: PhotoExportResult) => void;
  onError: (err: Error) => void;
}

export function PhotoEditorView({ uri, onCancel, onExport, onError }: PhotoEditorViewProps) {
  const { colors } = useAppTheme();

  if (!CachedPhotoEditor) {
    return null;
  }

  return (
    <CachedPhotoEditor
      source={uri}
      colorScheme={colors.isDark ? 'dark' : 'light'}
      theme={{
        colors: {
          accent: colors.brand,
          onAccent: '#FFFFFF',
          danger: colors.alert,
        },
      }}
      locale="zh-Hans"
      direction="ltr"
      strings={PHOTO_EDITOR_ZH_STRINGS}
      icons={PHOTO_EDITOR_ICONS}
      tools={PHOTO_EDITOR_TOOLS}
      drawColors={PHOTO_EDITOR_DRAW_COLORS}
      exportOptions={{
        format: 'jpeg',
        quality: 85,
        maxDimension: 2048,
      }}
      onCancel={onCancel}
      onExport={onExport}
      onError={onError}
    />
  );
}

const styles = StyleSheet.create({
  alignIconBox: {
    justifyContent: 'center',
    gap: 2.5,
  },
});
