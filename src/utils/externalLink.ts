import * as WebBrowser from 'expo-web-browser';
import { Linking, Platform } from 'react-native';

import { setActiveVideoKey } from '@/components/rich-content/link-preview/videoPlayerStore';

export type ExternalLinkMode = 'in_app' | 'external';

let runtimeExternalLinkMode: ExternalLinkMode = 'in_app';

export function setRuntimeExternalLinkMode(mode: ExternalLinkMode): void {
  runtimeExternalLinkMode = mode;
}

export function getRuntimeExternalLinkMode(): ExternalLinkMode {
  return runtimeExternalLinkMode;
}

const ALLOWED_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:']);

export function normalizeSafeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  const candidate = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  try {
    const parsed = new URL(candidate);
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function openExternalUrl(url: string): Promise<void> {
  const safeUrl = normalizeSafeExternalUrl(url);
  if (!safeUrl) return;

  // Stop any inline preview video before presenting an external/in-app browser overlay.
  setActiveVideoKey(null);

  if (runtimeExternalLinkMode === 'external') {
    try {
      await Linking.openURL(safeUrl);
      return;
    } catch {
      // Fallback to in-app browser if the system cannot handle the URL
    }
  }

  try {
    if (Platform.OS === 'android') {
      await WebBrowser.openBrowserAsync(safeUrl, { createTask: false });
    } else {
      await WebBrowser.openBrowserAsync(safeUrl);
    }
  } catch {
    // Ignore browser launch failures for malformed or cancelled requests
  }
}
