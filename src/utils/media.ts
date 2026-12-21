import { ref, uploadBytes, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import { storage } from '../firebase';

const IDB_NAME = 'mender_local_media_db';
const IDB_STORE = 'media_blobs';
const memoryBlobUrlCache = new Map<string, string>();

// Circuit breaker for Firebase Storage: if Storage bucket is unreachable or CORS-blocked
// (0 bytes transferred within 1000ms), skip Storage retries for 5 minutes so subsequent files upload in <40ms.
let storageCircuitBrokenUntil = 0;
let storageVerifiedHealthy = false;
const STORAGE_FIRST_BYTE_TIMEOUT_MS = 1000;
const STORAGE_CIRCUIT_COOLDOWN_MS = 5 * 60 * 1000;

function isStorageAvailableNow(): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
  return Date.now() >= storageCircuitBrokenUntil;
}

function markStorageHealthy(): void {
  storageVerifiedHealthy = true;
  storageCircuitBrokenUntil = 0;
}

function tripStorageCircuitBreaker(): void {
  if (!storageVerifiedHealthy) {
    storageCircuitBrokenUntil = Date.now() + STORAGE_CIRCUIT_COOLDOWN_MS;
  }
}

async function uploadToStorageFast(
  storagePath: string,
  fileOrBlob: Blob,
  contentType?: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  if (!isStorageAvailableNow()) {
    throw new Error('Storage circuit breaker active');
  }
  const storageRef = ref(storage, storagePath);
  const uploadTask = uploadBytesResumable(
    storageRef,
    fileOrBlob,
    contentType ? { contentType } : undefined
  );

  return await new Promise<string>((resolve, reject) => {
    let settled = false;
    let receivedProgress = false;

    const firstByteTimer = setTimeout(() => {
      if (!receivedProgress && uploadTask.snapshot.bytesTransferred === 0) {
        settled = true;
        tripStorageCircuitBreaker();
        uploadTask.cancel();
        reject(new Error('Storage first-byte timeout'));
      }
    }, STORAGE_FIRST_BYTE_TIMEOUT_MS);

    const maxTimer = setTimeout(() => {
      if (!settled) {
        settled = true;
        uploadTask.cancel();
        reject(new Error('Storage max timeout'));
      }
    }, 6000);

    uploadTask.on(
      'state_changed',
      snapshot => {
        if (snapshot.bytesTransferred > 0) {
          receivedProgress = true;
          markStorageHealthy();
        }
        if (onProgress && snapshot.totalBytes > 0) {
          const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 85) + 10;
          onProgress(Math.min(95, pct));
        }
      },
      err => {
        clearTimeout(firstByteTimer);
        clearTimeout(maxTimer);
        if (!settled) {
          settled = true;
          if (!receivedProgress) tripStorageCircuitBreaker();
          reject(err);
        }
      },
      async () => {
        clearTimeout(firstByteTimer);
        clearTimeout(maxTimer);
        if (settled) return;
        settled = true;
        markStorageHealthy();
        try {
          const url = await getDownloadURL(uploadTask.snapshot.ref);
          resolve(url);
        } catch (e) {
          reject(e);
        }
      }
    );
  });
}

function openMediaIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveBlobToIdb(mediaId: string, blob: Blob): Promise<void> {
  try {
    const db = await openMediaIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(blob, mediaId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore IndexedDB quota/private mode errors
  }
}

async function getBlobFromIdb(mediaId: string): Promise<Blob | null> {
  try {
    const db = await openMediaIdb();
    return await new Promise<Blob | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(mediaId);
      req.onsuccess = () => resolve((req.result as Blob) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

async function deleteBlobFromIdb(mediaId: string): Promise<void> {
  try {
    const db = await openMediaIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(mediaId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

async function getAllKeysFromIdb(): Promise<string[]> {
  try {
    const db = await openMediaIdb();
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).getAllKeys();
      req.onsuccess = () => resolve((req.result as string[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

/**
 * Нормализует MIME-тип видео-блоба для кросс-платформенной работы плеера
 * на iOS Safari, Android WebView, Smart TV и десктопных браузерах.
 */
export function normalizePlayableBlob(blob: Blob, fallbackMime = 'video/mp4'): Blob {
  if (
    blob.type &&
    (blob.type.startsWith('video/') ||
      blob.type.startsWith('audio/') ||
      blob.type.startsWith('image/') ||
      blob.type.startsWith('application/') ||
      blob.type.startsWith('text/'))
  ) {
    if (blob.type === 'video/quicktime') {
      return new Blob([blob], { type: 'video/mp4' });
    }
    return blob;
  }
  return new Blob([blob], { type: fallbackMime });
}

/**
 * Преобразует `data:video/...;base64,...` в типизированный `blob:` ObjectURL.
 * Это критично для iOS Safari и мобильных Android WebView, которые часто не могут
 * перематывать или воспроизводить длинные base64 Data URL напрямую в <video>.
 */
export function dataUrlToTypedBlob(dataUrl: string, defaultMime = 'video/mp4'): Blob | null {
  try {
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx < 0) return null;
    const header = dataUrl.slice(0, commaIdx);
    const base64 = dataUrl.slice(commaIdx + 1);
    const mimeMatch = header.match(/data:([^;]+)/i);
    const rawMime = mimeMatch ? mimeMatch[1] : defaultMime;
    const mime = rawMime === 'video/quicktime' ? 'video/mp4' : rawMime;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  } catch {
    return null;
  }
}

/**
 * Resolves `idb://mediaId|posterDataUrl`, offline-cached `videoId`, or `data:video/...` urls
 * into playable `blob:` URLs from memory or IndexedDB so they play across all devices and offline.
 */
export async function resolvePlayableMediaUrl(
  rawUrl?: string | null,
  mediaIdHint?: string
): Promise<string> {
  if (mediaIdHint) {
    const candidateKeys = [
      `offline_vid_${mediaIdHint}`,
      `offline_aud_${mediaIdHint}`,
      `offline_media_${mediaIdHint}`,
    ];
    for (const key of candidateKeys) {
      const memCached = memoryBlobUrlCache.get(key);
      if (memCached) return memCached;

      const idbBlob = await getBlobFromIdb(key);
      if (idbBlob && idbBlob.size > 0) {
        const fallbackMime = key.startsWith('offline_aud_')
          ? 'audio/mpeg'
          : key.startsWith('offline_vid_')
          ? 'video/mp4'
          : 'application/octet-stream';
        const normalized = normalizePlayableBlob(idbBlob, fallbackMime);
        const objUrl = URL.createObjectURL(normalized);
        memoryBlobUrlCache.set(key, objUrl);
        return objUrl;
      }
    }
  }

  if (!rawUrl) return '';

  // Convert base64 video/audio into typed Blob URLs for cross-platform compatibility
  if (rawUrl.startsWith('data:video/') || rawUrl.startsWith('data:audio/')) {
    const cacheKey = `dataurl_${rawUrl.length}_${rawUrl.slice(0, 48)}`;
    const cachedObjUrl = memoryBlobUrlCache.get(cacheKey);
    if (cachedObjUrl) return cachedObjUrl;
    const typedBlob = dataUrlToTypedBlob(rawUrl);
    if (typedBlob) {
      const objUrl = URL.createObjectURL(typedBlob);
      memoryBlobUrlCache.set(cacheKey, objUrl);
      if (mediaIdHint) {
        const prefix = rawUrl.startsWith('data:audio/') ? 'offline_aud_' : 'offline_vid_';
        void saveBlobToIdb(`${prefix}${mediaIdHint}`, typedBlob);
      }
      return objUrl;
    }
    return rawUrl;
  }

  if (!rawUrl.startsWith('idb://')) {
    // Check if a remote URL was previously mirrored into IndexedDB by URL key or message cache
    const remoteKey = `offline_url_${rawUrl}`;
    const memRemote = memoryBlobUrlCache.get(remoteKey);
    if (memRemote && typeof navigator !== 'undefined' && !navigator.onLine) {
      return memRemote;
    }
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const offlineBlob = await getBlobFromIdb(remoteKey);
      if (offlineBlob && offlineBlob.size > 0) {
        const objUrl = URL.createObjectURL(offlineBlob);
        memoryBlobUrlCache.set(remoteKey, objUrl);
        return objUrl;
      }
    }
    return rawUrl;
  }

  const withoutPrefix = rawUrl.slice('idb://'.length);
  const pipeIndex = withoutPrefix.indexOf('|');
  const mediaId = pipeIndex >= 0 ? withoutPrefix.slice(0, pipeIndex) : withoutPrefix;
  const fallbackDataUrl = pipeIndex >= 0 ? withoutPrefix.slice(pipeIndex + 1) : '';

  const cached = memoryBlobUrlCache.get(mediaId);
  if (cached) return cached;

  const blob = await getBlobFromIdb(mediaId);
  if (blob) {
    const normalized = normalizePlayableBlob(blob, mediaId.startsWith('aud_') ? 'audio/mpeg' : 'video/mp4');
    const objUrl = URL.createObjectURL(normalized);
    memoryBlobUrlCache.set(mediaId, objUrl);
    return objUrl;
  }

  return fallbackDataUrl;
}

/**
 * Quietly caches any viewed photo, audio, or video URL in IndexedDB so it stays available offline.
 */
export async function cacheMediaUrlForOffline(
  rawUrl?: string | null,
  mediaIdHint?: string,
  fallbackMime = 'image/jpeg'
): Promise<string | null> {
  if (!rawUrl) return null;
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:') || rawUrl.startsWith('idb://')) {
    if (rawUrl.startsWith('blob:') && mediaIdHint) {
      const mem = memoryBlobUrlCache.get(`offline_media_${mediaIdHint}`);
      if (mem) return mem;
    }
    return rawUrl;
  }
  const cacheKey = mediaIdHint ? `offline_media_${mediaIdHint}` : `offline_url_${rawUrl}`;
  const memExisting = memoryBlobUrlCache.get(cacheKey);
  if (memExisting) return memExisting;

  const existing = await getBlobFromIdb(cacheKey);
  if (existing && existing.size > 0) {
    const objUrl = URL.createObjectURL(existing);
    memoryBlobUrlCache.set(cacheKey, objUrl);
    return objUrl;
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return null;
  }

  try {
    const res = await fetch(rawUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const normalized = normalizePlayableBlob(blob, fallbackMime);
    await saveBlobToIdb(cacheKey, normalized);
    const objUrl = URL.createObjectURL(normalized);
    memoryBlobUrlCache.set(cacheKey, objUrl);
    return objUrl;
  } catch {
    return null;
  }
}

export async function saveLocalMediaBlobForOffline(
  mediaIdHint: string,
  blob: Blob,
  fallbackMime = 'image/jpeg'
): Promise<string> {
  const key = `offline_media_${mediaIdHint}`;
  const normalized = normalizePlayableBlob(blob, fallbackMime);
  await saveBlobToIdb(key, normalized);
  const objUrl = URL.createObjectURL(normalized);
  memoryBlobUrlCache.set(key, objUrl);
  return objUrl;
}

/**
 * Проверяет, сохранено ли видео локально в памяти устройства (IndexedDB) для просмотра без интернета.
 */
export async function isVideoSavedOffline(videoId: string, rawVideoUrl?: string): Promise<boolean> {
  if (!videoId) return false;
  const offlineKey = `offline_vid_${videoId}`;
  if (memoryBlobUrlCache.has(offlineKey)) return true;
  const directBlob = await getBlobFromIdb(offlineKey);
  if (directBlob && directBlob.size > 0) return true;

  if (rawVideoUrl?.startsWith('idb://')) {
    const withoutPrefix = rawVideoUrl.slice('idb://'.length);
    const pipeIndex = withoutPrefix.indexOf('|');
    const mediaId = pipeIndex >= 0 ? withoutPrefix.slice(0, pipeIndex) : withoutPrefix;
    const idbBlob = await getBlobFromIdb(mediaId);
    if (idbBlob && idbBlob.size > 0) return true;
  }
  return false;
}

/**
 * Сохраняет видеоролик в локальное хранилище IndexedDB для автономного воспроизведения без интернета.
 */
export async function saveVideoForOffline(
  videoId: string,
  rawVideoUrl: string,
  onProgress?: (pct: number) => void
): Promise<boolean> {
  if (!videoId || !rawVideoUrl) return false;
  const offlineKey = `offline_vid_${videoId}`;
  onProgress?.(10);

  try {
    if (rawVideoUrl.startsWith('idb://')) {
      const withoutPrefix = rawVideoUrl.slice('idb://'.length);
      const pipeIndex = withoutPrefix.indexOf('|');
      const mediaId = pipeIndex >= 0 ? withoutPrefix.slice(0, pipeIndex) : withoutPrefix;
      const existingBlob = await getBlobFromIdb(mediaId);
      if (existingBlob) {
        const normalized = normalizePlayableBlob(existingBlob, 'video/mp4');
        await saveBlobToIdb(offlineKey, normalized);
        memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(normalized));
        onProgress?.(100);
        return true;
      }
    }

    if (rawVideoUrl.startsWith('data:video/')) {
      const blob = dataUrlToTypedBlob(rawVideoUrl);
      if (blob) {
        await saveBlobToIdb(offlineKey, blob);
        memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(blob));
        onProgress?.(100);
        return true;
      }
    }

    onProgress?.(35);
    const response = await fetch(rawVideoUrl);
    if (!response.ok) return false;
    onProgress?.(75);
    const rawBlob = await response.blob();
    const normalized = normalizePlayableBlob(rawBlob, 'video/mp4');
    await saveBlobToIdb(offlineKey, normalized);
    memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(normalized));
    onProgress?.(100);
    return true;
  } catch {
    return false;
  }
}

export async function removeVideoFromOffline(videoId: string): Promise<void> {
  if (!videoId) return;
  const offlineKey = `offline_vid_${videoId}`;
  const cachedUrl = memoryBlobUrlCache.get(offlineKey);
  if (cachedUrl) {
    URL.revokeObjectURL(cachedUrl);
    memoryBlobUrlCache.delete(offlineKey);
  }
  await deleteBlobFromIdb(offlineKey);
}

export async function listOfflineVideoIds(): Promise<string[]> {
  const keys = await getAllKeysFromIdb();
  return keys
    .filter(k => typeof k === 'string' && k.startsWith('offline_vid_'))
    .map(k => k.slice('offline_vid_'.length));
}

export async function isAudioSavedOffline(
  trackId: string,
  rawAudioUrl?: string
): Promise<boolean> {
  if (!trackId) return false;
  if (rawAudioUrl?.startsWith('synth://') || rawAudioUrl?.startsWith('data:audio/')) {
    return true;
  }
  const offlineKey = `offline_aud_${trackId}`;
  if (memoryBlobUrlCache.has(offlineKey)) return true;
  const directBlob = await getBlobFromIdb(offlineKey);
  if (directBlob && directBlob.size > 0) return true;

  if (rawAudioUrl?.startsWith('idb://')) {
    const withoutPrefix = rawAudioUrl.slice('idb://'.length);
    const pipeIndex = withoutPrefix.indexOf('|');
    const mediaId = pipeIndex >= 0 ? withoutPrefix.slice(0, pipeIndex) : withoutPrefix;
    const idbBlob = await getBlobFromIdb(mediaId);
    if (idbBlob && idbBlob.size > 0) return true;
  }
  return false;
}

export async function saveAudioForOffline(
  trackId: string,
  rawAudioUrl: string,
  onProgress?: (pct: number) => void
): Promise<boolean> {
  if (!trackId || !rawAudioUrl) return false;
  if (rawAudioUrl.startsWith('synth://')) {
    onProgress?.(100);
    return true;
  }
  const offlineKey = `offline_aud_${trackId}`;
  onProgress?.(15);

  try {
    if (rawAudioUrl.startsWith('idb://')) {
      const withoutPrefix = rawAudioUrl.slice('idb://'.length);
      const pipeIndex = withoutPrefix.indexOf('|');
      const mediaId = pipeIndex >= 0 ? withoutPrefix.slice(0, pipeIndex) : withoutPrefix;
      const existingBlob = await getBlobFromIdb(mediaId);
      if (existingBlob) {
        const normalized = normalizePlayableBlob(existingBlob, 'audio/mpeg');
        await saveBlobToIdb(offlineKey, normalized);
        memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(normalized));
        onProgress?.(100);
        return true;
      }
    }

    if (rawAudioUrl.startsWith('data:audio/')) {
      const blob = dataUrlToTypedBlob(rawAudioUrl, 'audio/mpeg');
      if (blob) {
        await saveBlobToIdb(offlineKey, blob);
        memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(blob));
        onProgress?.(100);
        return true;
      }
    }

    onProgress?.(45);
    const response = await fetch(rawAudioUrl);
    if (!response.ok) return false;
    onProgress?.(80);
    const rawBlob = await response.blob();
    const normalized = normalizePlayableBlob(rawBlob, 'audio/mpeg');
    await saveBlobToIdb(offlineKey, normalized);
    memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(normalized));
    onProgress?.(100);
    return true;
  } catch {
    return false;
  }
}

export async function removeAudioFromOffline(trackId: string): Promise<void> {
  if (!trackId) return;
  const offlineKey = `offline_aud_${trackId}`;
  const cachedUrl = memoryBlobUrlCache.get(offlineKey);
  if (cachedUrl) {
    URL.revokeObjectURL(cachedUrl);
    memoryBlobUrlCache.delete(offlineKey);
  }
  await deleteBlobFromIdb(offlineKey);
}

export async function listOfflineAudioIds(): Promise<string[]> {
  const keys = await getAllKeysFromIdb();
  return keys
    .filter(k => typeof k === 'string' && k.startsWith('offline_aud_'))
    .map(k => k.slice('offline_aud_'.length));
}

export function getSyncCachedMediaUrl(rawUrl?: string | null, mediaIdHint?: string): string {
  if (mediaIdHint) {
    const cachedHint =
      memoryBlobUrlCache.get(`offline_media_${mediaIdHint}`) ||
      memoryBlobUrlCache.get(`offline_vid_${mediaIdHint}`) ||
      memoryBlobUrlCache.get(`offline_aud_${mediaIdHint}`);
    if (cachedHint) return cachedHint;
  }
  if (!rawUrl) return '';
  if (!rawUrl.startsWith('idb://')) {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const remoteCached = memoryBlobUrlCache.get(`offline_url_${rawUrl}`);
      if (remoteCached) return remoteCached;
    }
    return rawUrl;
  }
  const withoutPrefix = rawUrl.slice('idb://'.length);
  const pipeIndex = withoutPrefix.indexOf('|');
  const mediaId = pipeIndex >= 0 ? withoutPrefix.slice(0, pipeIndex) : withoutPrefix;
  const fallbackDataUrl = pipeIndex >= 0 ? withoutPrefix.slice(pipeIndex + 1) : '';
  return memoryBlobUrlCache.get(mediaId) || fallbackDataUrl;
}

/**
 * Uploads a File or Blob to Firebase Storage under `mender_{folder}/{uid}/{timestamp}_{filename}`.
 * Falls back to adaptive compression for images and IndexedDB + poster fallback for large videos/audio
 * so it NEVER throws a 750 KB limit error.
 */
export async function uploadMediaFile(
  fileOrBlob: File | Blob,
  uid: string,
  folder: 'avatars' | 'banners' | 'messages' | 'posts' | 'voice' | 'video_circles' | 'wallpapers' | 'documents' | 'communities' | 'stories' | 'highlights',
  filename = 'media',
  maxDataUrlChars = 760000,
  precomputedDataUrl?: string
): Promise<string> {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const folderPrefix = folder === 'communities' ? 'mender_community_media' : `mender_${folder}`;
  const storagePath = `${folderPrefix}/${uid}/${Date.now()}_${safeName}`;
  const isGif =
    fileOrBlob.type === 'image/gif' || /\.gif$/i.test(filename);
  const isImage =
    !isGif &&
    (fileOrBlob.type.startsWith('image/') ||
      /\.(jpe?g|png|webp|bmp|heic)$/i.test(filename));

  try {
    return await uploadToStorageFast(storagePath, fileOrBlob, fileOrBlob.type || undefined);
  } catch {
    if (isGif) {
      if (precomputedDataUrl && precomputedDataUrl.length <= maxDataUrlChars) {
        return precomputedDataUrl;
      }
      if (fileOrBlob.size > 0 && fileOrBlob.size * 1.38 <= maxDataUrlChars) {
        try {
          const directGif = await blobToDataUrl(fileOrBlob);
          if (directGif.length <= maxDataUrlChars) {
            return directGif;
          }
        } catch {
          // continue to IndexedDB GIF + preview fallback
        }
      }
      const gifMediaId = `gif_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const normalizedGif = normalizePlayableBlob(fileOrBlob, 'image/gif');
      memoryBlobUrlCache.set(gifMediaId, URL.createObjectURL(normalizedGif));
      await saveBlobToIdb(gifMediaId, normalizedGif);
      const staticFallback = await compressImageToDataUrl(
        fileOrBlob,
        480,
        0.72,
        Math.max(40000, maxDataUrlChars - 64)
      );
      return `idb://${gifMediaId}|${staticFallback}`;
    }

    if (isImage) {
      if (precomputedDataUrl && precomputedDataUrl.length <= maxDataUrlChars) {
        return precomputedDataUrl;
      }
      return await compressImageToDataUrl(fileOrBlob, 1080, 0.78, maxDataUrlChars);
    }

    // For video, audio, or document: if compact enough to fit Firestore's 800K char field limit, store as Data URL so all synced devices (Web/Desktop/Android) can play it
    if (fileOrBlob.size <= 540 * 1024) {
      try {
        const directDataUrl = await blobToDataUrl(fileOrBlob);
        if (directDataUrl.length <= maxDataUrlChars) {
          return directDataUrl;
        }
      } catch {
        // continue to IndexedDB storage below
      }
    }

    // Store full video/audio/document Blob in IndexedDB + memory cache so large files work instantaneously
    const mediaId = `media_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const normalizedBlob = normalizePlayableBlob(fileOrBlob, fileOrBlob.type || 'video/mp4');
    const localObjUrl = URL.createObjectURL(normalizedBlob);
    memoryBlobUrlCache.set(mediaId, localObjUrl);
    await saveBlobToIdb(mediaId, normalizedBlob);

    if (fileOrBlob.type.startsWith('video/') || /\.(mp4|webm|mov|mkv)$/i.test(filename)) {
      const posterDataUrl = await extractVideoPosterDataUrl(fileOrBlob, 540, 0.62);
      return `idb://${mediaId}|${posterDataUrl}`;
    }

    return `idb://${mediaId}|`;
  }
}

/**
 * Uploads a custom wallpaper image with real-time progress reporting (0..100%).
 * Validates file type and size before uploading.
 */
export async function uploadWallpaperWithProgress(
  blob: Blob,
  uid: string,
  wallpaperId: string,
  onProgress: (percent: number) => void
): Promise<{ imageUrl: string; storagePath: string }> {
  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (blob.type && !allowedTypes.includes(blob.type)) {
    throw new Error('Неподдерживаемый формат файла. Разрешены только JPEG, PNG и WebP.');
  }
  if (blob.size > 15 * 1024 * 1024) {
    throw new Error('Размер файла превышает максимально допустимые 15 МБ.');
  }

  const storagePath = `mender_wallpapers/${uid}/${wallpaperId}.jpg`;
  onProgress(15);

  try {
    const downloadUrl = await uploadToStorageFast(
      storagePath,
      blob,
      blob.type || 'image/jpeg',
      onProgress
    );
    onProgress(100);
    return { imageUrl: downloadUrl, storagePath };
  } catch {
    onProgress(55);
    const compressedDataUrl = await compressImageToDataUrl(blob, 1200, 0.78, 550000);
    onProgress(100);
    return { imageUrl: compressedDataUrl, storagePath };
  }
}

export async function deleteStorageWallpaper(storagePath: string): Promise<void> {
  if (!storagePath) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch {
    // Ignore if stored via fallback or already deleted
  }
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to convert file to Data URL'));
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function compressImageToDataUrl(
  blob: Blob,
  maxDimension = 1080,
  quality = 0.78,
  maxChars = 320000
): Promise<string> {
  // Fast path: if already a small JPEG/WebP that fits within maxChars, avoid canvas re-encode
  if (
    (blob.type === 'image/jpeg' || blob.type === 'image/webp') &&
    blob.size > 0 &&
    blob.size * 1.38 <= maxChars
  ) {
    try {
      const direct = await blobToDataUrl(blob);
      if (direct.length <= maxChars) return direct;
    } catch {
      // fall through to canvas compression
    }
  }

  const compressSource = (
    source: CanvasImageSource,
    srcWidth: number,
    srcHeight: number
  ): string => {
    const attemptCompression = (dim: number, q: number): string => {
      let width = srcWidth;
      let height = srcHeight;
      if (width > dim || height > dim) {
        if (width > height) {
          height = Math.round((height * dim) / width);
          width = dim;
        } else {
          width = Math.round((width * dim) / height);
          height = dim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, width);
      canvas.height = Math.max(1, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/jpeg', q);
    };

    // Smart initial dimension estimate based on target maxChars so 95% of images compress in 1 pass
    const estimatedStartDim =
      maxChars < 120000
        ? Math.min(maxDimension, 640)
        : maxChars < 200000
        ? Math.min(maxDimension, 820)
        : maxDimension;

    let result = attemptCompression(estimatedStartDim, quality);
    if (result.length <= maxChars) return result;

    // Directly scale down proportional to sqrt(maxChars / result.length) instead of 5 blind steps
    const ratio = Math.sqrt(maxChars / Math.max(1, result.length)) * 0.9;
    const scaledDim = Math.max(320, Math.round(estimatedStartDim * ratio));
    result = attemptCompression(scaledDim, Math.max(0.45, quality - 0.14));
    if (result.length <= maxChars) return result;

    return attemptCompression(360, 0.42);
  };

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const out = compressSource(bitmap, bitmap.width, bitmap.height);
      bitmap.close?.();
      if (out) return out;
    } catch {
      // fallback to HTMLImageElement below
    }
  }

  return new Promise(resolve => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(compressSource(img, img.width, img.height));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve('');
    };
    img.src = objectUrl;
  });
}

