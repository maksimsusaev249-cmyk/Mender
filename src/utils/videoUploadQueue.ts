/**
 * Persistent offline upload queue for Mender Video, Reels, News posts, Stories, and Highlights.
 * Stores raw File/Blob objects in IndexedDB (`mender_video_upload_queue_db`) so uploads survive
 * offline states and app restarts, and finalizes publication ONLY after Firebase Storage returns
 * a real `https://` cloud URL.
 */

import { isLocalModeEnabled } from './appMode';

export type VideoUploadQueueKind = 'video' | 'post' | 'story' | 'highlight_item';
export type VideoUploadQueueStatus = 'queued' | 'uploading' | 'failed';

export interface VideoUploadQueueItem {
  id: string;
  uid: string;
  kind: VideoUploadQueueKind;
  title: string;
  fileBlob: Blob;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  coverBlob?: Blob | null;
  coverFileName?: string;
  metadata: Record<string, unknown>;
  status: VideoUploadQueueStatus;
  progress: number;
  attempts: number;
  maxAttempts: number;
  lastError: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type VideoUploadQueueProcessor = (
  item: VideoUploadQueueItem,
  helpers: {
    setProgress: (pct: number) => Promise<void>;
    isOnline: () => Promise<boolean>;
  }
) => Promise<{ remoteUrl?: string } | void>;

const QUEUE_DB_NAME = 'mender_video_upload_queue_db';
const QUEUE_DB_VERSION = 1;
const QUEUE_STORE = 'queue';
export const VIDEO_UPLOAD_QUEUE_EVENT = 'mender:video-upload-queue-changed';

let cachedQueueDbPromise: Promise<IDBDatabase> | null = null;
const processors = new Map<VideoUploadQueueKind, VideoUploadQueueProcessor>();
let isFlushing = false;
let flushRequestedWhileRunning = false;
let networkSubscribed = false;

function emitQueueChanged(detail?: { id?: string; kind?: VideoUploadQueueKind; reason?: string }): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VIDEO_UPLOAD_QUEUE_EVENT, { detail }));
  }
}

function openQueueDb(): Promise<IDBDatabase> {
  if (cachedQueueDbPromise) return cachedQueueDbPromise;
  cachedQueueDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(QUEUE_DB_NAME, QUEUE_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(QUEUE_STORE)) {
        const store = db.createObjectStore(QUEUE_STORE, { keyPath: 'id' });
        store.createIndex('uid', 'uid', { unique: false });
        store.createIndex('kind', 'kind', { unique: false });
        store.createIndex('status', 'status', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cachedQueueDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedQueueDbPromise = null;
      reject(req.error);
    };
  });
  return cachedQueueDbPromise;
}

export async function isNetworkOnlineNow(): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (Capacitor.isNativePlatform()) {
      const { Network } = await import('@capacitor/network');
      const status = await Network.getStatus();
      return Boolean(status.connected);
    }
  } catch {
    // Fallback to navigator.onLine on web/desktop
  }
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export async function enqueueVideoUpload(params: {
  id?: string;
  uid: string;
  kind: VideoUploadQueueKind;
  title: string;
  fileBlob: Blob;
  fileName?: string;
  mimeType?: string;
  coverBlob?: Blob | null;
  coverFileName?: string;
  metadata?: Record<string, unknown>;
  lastError?: string;
  maxAttempts?: number;
}): Promise<VideoUploadQueueItem> {
  const now = Date.now();
  const item: VideoUploadQueueItem = {
    id: params.id || `vq_${params.kind}_${now}_${Math.random().toString(36).slice(2, 8)}`,
    uid: params.uid,
    kind: params.kind,
    title: params.title || 'Видео',
    fileBlob: params.fileBlob,
    fileName: params.fileName || (params.fileBlob instanceof File ? params.fileBlob.name : `${params.kind}.mp4`),
    mimeType: params.mimeType || params.fileBlob.type || 'video/mp4',
    sizeBytes: params.fileBlob.size,
    coverBlob: params.coverBlob || null,
    coverFileName: params.coverFileName,
    metadata: params.metadata || {},
    status: 'queued',
    progress: 0,
    attempts: 0,
    maxAttempts: params.maxAttempts ?? 6,
    lastError: params.lastError || '',
    createdAtMs: now,
    updatedAtMs: now,
  };

  const db = await openQueueDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(QUEUE_STORE, 'readwrite');
    tx.objectStore(QUEUE_STORE).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  emitQueueChanged({ id: item.id, kind: item.kind, reason: 'enqueue' });
  return item;
}

