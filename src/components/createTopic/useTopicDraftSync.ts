import type React from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  type NodeOption,
  type ParsedDraft,
  parseStoredDraft,
  serializeDraft,
} from '@/components/createTopic/draftUtils';
import type { UploadedImageItem } from '@/hooks/useImgurImageUpload';
import { useCloudRevision } from '@/store/cloudEvents';
import { getScopedPrefItem, setScopedPrefItem, STORAGE_KEYS } from '@/store/storage';

const DRAFT_SAVE_DEBOUNCE_MS = 500;

interface UseTopicDraftSyncOptions {
  accountKey: string;
  hasWebSession: boolean;
  title: string;
  content: string;
  selectedNode: NodeOption | null;
  uploadedImages: readonly UploadedImageItem[];
  submittingRef: React.RefObject<boolean>;
  onApplyDraft: (parsed: ParsedDraft | null, bannerMode: 'restored' | 'synced' | null) => void;
}

export function useTopicDraftSync({
  accountKey,
  hasWebSession,
  title,
  content,
  selectedNode,
  uploadedImages,
  submittingRef,
  onApplyDraft,
}: UseTopicDraftSyncOptions) {
  const [draftBannerMode, setDraftBannerMode] = useState<'restored' | 'synced' | null>(null);

  const draftHydratedRef = useRef(false);
  const lastPersistedDraftRef = useRef('');
  const draftDebounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const skipDraftPersistRef = useRef(false);
  const latestStateRef = useRef({ title, content, selectedNode, uploadedImages });
  const onApplyDraftRef = useRef(onApplyDraft);

  const draftCloudRevision = useCloudRevision('draft');
  const latestDraftCloudRevisionRef = useRef(draftCloudRevision);
  const appliedDraftCloudRevisionRef = useRef(draftCloudRevision);

  useEffect(() => {
    latestStateRef.current = { title, content, selectedNode, uploadedImages };
  }, [title, content, selectedNode, uploadedImages]);

  useEffect(() => {
    onApplyDraftRef.current = onApplyDraft;
  }, [onApplyDraft]);

  useEffect(() => {
    latestDraftCloudRevisionRef.current = draftCloudRevision;
  }, [draftCloudRevision]);

  // Load local draft once per account
  useEffect(() => {
    skipDraftPersistRef.current = false;
    if (!hasWebSession) {
      draftHydratedRef.current = false;
      return;
    }

    let active = true;
    draftHydratedRef.current = false;

    (async () => {
      try {
        let revisionAtRead = latestDraftCloudRevisionRef.current;
        let raw = await getScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey);
        if (!active) return;
        if (latestDraftCloudRevisionRef.current !== revisionAtRead) {
          revisionAtRead = latestDraftCloudRevisionRef.current;
          raw = await getScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey);
          if (!active) return;
        }
        appliedDraftCloudRevisionRef.current = revisionAtRead;
        const parsed = parseStoredDraft(raw);
        if (parsed) {
          lastPersistedDraftRef.current = serializeDraft(
            parsed.title,
            parsed.content,
            parsed.node,
            parsed.images,
          );
          onApplyDraftRef.current(parsed, 'restored');
          setDraftBannerMode('restored');
        } else {
          lastPersistedDraftRef.current = '';
        }
      } catch {
        // Ignore malformed local draft
      } finally {
        if (active) {
          draftHydratedRef.current = true;
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [accountKey, hasWebSession]);

  // Apply incoming iCloud draft updates if there are no unpersisted local edits
  useEffect(() => {
    if (
      !hasWebSession ||
      !draftHydratedRef.current ||
      skipDraftPersistRef.current ||
      submittingRef.current ||
      draftCloudRevision <= appliedDraftCloudRevisionRef.current
    ) {
      return;
    }

    let active = true;
    appliedDraftCloudRevisionRef.current = draftCloudRevision;

    (async () => {
      const raw = await getScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey);
      if (!active || skipDraftPersistRef.current || submittingRef.current) return;
      const parsed = parseStoredDraft(raw);
      const incomingCanonical = parsed
        ? serializeDraft(parsed.title, parsed.content, parsed.node, parsed.images)
        : '';
      if (incomingCanonical === lastPersistedDraftRef.current) return;

      const latest = latestStateRef.current;
      if (
        serializeDraft(
          latest.title,
          latest.content,
          latest.selectedNode,
          latest.uploadedImages.map((item) => item.url),
        ) !== lastPersistedDraftRef.current
      ) {
        return;
      }

      if (draftDebounceTimerRef.current) {
        clearTimeout(draftDebounceTimerRef.current);
        draftDebounceTimerRef.current = null;
      }
      lastPersistedDraftRef.current = incomingCanonical;
      if (parsed) {
        onApplyDraftRef.current(parsed, 'synced');
        setDraftBannerMode('synced');
      } else {
        onApplyDraftRef.current(null, null);
        setDraftBannerMode(null);
      }
    })();

    return () => {
      active = false;
    };
  }, [accountKey, draftCloudRevision, hasWebSession, submittingRef]);

  // Debounced local auto-save of draft
  useEffect(() => {
    if (!hasWebSession || !draftHydratedRef.current || skipDraftPersistRef.current) return;
    const nextCanonical = serializeDraft(
      title,
      content,
      selectedNode,
      uploadedImages.map((item) => item.url),
    );
    if (nextCanonical === lastPersistedDraftRef.current) return;

    const timer = setTimeout(() => {
      draftDebounceTimerRef.current = null;
      if (skipDraftPersistRef.current) return;
      lastPersistedDraftRef.current = nextCanonical;
      void setScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey, nextCanonical);
    }, DRAFT_SAVE_DEBOUNCE_MS);
    draftDebounceTimerRef.current = timer;

    return () => {
      clearTimeout(timer);
      if (draftDebounceTimerRef.current === timer) {
        draftDebounceTimerRef.current = null;
      }
    };
  }, [accountKey, content, hasWebSession, selectedNode, title, uploadedImages]);

  const saveDraftNow = useCallback(async () => {
    if (draftDebounceTimerRef.current) {
      clearTimeout(draftDebounceTimerRef.current);
      draftDebounceTimerRef.current = null;
    }
    if (!hasWebSession || !draftHydratedRef.current || skipDraftPersistRef.current) return;
    const latest = latestStateRef.current;
    const nextCanonical = serializeDraft(
      latest.title,
      latest.content,
      latest.selectedNode,
      latest.uploadedImages.map((item) => item.url),
    );
    if (nextCanonical === lastPersistedDraftRef.current) return;
    lastPersistedDraftRef.current = nextCanonical;
    await setScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey, nextCanonical);
  }, [accountKey, hasWebSession]);

  const clearDraftNow = useCallback(async () => {
    if (draftDebounceTimerRef.current) {
      clearTimeout(draftDebounceTimerRef.current);
      draftDebounceTimerRef.current = null;
    }
    if (lastPersistedDraftRef.current === '') return;
    lastPersistedDraftRef.current = '';
    await setScopedPrefItem(STORAGE_KEYS.CREATE_TOPIC_DRAFT, accountKey, '');
  }, [accountKey]);

  const markSkipDraftPersist = useCallback(() => {
    skipDraftPersistRef.current = true;
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        void saveDraftNow();
      }
    });
    return () => {
      sub.remove();
      void saveDraftNow();
    };
  }, [saveDraftNow]);

  return {
    draftBannerMode,
    setDraftBannerMode,
    saveDraftNow,
    clearDraftNow,
    markSkipDraftPersist,
  };
}