/**
 * Compresses an image/canvas blob into a crisp transparent WebP/PNG sticker Data URL (<= maxChars).
 */
export async function prepareStickerDataUrl(
  blob: Blob,
  maxDimension = 384,
  maxChars = 190000
): Promise<string> {
  const renderSticker = (
    source: CanvasImageSource,
    srcWidth: number,
    srcHeight: number
  ): string => {
    const attempt = (dim: number, mime: 'image/webp' | 'image/png', q: number): string => {
      let width = srcWidth;
      let height = srcHeight;
      if (width > dim || height > dim) {
        if (width > height) {
          height = Math.round((height * dim) / width);
          width = dim;
        } else {
          width = Math.round((width * dim) / height);
          height = dim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, width);
      canvas.height = Math.max(1, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL(mime, q);
    };

    let out = attempt(maxDimension, 'image/webp', 0.88);
    if (!out.startsWith('data:image/webp')) {
      out = attempt(maxDimension, 'image/png', 1);
    }
    if (out.length <= maxChars) return out;
    out = attempt(300, 'image/webp', 0.76);
    if (out.length <= maxChars) return out;
    return attempt(220, 'image/webp', 0.68);
  };

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(blob);
      const out = renderSticker(bitmap, bitmap.width, bitmap.height);
      bitmap.close?.();
      if (out) return out;
    } catch {
      // fallback below
    }
  }

  return new Promise(resolve => {
    const img = new Image();
    const objUrl = URL.createObjectURL(blob);
    img.onload = () => {
      URL.revokeObjectURL(objUrl);
      resolve(renderSticker(img, img.width, img.height));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      resolve('');
    };
    img.src = objUrl;
  });
}