export async function listVideoUploads(uid?: string): Promise<VideoUploadQueueItem[]> {
  try {
    const db = await openQueueDb();
    const all = await new Promise<VideoUploadQueueItem[]>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).getAll();
      req.onsuccess = () => resolve((req.result as VideoUploadQueueItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    const filtered = uid ? all.filter(i => i.uid === uid) : all;
    return filtered.sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch {
    return [];
  }
}

export async function getVideoUpload(id: string): Promise<VideoUploadQueueItem | null> {
  try {
    const db = await openQueueDb();
    return await new Promise<VideoUploadQueueItem | null>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readonly');
      const req = tx.objectStore(QUEUE_STORE).get(id);
      req.onsuccess = () => resolve((req.result as VideoUploadQueueItem) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function updateVideoUpload(
  id: string,
  patch: Partial<Omit<VideoUploadQueueItem, 'id' | 'createdAtMs'>>
): Promise<VideoUploadQueueItem | null> {
  try {
    const existing = await getVideoUpload(id);
    if (!existing) return null;
    const next: VideoUploadQueueItem = {
      ...existing,
      ...patch,
      updatedAtMs: Date.now(),
    };
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).put(next);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    emitQueueChanged({ id: next.id, kind: next.kind, reason: 'update' });
    return next;
  } catch {
    return null;
  }
}

export async function removeVideoUpload(id: string): Promise<void> {
  try {
    const existing = await getVideoUpload(id);
    const db = await openQueueDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(QUEUE_STORE, 'readwrite');
      tx.objectStore(QUEUE_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    emitQueueChanged({ id, kind: existing?.kind, reason: 'remove' });
  } catch {
    // ignore
  }
}

export function registerVideoUploadProcessor(
  kind: VideoUploadQueueKind,
  processor: VideoUploadQueueProcessor
): void {
  processors.set(kind, processor);
  ensureNetworkSubscription();
}

export function ensureNetworkSubscription(): void {
  if (networkSubscribed || typeof window === 'undefined') return;
  networkSubscribed = true;

  window.addEventListener('online', () => {
    if (isLocalModeEnabled()) return;
    void flushVideoUploadQueue();
  });

  // Also subscribe via Capacitor Network on native Android/iOS
  void (async () => {
    try {
      const { Capacitor } = await import('@capacitor/core');
      if (Capacitor.isNativePlatform()) {
        const { Network } = await import('@capacitor/network');
        await Network.addListener('networkStatusChange', status => {
          if (status.connected && !isLocalModeEnabled()) {
            void flushVideoUploadQueue();
          }
        });
      }
    } catch {
      // ignore on web
    }
  })();
}

export async function retryVideoUploadItem(id: string): Promise<void> {
  const item = await getVideoUpload(id);
  if (!item) return;
  await updateVideoUpload(id, {
    status: 'queued',
    progress: 0,
    lastError: '',
    attempts: Math.min(item.attempts, Math.max(0, item.maxAttempts - 1)),
  });
  void flushVideoUploadQueue(item.uid);
}

/**
 * Processes queued uploads sequentially for the given user (or all items whose processor is registered).
 * Any item that hits an offline state remains `queued` and automatically resumes when back online.
 */
export async function flushVideoUploadQueue(uid?: string): Promise<void> {
  if (isLocalModeEnabled()) return;
  if (isFlushing) {
    flushRequestedWhileRunning = true;
    return;
  }

  const online = await isNetworkOnlineNow();
  if (!online) return;

  isFlushing = true;
  try {
    // Reset stale `uploading` items left behind by an abrupt tab close / crash
    const allItems = await listVideoUploads(uid);
    for (const item of allItems) {
      if (item.status === 'uploading') {
        await updateVideoUpload(item.id, { status: 'queued' });
      }
    }

    const items = await listVideoUploads(uid);
    for (const item of items) {
      if (item.status === 'failed' && item.attempts >= item.maxAttempts) continue;
      if (item.status !== 'queued') continue;

      const processor = processors.get(item.kind);
      if (!processor) continue;

      const stillOnline = await isNetworkOnlineNow();
      if (!stillOnline) break;

      await updateVideoUpload(item.id, {
        status: 'uploading',
        attempts: item.attempts + 1,
        progress: Math.max(1, item.progress),
      });

      try {
        await processor(item, {
          setProgress: async pct => {
            await updateVideoUpload(item.id, {
              status: 'uploading',
              progress: Math.max(0, Math.min(100, Math.round(pct))),
            });
          },
          isOnline: isNetworkOnlineNow,
        });
        await removeVideoUpload(item.id);
      } catch (err) {
        const e = err as { code?: string; retryable?: boolean; message?: string } | null;
        const code = String(e?.code || '');
        const retryable = e?.retryable !== false;
        const isOfflineErr = code === 'offline' || !(await isNetworkOnlineNow());
        const msg = e?.message || 'Ошибка загрузки видео в облако.';

        if (isOfflineErr) {
          await updateVideoUpload(item.id, {
            status: 'queued',
            lastError: 'Ожидание подключения к интернету…',
          });
          break;
        }

        const nextAttempts = item.attempts + 1;
        await updateVideoUpload(item.id, {
          status: retryable && nextAttempts < item.maxAttempts ? 'failed' : 'failed',
          lastError: msg,
        });
      }
    }
  } finally {
    isFlushing = false;
    if (flushRequestedWhileRunning) {
      flushRequestedWhileRunning = false;
      setTimeout(() => void flushVideoUploadQueue(uid), 1500);
    }
  }
}
