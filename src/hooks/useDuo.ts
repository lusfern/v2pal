import * as Device from 'expo-device';
import * as Hinge from 'expo-hinge';
import { Platform } from 'react-native';

const IPHONE_DUO_MODEL_IDS = new Set(['iPhone19,4']);

function detectIsDuo(): boolean {
  if (Platform.OS !== 'ios' || Platform.isPad) {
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

let cachedIsDuo: boolean | null = null;
const DUO_TRUE = { isDuo: true } as const;
const DUO_FALSE = { isDuo: false } as const;

export function useDuo() {
  if (cachedIsDuo === null) {
    cachedIsDuo = detectIsDuo();
  }
  return cachedIsDuo ? DUO_TRUE : DUO_FALSE;
}
