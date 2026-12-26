import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface V2PalStoreProductNativeModule {
  presentStoreProduct(appId: string): Promise<boolean>;
}

const nativeModule =
  Platform.OS === 'ios'
    ? requireOptionalNativeModule<V2PalStoreProductNativeModule>('V2PalStoreProduct')
    : null;

export function isStoreProductNativeAvailable(): boolean {
  return nativeModule !== null;
}

export async function presentStoreProductNative(appId: string): Promise<boolean> {
  if (!nativeModule) {
    return false;
  }
  try {
    return Boolean(await nativeModule.presentStoreProduct(appId));
  } catch (err) {
    if (__DEV__) {
      console.warn('[V2PalStoreProduct] Failed to present in-app App Store sheet:', err);
    }
    return false;
  }
}
