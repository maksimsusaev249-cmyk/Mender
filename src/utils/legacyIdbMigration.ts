/**
 * Non-destructive migrator for legacy publications that stored `idb://` local links in Firestore / backend.
 *
 * Rules:
 * - Only runs when authenticated and online.
 * - For each legacy `idb://` item belonging to the current user, checks if the original Blob still exists
 *   in local IndexedDB (`media_blobs`).
 * - If found, uploads it to Firebase Storage via resumable upload (no 6s cap, retries), verifies `https://`,
 *   and updates the cloud record in-place. Keeps the local copy cached for offline playback.
 * - If NOT found on this device, NEVER deletes the publication — records it as `unrecoverable` and notifies UI.
 */

import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import {
  extractIdbKey,
  getBlobFromIdb,
  isCloudHttpUrl,
  isIdbUrl,
  normalizePlayableBlob,
  saveOfflineMediaMeta,
  uploadToStorageResumable,
} from './media';
import { isNetworkOnlineNow } from './videoUploadQueue';

export const LEGACY_MIGRATION_EVENT = 'mender:legacy-migration-status';

export interface LegacyMigrationSummary {
  running: boolean;
  migratedCount: number;
  unrecoverableCount: number;
  failedCount: number;
  lastError: string;
}

const attemptedIds = new Set<string>();
const unrecoverableIds = new Set<string>();
let globalSummary: LegacyMigrationSummary = {
  running: false,
  migratedCount: 0,
  unrecoverableCount: 0,
  failedCount: 0,
  lastError: '',
};

function emitSummary(patch: Partial<LegacyMigrationSummary>): void {
  globalSummary = { ...globalSummary, ...patch };
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(LEGACY_MIGRATION_EVENT, { detail: { ...globalSummary } }));
  }
}

export function getLegacyMigrationSummary(): LegacyMigrationSummary {
  return { ...globalSummary };
}

export function isLegacyUnrecoverable(itemKey: string): boolean {
  return unrecoverableIds.has(itemKey);
}

async function resolveLocalLegacyBlob(rawUrl: string, fallbackId?: string): Promise<Blob | null> {
  const { key } = extractIdbKey(rawUrl);
  const candidates = [key];
  if (fallbackId) {
    candidates.push(`offline_vid_${fallbackId}`, `offline_media_${fallbackId}`);
  }
  for (const candidate of candidates) {
    if (!candidate) continue;
    const blob = await getBlobFromIdb(candidate);
    if (blob && blob.size > 0) return blob;
  }
  return null;
}

export interface LegacyVideoCandidate {
  videoId: string;
  authorId: string;
  videoUrl: string;
  thumbnailUrl?: string;
  mimeType?: string;
  title?: string;
  isReel?: boolean;
}

/**
 * Migrates legacy `idb://` Mender Video & Reel documents owned by `uid`.
 */
export async function migrateLegacyVideos(uid: string, videos: LegacyVideoCandidate[]): Promise<void> {
  if (!uid || !videos.length) return;
  if (!(await isNetworkOnlineNow())) return;

  const targets = videos.filter(
    v => v.authorId === uid && isIdbUrl(v.videoUrl) && !attemptedIds.has(`video:${v.videoId}`)
  );
  if (!targets.length) return;

  emitSummary({ running: true });
  let migrated = 0;
  let unrecoverable = 0;
  let failed = 0;
  let lastError = '';

  for (const v of targets) {
    const attemptKey = `video:${v.videoId}`;
    attemptedIds.add(attemptKey);

    try {
      const localBlob = await resolveLocalLegacyBlob(v.videoUrl, v.videoId);
      if (!localBlob) {
        unrecoverableIds.add(attemptKey);
        unrecoverable++;
        continue;
      }

      const normalized = normalizePlayableBlob(localBlob, v.mimeType || 'video/mp4');
      const ext = normalized.type.includes('webm') ? 'webm' : normalized.type.includes('ogg') ? 'ogg' : 'mp4';
      const storagePath = `mender_videos/${uid}/${v.videoId}_migrated.${ext}`;
      const cloudUrl = await uploadToStorageResumable(storagePath, normalized, normalized.type);
      if (!isCloudHttpUrl(cloudUrl)) {
        throw new Error('Firebase Storage не вернул облачную ссылку.');
      }

      const extractedPoster = extractIdbKey(v.videoUrl).poster;
      const updatePayload: Record<string, unknown> = {
        videoUrl: cloudUrl,
        sizeBytes: normalized.size,
        mimeType: normalized.type,
        updatedAt: serverTimestamp(),
      };
      if (!v.thumbnailUrl && extractedPoster) {
        updatePayload.thumbnailUrl = extractedPoster;
      }

      await updateDoc(doc(db, 'mender_videos', v.videoId), updatePayload);
      await saveOfflineMediaMeta({
        id: v.videoId,
        localKey: `offline_vid_${v.videoId}`,
        kind: v.isReel ? 'reel' : 'video',
        title: v.title,
        remoteUrl: cloudUrl,
        mimeType: normalized.type,
        sizeBytes: normalized.size,
        posterDataUrl: v.thumbnailUrl || extractedPoster || undefined,
        savedAtMs: Date.now(),
      });
      migrated++;
    } catch (err) {
      failed++;
      attemptedIds.delete(attemptKey);
      lastError = err instanceof Error ? err.message : 'Ошибка миграции видео.';
    }
  }

  emitSummary({
    running: false,
    migratedCount: globalSummary.migratedCount + migrated,
    unrecoverableCount: unrecoverableIds.size,
    failedCount: globalSummary.failedCount + failed,
    lastError,
  });
}