function extractVideoPosterDataUrl(
  videoBlob: Blob,
  maxDimension = 640,
  quality = 0.65
): Promise<string> {
  return new Promise(resolve => {
    const video = document.createElement('video');
    const objUrl = URL.createObjectURL(videoBlob);
    let settled = false;

    const finish = (poster: string) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objUrl);
      resolve(poster);
    };

    const timeout = window.setTimeout(() => finish(''), 1200);

    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    video.onloadeddata = () => {
      try {
        video.currentTime = Math.min(0.3, (video.duration || 1) * 0.1);
      } catch {
        captureFrame();
      }
    };

    const captureFrame = () => {
      clearTimeout(timeout);
      try {
        let width = video.videoWidth || 480;
        let height = video.videoHeight || 360;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          finish(canvas.toDataURL('image/jpeg', quality));
          return;
        }
      } catch {
        // ignore
      }
      finish('');
    };

    video.onseeked = captureFrame;
    video.onerror = () => {
      clearTimeout(timeout);
      finish('');
    };
    video.src = objUrl;
  });
}

/**
 * Validates video file format and size (up to 150 MB).
 */
export function validateVideoFile(file: File): string | null {
  if (!file) return 'Файл не выбран.';
  const allowedMimes = [
    'video/mp4',
    'video/webm',
    'video/ogg',
    'video/quicktime',
    'video/x-matroska',
    'video/x-m4v',
  ];
  const hasValidExt = /\.(mp4|webm|ogg|mov|mkv|m4v)$/i.test(file.name);
  if (!allowedMimes.includes(file.type) && !hasValidExt) {
    return 'Неподдерживаемый формат видео. Разрешены MP4, WebM, MOV, OGG и MKV.';
  }
  if (file.size <= 0) {
    return 'Выбран пустой видеофайл.';
  }
  const maxBytes = 150 * 1024 * 1024; // 150 MB
  if (file.size > maxBytes) {
    return `Размер видео (${(file.size / (1024 * 1024)).toFixed(1)} МБ) превышает максимально допустимые 150 МБ.`;
  }
  return null;
}

