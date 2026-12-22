/**
 * Unified local-first video playback & offline management system shared by:
 * Mender Video, Reels, Stories, News (`posts`), and Highlights («Актуальное»).
 *
 * Resolution rule (always applied in this exact order, online AND offline):
 *   1. Local IndexedDB copy (by item ID, remoteUrl index in `offline_meta`, or `offline_url_` cache)
 *   2. Cloud HTTPS URL from Firebase Storage
 *   3. Legacy `idb://` local blob (if present on this device), otherwise explicit `missing_local` state
 */

import { useEffect, useState } from 'react';
import {
  extractIdbKey,
  isCloudHttpUrl,
  isIdbUrl,
  isVideoSavedOffline,
  listOfflineVideoMeta,
  OfflineMediaMeta,
  removeVideoFromOffline,
  resolvePlayableMediaUrl,
  saveVideoForOffline,
} from './media';

export type UnifiedMediaKind = 'video' | 'reel' | 'story' | 'highlight' | 'post';
export type UnifiedMediaSourceType = 'local_offline' | 'cloud' | 'missing_local' | 'empty';

export interface UnifiedMediaInput {
  id?: string;
  remoteUrl?: string | null;
  kind?: UnifiedMediaKind;
  poster?: string | null;
  title?: string;
  authorName?: string;
  duration?: number;
  mimeType?: string;
  docSnapshot?: Record<string, unknown>;
}

export interface UnifiedMediaResolution {
  url: string;
  sourceType: UnifiedMediaSourceType;
  poster: string;
  isSavedOffline: boolean;
  isLegacyIdb: boolean;
  loading: boolean;
  missingLocalMessage?: string;
}

export const OFFLINE_MEDIA_CHANGED_EVENT = 'mender:offline-media-changed';

export async function resolveUnifiedVideoSource(
  input: UnifiedMediaInput
): Promise<Omit<UnifiedMediaResolution, 'loading'>> {
  const rawUrl = String(input.remoteUrl || '').trim();
  const id = String(input.id || '').trim();
  const legacyIdb = isIdbUrl(rawUrl);
  const extractedPoster = legacyIdb ? extractIdbKey(rawUrl).poster : '';
  const poster = String(input.poster || extractedPoster || '');

  if (!rawUrl && !id) {
    return {
      url: '',
      sourceType: 'empty',
      poster,
      isSavedOffline: false,
      isLegacyIdb: false,
    };
  }

  // 1. Always check local IndexedDB first (both online and offline)
  const savedOffline = await isVideoSavedOffline(id, rawUrl);
  const resolved = await resolvePlayableMediaUrl(rawUrl || undefined, id || undefined);

  if (resolved && (resolved.startsWith('blob:') || savedOffline)) {
    // If `resolved` is a blob URL, we are playing directly from local IndexedDB
    if (resolved.startsWith('blob:')) {
      return {
        url: resolved,
        sourceType: 'local_offline',
        poster,
        isSavedOffline: true,
        isLegacyIdb: legacyIdb,
      };
    }
  }

  // 2. Cloud URL fallback (real Firebase Storage or external http(s))
  if (isCloudHttpUrl(rawUrl)) {
    return {
      url: resolved || rawUrl,
      sourceType: 'cloud',
      poster,
      isSavedOffline: savedOffline,
      isLegacyIdb: false,
    };
  }

  // 3. Data URL (for very small legacy videos)
  if (rawUrl.startsWith('data:video/') || rawUrl.startsWith('data:image/')) {
    return {
      url: resolved || rawUrl,
      sourceType: 'local_offline',
      poster,
      isSavedOffline: savedOffline,
      isLegacyIdb: false,
    };
  }

  // 4. Legacy `idb://` where the local blob is missing on this device
  if (legacyIdb) {
    return {
      url: '',
      sourceType: 'missing_local',
      poster,
      isSavedOffline: false,
      isLegacyIdb: true,
      missingLocalMessage:
        'Это старая публикация была сохранена только на исходном устройстве. Файл недоступен на этом устройстве.',
    };
  }

  // Anything else
  return {
    url: resolved || rawUrl,
    sourceType: resolved ? 'cloud' : 'empty',
    poster,
    isSavedOffline: savedOffline,
    isLegacyIdb: false,
  };
}