export interface LegacyPostCandidate {
  postId: string;
  authorId: string;
  mediaUrl?: string;
  mediaType?: 'none' | 'image' | 'video';
  mediaItems?: Array<{ url: string; type: 'image' | 'video' }>;
}

/**
 * Migrates legacy `idb://` News post media owned by `uid`.
 */
export async function migrateLegacyPosts(uid: string, posts: LegacyPostCandidate[]): Promise<void> {
  if (!uid || !posts.length) return;
  if (!(await isNetworkOnlineNow())) return;

  const targets = posts.filter(p => {
    if (p.authorId !== uid) return false;
    if (attemptedIds.has(`post:${p.postId}`)) return false;
    const hasMainIdb = isIdbUrl(p.mediaUrl);
    const hasItemIdb = Array.isArray(p.mediaItems) && p.mediaItems.some(i => isIdbUrl(i.url));
    return hasMainIdb || hasItemIdb;
  });
  if (!targets.length) return;

  emitSummary({ running: true });
  let migrated = 0;
  let failed = 0;
  let lastError = '';

  for (const p of targets) {
    const attemptKey = `post:${p.postId}`;
    attemptedIds.add(attemptKey);

    try {
      let changed = false;
      let nextMediaUrl = p.mediaUrl || '';
      const nextItems = Array.isArray(p.mediaItems) ? p.mediaItems.map(i => ({ ...i })) : undefined;

      if (isIdbUrl(nextMediaUrl)) {
        const blob = await resolveLocalLegacyBlob(nextMediaUrl, p.postId);
        if (!blob) {
          unrecoverableIds.add(attemptKey);
        } else {
          const isVideo = p.mediaType === 'video' || blob.type.startsWith('video/');
          const normalized = normalizePlayableBlob(blob, isVideo ? 'video/mp4' : 'image/jpeg');
          const ext = isVideo ? (normalized.type.includes('webm') ? 'webm' : 'mp4') : 'jpg';
          const cloudUrl = await uploadToStorageResumable(
            `mender_posts/${uid}/${p.postId}_migrated.${ext}`,
            normalized,
            normalized.type
          );
          if (isCloudHttpUrl(cloudUrl)) {
            nextMediaUrl = cloudUrl;
            changed = true;
            if (isVideo) {
              await saveOfflineMediaMeta({
                id: p.postId,
                localKey: `offline_vid_${p.postId}`,
                kind: 'post',
                remoteUrl: cloudUrl,
                mimeType: normalized.type,
                sizeBytes: normalized.size,
                savedAtMs: Date.now(),
              });
            }
          }
        }
      }

      if (nextItems) {
        for (let idx = 0; idx < nextItems.length; idx++) {
          const item = nextItems[idx];
          if (!isIdbUrl(item.url)) continue;
          const blob = await resolveLocalLegacyBlob(item.url);
          if (!blob) {
            unrecoverableIds.add(`${attemptKey}:${idx}`);
            continue;
          }
          const isVideo = item.type === 'video' || blob.type.startsWith('video/');
          const normalized = normalizePlayableBlob(blob, isVideo ? 'video/mp4' : 'image/jpeg');
          const ext = isVideo ? (normalized.type.includes('webm') ? 'webm' : 'mp4') : 'jpg';
          const cloudUrl = await uploadToStorageResumable(
            `mender_posts/${uid}/${p.postId}_${idx}_migrated.${ext}`,
            normalized,
            normalized.type
          );
          if (isCloudHttpUrl(cloudUrl)) {
            nextItems[idx] = { ...item, url: cloudUrl };
            changed = true;
          }
        }
      }

      if (changed) {
        const updatePayload: Record<string, unknown> = {
          mediaUrl: nextMediaUrl,
          updatedAt: serverTimestamp(),
        };
        if (nextItems) {
          updatePayload.mediaItems = nextItems;
        }
        await updateDoc(doc(db, 'posts', p.postId), updatePayload);
        migrated++;
      }
    } catch (err) {
      failed++;
      attemptedIds.delete(attemptKey);
      lastError = err instanceof Error ? err.message : 'Ошибка миграции публикации.';
    }
  }

  emitSummary({
    running: false,
    migratedCount: globalSummary.migratedCount + migrated,
    unrecoverableCount: unrecoverableIds.size,
    failedCount: globalSummary.failedCount + failed,
    lastError,
  });
}