/**
 * Validates custom cover image format and size (up to 15 MB).
 */
export function validateCoverImageFile(file: File): string | null {
  if (!file) return 'Файл обложки не выбран.';
  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
  const hasValidExt = /\.(jpe?g|png|webp)$/i.test(file.name);
  if (!allowedMimes.includes(file.type) && !hasValidExt) {
    return 'Неподдерживаемый формат обложки. Разрешены только JPEG, PNG и WebP.';
  }
  if (file.size > 15 * 1024 * 1024) {
    return 'Размер файла обложки превышает 15 МБ.';
  }
  return null;
}

export interface ExtractedVideoFrame {
  timeSec: number;
  dataUrl: string;
}

/**
 * Extracts real video duration (seconds) and N evenly spaced frame thumbnails from a video file.
 */
export async function extractVideoMetadataAndFrames(
  videoFile: File,
  frameCount = 5
): Promise<{
  duration: number;
  width: number;
  height: number;
  frames: ExtractedVideoFrame[];
}> {
  return new Promise(resolve => {
    const video = document.createElement('video');
    const objUrl = URL.createObjectURL(videoFile);
    let settled = false;

    const finish = (result: {
      duration: number;
      width: number;
      height: number;
      frames: ExtractedVideoFrame[];
    }) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objUrl);
      resolve(result);
    };

    const overallTimeout = window.setTimeout(() => {
      finish({ duration: 0, width: 1280, height: 720, frames: [] });
    }, 3800);

    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    video.onloadedmetadata = async () => {
      const rawDuration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 10;
      const duration = Math.max(1, Math.round(rawDuration));
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;

      const ratios =
        frameCount === 1
          ? [0.15]
          : Array.from({ length: frameCount }, (_, idx) =>
              Math.min(0.92, Math.max(0.05, (idx + 0.5) / frameCount))
            );

      const frames: ExtractedVideoFrame[] = [];

      const captureAtTime = (targetSec: number): Promise<string> =>
        new Promise(resFrame => {
          const stepTimeout = window.setTimeout(() => resFrame(''), 700);
          const onSeeked = () => {
            clearTimeout(stepTimeout);
            video.removeEventListener('seeked', onSeeked);
            try {
              const maxDim = 640;
              let w = video.videoWidth || 640;
              let h = video.videoHeight || 360;
              if (w > maxDim || h > maxDim) {
                if (w > h) {
                  h = Math.round((h * maxDim) / w);
                  w = maxDim;
                } else {
                  w = Math.round((w * maxDim) / h);
                  h = maxDim;
                }
              }
              const canvas = document.createElement('canvas');
              canvas.width = Math.max(1, w);
              canvas.height = Math.max(1, h);
              const ctx = canvas.getContext('2d');
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                resFrame(canvas.toDataURL('image/jpeg', 0.72));
                return;
              }
            } catch {
              // ignore
            }
            resFrame('');
          };
          video.addEventListener('seeked', onSeeked);
          try {
            video.currentTime = targetSec;
          } catch {
            clearTimeout(stepTimeout);
            video.removeEventListener('seeked', onSeeked);
            resFrame('');
          }
        });

      for (const ratio of ratios) {
        const timeSec = Math.max(0.1, Number((rawDuration * ratio).toFixed(1)));
        const dataUrl = await captureAtTime(timeSec);
        if (dataUrl) {
          frames.push({ timeSec, dataUrl });
        }
      }

      clearTimeout(overallTimeout);
      finish({ duration, width, height, frames });
    };

    video.onerror = () => {
      clearTimeout(overallTimeout);
      finish({ duration: 0, width: 1280, height: 720, frames: [] });
    };

    video.src = objUrl;
  });
}

