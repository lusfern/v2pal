import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

export type Group =
  | 'appearance'
  | 'tabs'
  | 'history'
  | 'nodes'
  | 'draft'
  | 'search'
  | 'font'
  | 'imgur'
  | 'uploadedImages'
  | 'token';
const listeners = new Set<() => void>();
const versions = new Map<Group, number>();
const subscribe = (listener: () => void) => {
  if (Platform.OS === 'ios') listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function useCloudRevision(group: Group) {
  return useSyncExternalStore(
    subscribe,
    () => versions.get(group) ?? 0,
    () => 0,
  );
}
export function refreshGroups(groups: Set<Group>) {
  for (const group of groups) versions.set(group, (versions.get(group) ?? 0) + 1);
  if (groups.size) listeners.forEach((listener) => listener());
}

// Only the iOS sync controller subscribes. Native imports stay outside shared storage.
export const cloudEvents: {
  write?: (
    pairs: [string, string][],
    removedKeys?: number | string | readonly string[],
  ) => Promise<void> | undefined;
  writeImgur?: (value: string) => Promise<void>;
  reset?: () => Promise<void>;
} = {};
