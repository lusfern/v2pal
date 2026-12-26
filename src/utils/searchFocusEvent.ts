export type SearchFocusListener = (requestId: number) => boolean | void;

export const SEARCH_BAR_PLACEHOLDER = '搜索主题、帖子 ID 或节点';

const listeners = new Set<SearchFocusListener>();
const PENDING_REQUEST_TTL_MS = 2_500;
let latestRequestId = 0;
let consumedRequestId = 0;
let latestRequestAt = 0;

/**
 * `react-native-screens` only enables `UISearchTab.automaticallyActivatesSearch`
 * when `RNS_UITAB_API_ENABLED` (`@available(iOS 26.1, *)`) is true.
 */
export function supportsNativeSearchTabAutoFocus(
  os: string,
  version?: string | number,
): boolean {
  if (os !== 'ios') return false;
  const raw = String(version ?? '').trim();
  if (!raw) return false;
  const [majorPart, minorPart = '0'] = raw.split('.');
  const major = Number.parseInt(majorPart, 10);
  const minor = Number.parseInt(minorPart, 10);
  if (!Number.isFinite(major)) return false;
  if (major > 26) return true;
  if (major < 26) return false;
  return Number.isFinite(minor) && minor >= 1;
}

/**
 * Android and iOS < 26.1 do not natively auto-focus `UISearchBar` when tapping the
 * `role="search"` tab (iOS 26.1+ handles this via system `UISearchTab`).
 */
export function shouldManualFocusSearchBar(
  os: string,
  version?: string | number,
): boolean {
  if (os === 'android') return true;
  if (os === 'ios') {
    return !supportsNativeSearchTabAutoFocus(os, version);
  }
  return false;
}

/**
 * Programmatic search entry (e.g. header search button via `openTabTarget('search')`):
 * Always request search focus across all platforms and navigation modes.
 * - `push` (`/tab-search` when Search tab is hidden): plain stack screen without `UISearchTab`.
 * - `navigate` (switching to visible Search tab from a header shortcut): programmatic
 *   `selectedTab` assignment on iOS 26.1+ does not trigger user-tap `UISearchTab` activation,
 *   while direct user taps on the native bottom `UISearchTab` never go through `openTabTarget`.
 */
export function shouldFocusSearchOnOpenTarget(
  _action: 'navigate' | 'push',
  os: string,
  _version?: string | number,
): boolean {
  return os === 'ios' || os === 'android';
}

/**
 * On iOS, attaching `UISearchController` (`<Stack.SearchBar>`) to a pushed stack screen
 * (`/tab-search`) causes UIKit's shared `UINavigationBar` to defer expanding the search bar
 * on subsequent pushes and blocks `becomeFirstResponder` mid-transition. Rendering a persistent
 * inline `<TextInput>` bar directly below the native header on `/tab-search` (and on iOS < 26.1,
 * where `UISearchTab` auto-activation is unavailable) keeps the search box permanently visible
 * from frame 0 on every visit while leaving the iOS 26.1+ Liquid Glass `(search)` tab untouched.
 */
export function shouldUseInlineIosSearchBar(options: {
  os: string;
  version?: string | number;
  isFallbackPushScreen: boolean;
}): boolean {
  if (options.os !== 'ios') return false;
  if (options.isFallbackPushScreen) return true;
  return !supportsNativeSearchTabAutoFocus(options.os, options.version);
}

function isRequestStillPending(requestId: number): boolean {
  if (requestId <= 0 || consumedRequestId >= requestId) {
    return false;
  }
  return Date.now() - latestRequestAt <= PENDING_REQUEST_TTL_MS;
}

export function consumePendingSearchFocusRequest(requestId: number | null): boolean {
  if (requestId === null || !isRequestStillPending(requestId)) {
    return false;
  }
  consumedRequestId = requestId;
  return true;
}

export function emitSearchFocusRequest(): void {
  latestRequestId += 1;
  latestRequestAt = Date.now();
  const currentId = latestRequestId;

  for (const listener of listeners) {
    // Listeners return `false` when mounted in the background (`!isFocused`) so a
    // newly pushed `/tab-search` screen mounting next can still claim the request.
    if (listener(currentId) !== false) {
      consumedRequestId = currentId;
    }
  }
}

export function subscribeSearchFocusRequest(listener: SearchFocusListener): () => void {
  listeners.add(listener);
  if (isRequestStillPending(latestRequestId)) {
    const currentId = latestRequestId;
    if (listener(currentId) !== false) {
      consumedRequestId = currentId;
    }
  }
  return () => {
    listeners.delete(listener);
  };
}