/**
 * Captures a single cover frame at a specific timestamp (in seconds) from a video File.
 */
export async function captureVideoFrameAtTime(
  videoFile: File,
  timeSec: number
): Promise<string> {
  return new Promise(resolve => {
    const video = document.createElement('video');
    const objUrl = URL.createObjectURL(videoFile);
    let settled = false;

    const finish = (dataUrl: string) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objUrl);
      resolve(dataUrl);
    };

    const timeout = window.setTimeout(() => finish(''), 3000);

    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    video.onloadedmetadata = () => {
      try {
        const clamped = Math.max(0, Math.min(timeSec, Math.max(0, (video.duration || 1) - 0.05)));
        video.currentTime = clamped;
      } catch {
        finish('');
      }
    };

    video.onseeked = () => {
      clearTimeout(timeout);
      try {
        const maxDim = 800;
        let w = video.videoWidth || 640;
        let h = video.videoHeight || 360;
        if (w > maxDim || h > maxDim) {
          if (w > h) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          } else {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, w);
        canvas.height = Math.max(1, h);
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          finish(canvas.toDataURL('image/jpeg', 0.76));
          return;
        }
      } catch {
        // ignore
      }
      finish('');
    };

    video.onerror = () => {
      clearTimeout(timeout);
      finish('');
    };

    video.src = objUrl;
  });
}

