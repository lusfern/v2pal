import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

interface TokenScannerNativeModule {
  isSupported(): boolean;
  scanToken(): Promise<string | null>;
}

const nativeModule =
  Platform.OS === 'ios'
    ? requireOptionalNativeModule<TokenScannerNativeModule>('TokenScanner')
    : null;

export function isTokenScannerAvailable(): boolean {
  if (!nativeModule) return false;
  try {
    return nativeModule.isSupported();
  } catch {
    return false;
  }
}

export async function scanTokenWithCamera(): Promise<string | null> {
  if (!nativeModule) {
    throw new Error('当前设备暂不支持相机文字识别，请手动粘贴 Token');
  }
  return nativeModule.scanToken();
}