export async function toggleOfflineVideo(
  input: UnifiedMediaInput,
  onProgress?: (pct: number) => void
): Promise<{ saved: boolean; error?: string }> {
  const id = String(input.id || '').trim();
  const rawUrl = String(input.remoteUrl || '').trim();
  if (!id) {
    return { saved: false, error: 'Не указан идентификатор видео.' };
  }

  const alreadySaved = await isVideoSavedOffline(id, rawUrl);
  if (alreadySaved) {
    await removeVideoFromOffline(id);
    return { saved: false };
  }

  if (!rawUrl) {
    return { saved: false, error: 'Ссылка на видео отсутствует.' };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false && isCloudHttpUrl(rawUrl)) {
    return { saved: false, error: 'Нет подключения к интернету для сохранения видео офлайн.' };
  }

  const ok = await saveVideoForOffline(id, rawUrl, onProgress, {
    kind: input.kind || 'video',
    title: input.title,
    remoteUrl: isCloudHttpUrl(rawUrl) ? rawUrl : '',
    mimeType: input.mimeType || 'video/mp4',
    posterDataUrl: input.poster || undefined,
    duration: input.duration,
    authorName: input.authorName,
    docSnapshot: input.docSnapshot,
  });

  if (!ok) {
    return {
      saved: false,
      error: isIdbUrl(rawUrl)
        ? 'Локальный файл этой старой публикации отсутствует на данном устройстве.'
        : 'Не удалось сохранить видео для офлайн-просмотра. Проверьте интернет и CORS-настройки Firebase Storage.',
    };
  }

  return { saved: true };
}

export function formatOfflineSize(bytes?: number): string {
  const b = Number(bytes || 0);
  if (b <= 0) return '0 МБ';
  if (b < 1024 * 1024) return `${Math.max(1, Math.round(b / 1024))} КБ`;
  return `${(b / (1024 * 1024)).toFixed(1)} МБ`;
}

export { listOfflineVideoMeta };
export type { OfflineMediaMeta };

/**
 * React hook for unified local-first playback in Mender Video, Reels, Stories, News, and Highlights.
 * Automatically re-resolves when `id`/`remoteUrl` changes or when an item is saved/removed offline.
 */
export function useUnifiedVideoSource(input: UnifiedMediaInput): UnifiedMediaResolution {
  const id = String(input.id || '').trim();
  const remoteUrl = String(input.remoteUrl || '').trim();
  const kind = input.kind || 'video';
  const posterHint = String(input.poster || '');

  const [state, setState] = useState<UnifiedMediaResolution>(() => {
    const legacyIdb = isIdbUrl(remoteUrl);
    return {
      url: !legacyIdb && isCloudHttpUrl(remoteUrl) ? remoteUrl : '',
      sourceType: !remoteUrl && !id ? 'empty' : legacyIdb ? 'empty' : 'cloud',
      poster: legacyIdb ? posterHint || extractIdbKey(remoteUrl).poster : posterHint,
      isSavedOffline: false,
      isLegacyIdb: legacyIdb,
      loading: Boolean(remoteUrl || id),
    };
  });

  useEffect(() => {
    let cancelled = false;

    const run = async () => {
      if (!remoteUrl && !id) {
        if (!cancelled) {
          setState({
            url: '',
            sourceType: 'empty',
            poster: posterHint,
            isSavedOffline: false,
            isLegacyIdb: false,
            loading: false,
          });
        }
        return;
      }

      const res = await resolveUnifiedVideoSource({
        id,
        remoteUrl,
        kind,
        poster: posterHint,
      });

      if (!cancelled) {
        setState({
          ...res,
          loading: false,
        });
      }
    };

    void run();

    const handleOfflineChanged = (evt: Event) => {
      const detail = (evt as CustomEvent<{ videoId?: string }>).detail;
      if (!detail?.videoId || detail.videoId === id) {
        void run();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(OFFLINE_MEDIA_CHANGED_EVENT, handleOfflineChanged);
    }
    return () => {
      cancelled = true;
      if (typeof window !== 'undefined') {
        window.removeEventListener(OFFLINE_MEDIA_CHANGED_EVENT, handleOfflineChanged);
      }
    };
  }, [id, remoteUrl, kind, posterHint]);

  return state;
}