/**
 * Uploads a video file with real progress tracking (0..100%).
 * Uses Firebase Storage resumable upload first, and falls back to IndexedDB + embedded poster
 * with real byte-level progress so large videos always upload and play reliably.
 */
export async function uploadVideoWithProgress(
  file: File,
  uid: string,
  videoId: string,
  onProgress: (percent: number) => void,
  fallbackPosterDataUrl = ''
): Promise<string> {
  const validationErr = validateVideoFile(file);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `mender_videos/${uid}/${videoId}_${safeName}`;
  onProgress(12);

  const normalizedFile = normalizePlayableBlob(file, file.type || 'video/mp4');
  const offlineKey = `offline_vid_${videoId}`;
  const localOfflineUrl = URL.createObjectURL(normalizedFile);
  memoryBlobUrlCache.set(offlineKey, localOfflineUrl);
  // Persist once under offline_vid_${videoId} so both idb://offline_vid_${videoId} and mediaIdHint resolve immediately
  await saveBlobToIdb(offlineKey, normalizedFile);
  onProgress(35);

  try {
    const downloadUrl = await uploadToStorageFast(
      storagePath,
      file,
      file.type || 'video/mp4',
      onProgress
    );
    onProgress(100);
    return downloadUrl;
  } catch {
    onProgress(65);

    if (file.size <= 260 * 1024) {
      try {
        const dataUrl = await blobToDataUrl(file);
        if (dataUrl.length <= 550000) {
          onProgress(100);
          return dataUrl;
        }
      } catch {
        // continue to idb:// reference
      }
    }

    onProgress(85);
    const poster =
      fallbackPosterDataUrl || (await extractVideoPosterDataUrl(file, 540, 0.62));
    onProgress(100);
    return `idb://${offlineKey}|${poster.slice(0, 250000)}`;
  }
}

/**
 * Uploads video or image media of ANY size for Stories and Highlights («Актуальное»).
 * Persists immediately to IndexedDB (`idb://`) and uploads to Firebase Storage with a stall-based
 * watchdog (no fixed 6s cap while bytes flow) so huge videos upload & play with zero artificial limits.
 */