export interface LegacyStoryCandidate {
  id: string;
  authorId: string;
  mediaUrl: string;
  mediaType: 'image' | 'video';
}

export async function migrateLegacyStories(
  uid: string,
  stories: LegacyStoryCandidate[],
  updateStoryUrlFn: (storyId: string, newCloudUrl: string) => Promise<boolean>
): Promise<void> {
  if (!uid || !stories.length) return;
  if (!(await isNetworkOnlineNow())) return;

  const targets = stories.filter(
    s => s.authorId === uid && isIdbUrl(s.mediaUrl) && !attemptedIds.has(`story:${s.id}`)
  );
  if (!targets.length) return;

  emitSummary({ running: true });
  let migrated = 0;
  let failed = 0;
  let lastError = '';

  for (const s of targets) {
    const attemptKey = `story:${s.id}`;
    attemptedIds.add(attemptKey);
    try {
      const blob = await resolveLocalLegacyBlob(s.mediaUrl, s.id);
      if (!blob) {
        unrecoverableIds.add(attemptKey);
        continue;
      }
      const isVideo = s.mediaType === 'video' || blob.type.startsWith('video/');
      const normalized = normalizePlayableBlob(blob, isVideo ? 'video/mp4' : 'image/jpeg');
      const ext = isVideo ? (normalized.type.includes('webm') ? 'webm' : 'mp4') : 'jpg';
      const cloudUrl = await uploadToStorageResumable(
        `mender_stories/${uid}/${s.id}_migrated.${ext}`,
        normalized,
        normalized.type
      );
      if (!isCloudHttpUrl(cloudUrl)) throw new Error('Некорректный URL Firebase Storage.');
      const ok = await updateStoryUrlFn(s.id, cloudUrl);
      if (ok) {
        migrated++;
      } else {
        failed++;
        attemptedIds.delete(attemptKey);
      }
    } catch (err) {
      failed++;
      attemptedIds.delete(attemptKey);
      lastError = err instanceof Error ? err.message : 'Ошибка миграции истории.';
    }
  }

  emitSummary({
    running: false,
    migratedCount: globalSummary.migratedCount + migrated,
    unrecoverableCount: unrecoverableIds.size,
    failedCount: globalSummary.failedCount + failed,
    lastError,
  });
}

export interface LegacyHighlightCandidate {
  id: string;
  ownerId: string;
  title: string;
  coverUrl: string;
  items: Array<{ id?: string; mediaUrl: string; mediaType: 'image' | 'video'; caption?: string; createdAt?: string }>;
}

