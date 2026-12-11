import * as Device from 'expo-device';
import * as Hinge from 'expo-hinge';
import { Platform, useWindowDimensions } from 'react-native';

const IPHONE_DUO_MODEL_IDS = new Set(['iPhone19,4']);

function detectIsDuo(): boolean {
  if (Platform.OS !== 'ios') {
    return false;
  }

  if (Hinge.isAvailable()) {
    const hinge = Hinge.getHinge();
    // Standard iPhones report { angle: 0, status: 'unknown' }; foldable iPhone Duo reports
    // 'closed' | 'partiallyOpen' | 'fullyOpen'.
    if (hinge !== null && hinge.status !== 'unknown') {
      return true;
    }
  }

  if (Device.modelId && IPHONE_DUO_MODEL_IDS.has(Device.modelId)) {
    return true;
  }

  if (Device.modelName && Device.modelName.toLowerCase().includes('iphone duo')) {
    return true;
  }

  if (!Device.isDevice && Device.deviceName && Device.deviceName.toLowerCase().includes('duo')) {
    return true;
  }

  return false;
}

export function useDuo() {
  return {
    isDuo: detectIsDuo(),
  };
}

const DUO_SPLIT_MIN_WIDTH = 700;

export function useDuoSplitLayout() {
  const isDuo = detectIsDuo();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  // 遵循 expo-hinge 建议：布局切换以窗口尺寸为准；仅在展开横屏态进入双栏分屏，
  // 展开竖屏态（如 669×951）与折叠态保持单列导航栈。
  const isSplitMode = isDuo && isLandscape && width >= DUO_SPLIT_MIN_WIDTH;

  return {
    isDuo,
    isLandscape,
    isSplitMode,
    width,
    height,
  };
}