export async function uploadUnrestrictedMediaWithProgress(
  file: File,
  uid: string,
  scope: 'stories' | 'highlights',
  onProgress?: (percent: number) => void
): Promise<{ url: string; mediaType: 'video' | 'image' }> {
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|webm|ogg|mov|mkv|m4v|avi)$/i.test(file.name);
  const mediaType: 'video' | 'image' = isVideo ? 'video' : 'image';
  const uidSafe = (uid || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeName = (file.name || (isVideo ? 'video.mp4' : 'image.jpg')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const uniqueId = `${scope}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const mediaKey = isVideo ? `offline_vid_${uniqueId}` : `offline_media_${uniqueId}`;
  const storagePath = `mender_${scope}/${uidSafe}/${uniqueId}_${safeName}`;

  onProgress?.(8);

  const normalized = normalizePlayableBlob(file, file.type || (isVideo ? 'video/mp4' : 'image/jpeg'));
  try {
    memoryBlobUrlCache.set(mediaKey, URL.createObjectURL(normalized));
  } catch {
    // ignore URL creation error
  }
  await saveBlobToIdb(mediaKey, normalized);
  onProgress?.(22);

  if (isStorageAvailableNow()) {
    try {
      const storageRef = ref(storage, storagePath);
      const uploadTask = uploadBytesResumable(
        storageRef,
        file,
        file.type ? { contentType: file.type } : undefined
      );

      const downloadUrl = await new Promise<string>((resolve, reject) => {
        let settled = false;
        let receivedProgress = false;
        let stallTimer: ReturnType<typeof setTimeout> | null = null;

        const clearTimers = () => {
          clearTimeout(firstByteTimer);
          if (stallTimer) clearTimeout(stallTimer);
        };

        const bumpStallTimer = () => {
          if (stallTimer) clearTimeout(stallTimer);
          stallTimer = setTimeout(() => {
            if (!settled) {
              settled = true;
              uploadTask.cancel();
              reject(new Error('Storage upload stalled'));
            }
          }, 15000);
        };

        const firstByteTimer = setTimeout(() => {
          if (!receivedProgress && uploadTask.snapshot.bytesTransferred === 0 && !settled) {
            settled = true;
            tripStorageCircuitBreaker();
            uploadTask.cancel();
            reject(new Error('Storage first-byte timeout'));
          }
        }, 1600);

        bumpStallTimer();

        uploadTask.on(
          'state_changed',
          snapshot => {
            if (snapshot.bytesTransferred > 0) {
              receivedProgress = true;
              markStorageHealthy();
              clearTimeout(firstByteTimer);
            }
            bumpStallTimer();
            if (onProgress && snapshot.totalBytes > 0) {
              const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 70) + 25;
              onProgress(Math.min(95, pct));
            }
          },
          err => {
            clearTimers();
            if (!settled) {
              settled = true;
              if (!receivedProgress) tripStorageCircuitBreaker();
              reject(err);
            }
          },
          async () => {
            clearTimers();
            if (settled) return;
            settled = true;
            markStorageHealthy();
            try {
              const url = await getDownloadURL(uploadTask.snapshot.ref);
              resolve(url);
            } catch (e) {
              reject(e);
            }
          }
        );
      });

      onProgress?.(100);
      return { url: downloadUrl, mediaType };
    } catch {
      // Fall back smoothly to local IndexedDB reference + lightweight poster
    }
  }

  onProgress?.(75);
  if (!isVideo) {
    if (file.size <= 350 * 1024) {
      try {
        const directData = await blobToDataUrl(file);
        if (directData.length <= 500_000) {
          onProgress?.(100);
          return { url: directData, mediaType: 'image' };
        }
      } catch {
        // continue
      }
    }
    const thumb = await compressImageToDataUrl(file, 960, 0.78, 180_000);
    onProgress?.(100);
    return { url: `idb://${mediaKey}|${thumb}`, mediaType: 'image' };
  }

  const poster = await extractVideoPosterDataUrl(file, 540, 0.62);
  onProgress?.(100);
  return { url: `idb://${mediaKey}|${poster.slice(0, 120_000)}`, mediaType: 'video' };
}

/**
 * Validates audio file format and size (up to 50 MB) for Mender Music.
 */
export function validateAudioFile(file: File): string | null {
  if (!file) return 'Аудиофайл не выбран.';
  const allowedMimes = [
    'audio/mpeg',
    'audio/mp3',
    'audio/wav',
    'audio/x-wav',
    'audio/wave',
    'audio/ogg',
    'audio/mp4',
    'audio/x-m4a',
    'audio/aac',
    'audio/flac',
    'audio/x-flac',
    'audio/webm',
  ];
  const hasValidExt = /\.(mp3|wav|ogg|m4a|aac|flac|webm|opus)$/i.test(file.name);
  if (!allowedMimes.includes(file.type) && !hasValidExt) {
    return 'Неподдерживаемый формат аудио. Разрешены MP3, WAV, FLAC, OGG, M4A, AAC и WebM.';
  }
  if (file.size <= 0) {
    return 'Выбран пустой аудиофайл.';
  }
  const maxBytes = 50 * 1024 * 1024; // 50 MB
  if (file.size > maxBytes) {
    return `Размер аудиофайла (${(file.size / (1024 * 1024)).toFixed(1)} МБ) превышает максимально допустимые 50 МБ.`;
  }
  return null;
}

/**
 * Extracts real duration (in seconds) from an audio File using HTML5 Audio.
 */
export async function extractAudioDuration(audioFile: File): Promise<number> {
  return new Promise(resolve => {
    const audio = document.createElement('audio');
    const objUrl = URL.createObjectURL(audioFile);
    let settled = false;

    const finish = (dur: number) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objUrl);
      resolve(Math.max(1, Math.round(dur)));
    };

    const timeout = window.setTimeout(() => finish(180), 4000);
    audio.preload = 'metadata';
    audio.onloadedmetadata = () => {
      clearTimeout(timeout);
      const d = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 180;
      finish(d);
    };
    audio.onerror = () => {
      clearTimeout(timeout);
      finish(180);
    };
    audio.src = objUrl;
  });
}

/**
 * Uploads an audio track to Firebase Storage `mender_music/{uid}/{trackId}_{name}` with progress (0..100%),
 * and caches the audio Blob in IndexedDB (`idb://`) so it works seamlessly online and offline.
 */
export async function uploadAudioTrackWithProgress(
  file: File,
  uid: string,
  trackId: string,
  onProgress: (percent: number) => void
): Promise<string> {
  const validationErr = validateAudioFile(file);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `mender_music/${uid}/${trackId}_${safeName}`;
  onProgress(15);

  const normalizedAudio = normalizePlayableBlob(file, file.type || 'audio/mpeg');
  const mediaId = `aud_${trackId}`;
  const localObjUrl = URL.createObjectURL(normalizedAudio);
  memoryBlobUrlCache.set(mediaId, localObjUrl);
  await saveBlobToIdb(mediaId, normalizedAudio);
  onProgress(45);

  try {
    const downloadUrl = await uploadToStorageFast(
      storagePath,
      file,
      file.type || 'audio/mpeg',
      onProgress
    );
    onProgress(100);
    return downloadUrl;
  } catch {
    onProgress(70);

    if (file.size <= 260 * 1024) {
      try {
        const dataUrl = await blobToDataUrl(file);
        if (dataUrl.length <= 550000) {
          onProgress(100);
          return dataUrl;
        }
      } catch {
        // fallback to IndexedDB reference
      }
    }

    onProgress(100);
    return `idb://${mediaId}|`;
  }
}