export async function migrateLegacyHighlights(
  uid: string,
  highlights: LegacyHighlightCandidate[],
  saveHighlightFn: (payload: {
    highlightId: string;
    title: string;
    coverUrl: string;
    items: LegacyHighlightCandidate['items'];
  }) => Promise<boolean>
): Promise<void> {
  if (!uid || !highlights.length) return;
  if (!(await isNetworkOnlineNow())) return;

  const targets = highlights.filter(h => {
    if (h.ownerId !== uid) return false;
    if (attemptedIds.has(`highlight:${h.id}`)) return false;
    return isIdbUrl(h.coverUrl) || h.items.some(i => isIdbUrl(i.mediaUrl));
  });
  if (!targets.length) return;

  emitSummary({ running: true });
  let migrated = 0;
  let failed = 0;
  let lastError = '';

  for (const h of targets) {
    const attemptKey = `highlight:${h.id}`;
    attemptedIds.add(attemptKey);
    try {
      let changed = false;
      let nextCover = h.coverUrl;
      if (isIdbUrl(nextCover)) {
        const blob = await resolveLocalLegacyBlob(nextCover);
        if (!blob) {
          unrecoverableIds.add(`${attemptKey}:cover`);
        } else {
          const normalized = normalizePlayableBlob(blob, 'image/jpeg');
          const cloudUrl = await uploadToStorageResumable(
            `mender_highlights/${uid}/${h.id}_cover_migrated.jpg`,
            normalized,
            normalized.type
          );
          if (isCloudHttpUrl(cloudUrl)) {
            nextCover = cloudUrl;
            changed = true;
          }
        }
      }

      const nextItems = h.items.map(i => ({ ...i }));
      for (let idx = 0; idx < nextItems.length; idx++) {
        const item = nextItems[idx];
        if (!isIdbUrl(item.mediaUrl)) continue;
        const blob = await resolveLocalLegacyBlob(item.mediaUrl, item.id);
        if (!blob) {
          unrecoverableIds.add(`${attemptKey}:item:${idx}`);
          continue;
        }
        const isVideo = item.mediaType === 'video' || blob.type.startsWith('video/');
        const normalized = normalizePlayableBlob(blob, isVideo ? 'video/mp4' : 'image/jpeg');
        const ext = isVideo ? (normalized.type.includes('webm') ? 'webm' : 'mp4') : 'jpg';
        const cloudUrl = await uploadToStorageResumable(
          `mender_highlights/${uid}/${h.id}_${idx}_migrated.${ext}`,
          normalized,
          normalized.type
        );
        if (isCloudHttpUrl(cloudUrl)) {
          nextItems[idx] = { ...item, mediaUrl: cloudUrl };
          changed = true;
        }
      }

      if (changed) {
        const ok = await saveHighlightFn({
          highlightId: h.id,
          title: h.title,
          coverUrl: nextCover,
          items: nextItems,
        });
        if (ok) {
          migrated++;
        } else {
          failed++;
          attemptedIds.delete(attemptKey);
        }
      }
    } catch (err) {
      failed++;
      attemptedIds.delete(attemptKey);
      lastError = err instanceof Error ? err.message : 'Ошибка миграции подборки «Актуальное».';
    }
  }

  emitSummary({
    running: false,
    migratedCount: globalSummary.migratedCount + migrated,
    unrecoverableCount: unrecoverableIds.size,
    failedCount: globalSummary.failedCount + failed,
    lastError,
  });
}

export interface LegacyMessageCandidate {
  chatId: string;
  messageId: string;
  senderId: string;
  type: string;
  mediaUrl?: string;
  mediaName?: string;
  mediaItems?: Array<{ url: string; type: 'image' | 'video'; name?: string; size?: number }>;
  collectionPath?: 'chats' | 'communities';
}

/**
 * Migrates legacy `idb://` chat messages (direct/group/channel or community chats) owned by `uid`.
 * Uploads recovered local blobs to Firebase Storage and updates Firestore in-place.
 * Never deletes messages when local blobs are missing on this device.
 */
export async function migrateLegacyMessages(
  uid: string,
  messages: LegacyMessageCandidate[]
): Promise<Array<{ messageId: string; mediaUrl: string; mediaItems?: LegacyMessageCandidate['mediaItems'] }>> {
  const updated: Array<{
    messageId: string;
    mediaUrl: string;
    mediaItems?: LegacyMessageCandidate['mediaItems'];
  }> = [];
  if (!uid || !messages.length) return updated;
  if (!(await isNetworkOnlineNow())) return updated;

  const targets = messages.filter(m => {
    if (m.senderId !== uid) return false;
    const key = `msg:${m.chatId}:${m.messageId}`;
    if (attemptedIds.has(key)) return false;
    const hasMainIdb = isIdbUrl(m.mediaUrl);
    const hasItemIdb = Array.isArray(m.mediaItems) && m.mediaItems.some(i => isIdbUrl(i.url));
    return hasMainIdb || hasItemIdb;
  });
  if (!targets.length) return updated;

  emitSummary({ running: true });
  let migrated = 0;
  let failed = 0;
  let lastError = '';

  const folderForType = (msgType: string): string => {
    if (msgType === 'voice') return 'mender_voice';
    if (msgType === 'video_circle') return 'mender_video_circles';
    if (msgType === 'file') return 'mender_documents';
    return 'mender_messages';
  };

  for (const m of targets) {
    const attemptKey = `msg:${m.chatId}:${m.messageId}`;
    attemptedIds.add(attemptKey);
    try {
      let changed = false;
      let nextMediaUrl = m.mediaUrl || '';
      const nextItems = Array.isArray(m.mediaItems) ? m.mediaItems.map(i => ({ ...i })) : undefined;

      if (isIdbUrl(nextMediaUrl)) {
        const blob = await resolveLocalLegacyBlob(nextMediaUrl, m.messageId);
        if (!blob) {
          unrecoverableIds.add(attemptKey);
        } else {
          const fallbackMime =
            m.type === 'voice'
              ? 'audio/webm'
              : m.type === 'file'
              ? 'application/octet-stream'
              : m.type === 'image'
              ? 'image/jpeg'
              : 'video/mp4';
          const normalized = normalizePlayableBlob(blob, fallbackMime);
          const safeName = (m.mediaName || `${m.messageId}_migrated`).replace(/[^a-zA-Z0-9._-]/g, '_');
          const storagePath = `${folderForType(m.type)}/${uid}/${m.messageId}_${safeName}`;
          const cloudUrl = await uploadToStorageResumable(
            storagePath,
            normalized,
            normalized.type
          );
          if (isCloudHttpUrl(cloudUrl)) {
            nextMediaUrl = cloudUrl;
            changed = true;
          }
        }
      }

      if (nextItems) {
        for (let idx = 0; idx < nextItems.length; idx++) {
          const item = nextItems[idx];
          if (!isIdbUrl(item.url)) continue;
          const blob = await resolveLocalLegacyBlob(item.url, `${m.messageId}_${idx}`);
          if (!blob) {
            unrecoverableIds.add(`${attemptKey}:${idx}`);
            continue;
          }
          const isVideo = item.type === 'video' || blob.type.startsWith('video/');
          const normalized = normalizePlayableBlob(blob, isVideo ? 'video/mp4' : 'image/jpeg');
          const ext = isVideo ? (normalized.type.includes('webm') ? 'webm' : 'mp4') : 'jpg';
          const cloudUrl = await uploadToStorageResumable(
            `mender_messages/${uid}/${m.messageId}_${idx}_migrated.${ext}`,
            normalized,
            normalized.type
          );
          if (isCloudHttpUrl(cloudUrl)) {
            nextItems[idx] = { ...item, url: cloudUrl };
            changed = true;
          }
        }
      }

      if (changed) {
        const rootColl = m.collectionPath === 'communities' ? 'communities' : 'chats';
        const updatePayload: Record<string, unknown> = {
          mediaUrl: nextMediaUrl,
          updatedAt: serverTimestamp(),
        };
        if (nextItems) {
          updatePayload.mediaItems = nextItems;
        }
        await updateDoc(doc(db, rootColl, m.chatId, 'messages', m.messageId), updatePayload);
        updated.push({ messageId: m.messageId, mediaUrl: nextMediaUrl, mediaItems: nextItems });
        migrated++;
      }
    } catch (err) {
      failed++;
      attemptedIds.delete(attemptKey);
      lastError = err instanceof Error ? err.message : 'Ошибка миграции сообщения.';
    }
  }

  emitSummary({
    running: false,
    migratedCount: globalSummary.migratedCount + migrated,
    unrecoverableCount: unrecoverableIds.size,
    failedCount: globalSummary.failedCount + failed,
    lastError,
  });
  return updated;
}

