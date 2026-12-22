import { ref, uploadBytes, uploadBytesResumable, getDownloadURL, deleteObject } from 'firebase/storage';
import { storage } from '../firebase';

const IDB_NAME = 'mender_local_media_db';
const IDB_VERSION = 2;
const IDB_STORE = 'media_blobs';
const IDB_META_STORE = 'offline_meta';
const memoryBlobUrlCache = new Map<string, string>();
const remoteUrlToLocalKeyCache = new Map<string, string>();

export type StorageUploadErrorCode =
  | 'offline'
  | 'permission'
  | 'quota'
  | 'network'
  | 'cors'
  | 'invalid'
  | 'unknown';

export class StorageUploadError extends Error {
  public readonly code: StorageUploadErrorCode;
  public readonly retryable: boolean;
  public readonly rawCode?: string;

  constructor(
    message: string,
    code: StorageUploadErrorCode,
    retryable: boolean,
    rawCode?: string
  ) {
    super(message);
    this.name = 'StorageUploadError';
    this.code = code;
    this.retryable = retryable;
    this.rawCode = rawCode;
  }
}

export interface OfflineMediaMeta {
  id: string;
  localKey: string;
  kind: 'video' | 'reel' | 'story' | 'highlight' | 'post';
  title?: string;
  remoteUrl: string;
  mimeType: string;
  sizeBytes: number;
  posterDataUrl?: string;
  duration?: number;
  authorName?: string;
  savedAtMs: number;
  docSnapshot?: Record<string, unknown>;
}

export interface ResumableUploadOptions {
  stallTimeoutMs?: number;
  maxAttempts?: number;
  shouldAbort?: () => boolean;
  onAttempt?: (attempt: number, maxAttempts: number, err?: StorageUploadError) => void;
}

export function isIdbUrl(url?: string | null): boolean {
  return typeof url === 'string' && url.trim().startsWith('idb://');
}

export function isCloudHttpUrl(url?: string | null): boolean {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return trimmed.startsWith('https://') || trimmed.startsWith('http://');
}

export function extractIdbKey(rawUrl: string): { key: string; poster: string } {
  const withoutPrefix = rawUrl.startsWith('idb://') ? rawUrl.slice('idb://'.length) : rawUrl;
  const pipeIndex = withoutPrefix.indexOf('|');
  return {
    key: pipeIndex >= 0 ? withoutPrefix.slice(0, pipeIndex) : withoutPrefix,
    poster: pipeIndex >= 0 ? withoutPrefix.slice(pipeIndex + 1) : '',
  };
}

function isBrowserOnlineNow(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine !== false;
}

function classifyStorageError(err: unknown): StorageUploadError {
  if (err instanceof StorageUploadError) return err;
  if (!isBrowserOnlineNow()) {
    return new StorageUploadError(
      'Нет подключения к интернету. Видео сохранено в очередь и загрузится при появлении сети.',
      'offline',
      true,
      'offline'
    );
  }
  const e = err as { code?: string; message?: string } | null;
  const rawCode = String(e?.code || '').toLowerCase();
  const message = String(e?.message || '');
  const lowerMsg = message.toLowerCase();

  if (rawCode === 'storage/unauthorized' || rawCode === 'storage/unauthenticated' || lowerMsg.includes('permission')) {
    return new StorageUploadError(
      'Нет прав на загрузку файла в Firebase Storage. Проверьте вход в аккаунт и правила Storage.',
      'permission',
      false,
      rawCode || 'permission'
    );
  }
  if (rawCode === 'storage/quota-exceeded') {
    return new StorageUploadError(
      'Превышена квота Firebase Storage.',
      'quota',
      false,
      rawCode
    );
  }
  if (rawCode === 'storage/invalid-argument' || rawCode === 'storage/invalid-format') {
    return new StorageUploadError(
      'Некорректный формат или параметры файла для загрузки.',
      'invalid',
      false,
      rawCode
    );
  }
  if (lowerMsg.includes('cors')) {
    return new StorageUploadError(
      'Ошибка CORS при обращении к Firebase Storage. Проверьте CORS-конфигурацию бакета.',
      'cors',
      false,
      rawCode || 'cors'
    );
  }
  if (
    rawCode === 'storage/retry-limit-exceeded' ||
    rawCode === 'storage/unknown' ||
    rawCode === 'storage/canceled' ||
    lowerMsg.includes('network') ||
    lowerMsg.includes('stalled') ||
    lowerMsg.includes('failed to fetch') ||
    lowerMsg.includes('timeout')
  ) {
    return new StorageUploadError(
      'Соединение прервалось во время загрузки. Повторная попытка…',
      'network',
      true,
      rawCode || 'network'
    );
  }
  return new StorageUploadError(
    message || 'Не удалось загрузить файл в Firebase Storage.',
    'unknown',
    true,
    rawCode || 'unknown'
  );
}

function waitMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export const VIDEO_FILE_EXTENSIONS_REGEX =
  /\.(mp4|webm|ogg|ogv|mov|mkv|m4v|3gp|3g2|avi|mpeg|mpg|ts|mts|m2ts|flv|wmv|hevc)$/i;

export function isVideoFileOrBlob(fileOrBlob?: Blob | File | null, fileName?: string): boolean {
  if (!fileOrBlob) return false;
  const mime = String(fileOrBlob.type || '').trim().toLowerCase();
  if (mime.startsWith('video/')) return true;
  const resolvedName = fileName ?? (fileOrBlob instanceof File ? fileOrBlob.name : '');
  return Boolean(resolvedName && VIDEO_FILE_EXTENSIONS_REGEX.test(resolvedName));
}

export function normalizeStorageContentType(rawMime?: string | null, filename = ''): string | undefined {
  const cleaned = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (cleaned === 'video/3gpp' || cleaned === 'video/3gpp2') return 'video/mp4';
  if (cleaned === 'audio/x-m4a') return 'audio/m4a';
  if (cleaned === 'audio/x-wav') return 'audio/wav';
  if (cleaned === 'image/jpg') return 'image/jpeg';
  if (
    cleaned &&
    cleaned !== 'application/octet-stream' &&
    (/^(image|video|audio)\/[a-z0-9.+-]+$/.test(cleaned) ||
      /^(application|text)\/[a-z0-9.+-]+$/.test(cleaned))
  ) {
    return cleaned;
  }

  const lower = String(filename || '').toLowerCase();
  if (/\.mp4$|\.m4v$|\.3gp$|\.3g2$|\.hevc$/.test(lower)) return 'video/mp4';
  if (/\.webm$/.test(lower)) return 'video/webm';
  if (/\.mov$/.test(lower)) return 'video/quicktime';
  if (/\.mkv$/.test(lower)) return 'video/x-matroska';
  if (/\.ogg$|\.ogv$/.test(lower)) return 'video/ogg';
  if (/\.avi$/.test(lower)) return 'video/x-msvideo';
  if (/\.mpe?g$/.test(lower)) return 'video/mpeg';
  if (/\.ts$|\.mts$|\.m2ts$/.test(lower)) return 'video/mp2t';
  if (/\.flv$/.test(lower)) return 'video/x-flv';
  if (/\.wmv$/.test(lower)) return 'video/x-ms-wmv';
  if (/\.jpe?g$/.test(lower)) return 'image/jpeg';
  if (/\.png$/.test(lower)) return 'image/png';
  if (/\.webp$/.test(lower)) return 'image/webp';
  if (/\.gif$/.test(lower)) return 'image/gif';
  if (/\.heic$/.test(lower)) return 'image/heic';
  if (/\.heif$/.test(lower)) return 'image/heif';
  if (/\.mp3$/.test(lower)) return 'audio/mpeg';
  if (/\.wav$/.test(lower)) return 'audio/wav';
  if (/\.m4a$/.test(lower)) return 'audio/m4a';
  if (/\.aac$/.test(lower)) return 'audio/aac';
  if (/\.flac$/.test(lower)) return 'audio/flac';
  if (/\.opus$/.test(lower)) return 'audio/ogg';
  if (/\.pdf$/.test(lower)) return 'application/pdf';
  if (/\.zip$/.test(lower)) return 'application/zip';
  if (/\.txt$/.test(lower)) return 'text/plain';
  if (/\.csv$/.test(lower)) return 'text/csv';
  if (/\.md$/.test(lower)) return 'text/markdown';
  if (/\.json$/.test(lower)) return 'application/json';
  return cleaned || undefined;
}

/**
 * Full resumable upload to Firebase Storage with NO hard 6s total duration cap.
 * Uses a stall watchdog (resets on every byte transferred), real byte-level progress (0..100%),
 * and automatic exponential backoff retries on transient network errors.
 */
export async function uploadToStorageResumable(
  storagePath: string,
  fileOrBlob: Blob,
  contentType?: string,
  onProgress?: (pct: number) => void,
  options: ResumableUploadOptions = {}
): Promise<string> {
  const stallTimeoutMs = options.stallTimeoutMs ?? 45_000;
  const maxAttempts = Math.max(1, options.maxAttempts ?? 4);
  const retryDelays = [1500, 3000, 6000, 10000];

  if (!isBrowserOnlineNow()) {
    throw new StorageUploadError(
      'Нет подключения к интернету. Загрузка поставлена в очередь.',
      'offline',
      true,
      'offline'
    );
  }

  let lastError: StorageUploadError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (options.shouldAbort?.()) {
      throw new StorageUploadError('Загрузка отменена.', 'invalid', false, 'aborted');
    }
    if (!isBrowserOnlineNow()) {
      throw new StorageUploadError(
        'Соединение потеряно. Загрузка поставлена в очередь.',
        'offline',
        true,
        'offline'
      );
    }

    try {
      const storageRef = ref(storage, storagePath);
      const effectiveContentType = normalizeStorageContentType(
        contentType || fileOrBlob.type,
        storagePath
      );
      const uploadTask = uploadBytesResumable(
        storageRef,
        fileOrBlob,
        effectiveContentType ? { contentType: effectiveContentType } : undefined
      );

      const url = await new Promise<string>((resolve, reject) => {
        let settled = false;
        let lastBytes = 0;
        let stallTimer: ReturnType<typeof setTimeout> | null = null;

        const clearStall = () => {
          if (stallTimer) {
            clearTimeout(stallTimer);
            stallTimer = null;
          }
        };

        const bumpStall = () => {
          clearStall();
          stallTimer = setTimeout(() => {
            if (!settled) {
              settled = true;
              try {
                uploadTask.cancel();
              } catch {
                // ignore
              }
              reject(
                new StorageUploadError(
                  'Передача данных остановилась. Повторная попытка…',
                  'network',
                  true,
                  'stalled'
                )
              );
            }
          }, stallTimeoutMs);
        };

        bumpStall();

        uploadTask.on(
          'state_changed',
          snapshot => {
            if (options.shouldAbort?.()) {
              settled = true;
              clearStall();
              try {
                uploadTask.cancel();
              } catch {
                // ignore
              }
              reject(new StorageUploadError('Загрузка отменена.', 'invalid', false, 'aborted'));
              return;
            }
            if (snapshot.bytesTransferred > lastBytes) {
              lastBytes = snapshot.bytesTransferred;
              bumpStall();
            }
            if (onProgress && snapshot.totalBytes > 0) {
              const pct = Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 98);
              onProgress(Math.max(1, Math.min(98, pct)));
            }
          },
          err => {
            clearStall();
            if (!settled) {
              settled = true;
              reject(classifyStorageError(err));
            }
          },
          async () => {
            clearStall();
            if (settled) return;
            settled = true;
            try {
              const downloadUrl = await getDownloadURL(uploadTask.snapshot.ref);
              if (!isCloudHttpUrl(downloadUrl)) {
                throw new StorageUploadError(
                  'Firebase Storage вернул некорректную ссылку.',
                  'unknown',
                  true,
                  'bad_url'
                );
              }
              resolve(downloadUrl);
            } catch (e) {
              reject(classifyStorageError(e));
            }
          }
        );
      });

      onProgress?.(100);
      return url;
    } catch (err) {
      const classified = classifyStorageError(err);
      lastError = classified;
      if (!classified.retryable || attempt >= maxAttempts || classified.code === 'offline') {
        throw classified;
      }
      options.onAttempt?.(attempt + 1, maxAttempts, classified);
      const delay = retryDelays[Math.min(attempt - 1, retryDelays.length - 1)];
      await waitMs(delay);
    }
  }

  throw (
    lastError ||
    new StorageUploadError('Не удалось загрузить файл в облако.', 'unknown', true, 'exhausted')
  );
}

// Legacy helper kept for non-video fallback paths (chats, wallpapers, avatars, music)
async function uploadToStorageFast(
  storagePath: string,
  fileOrBlob: Blob,
  contentType?: string,
  onProgress?: (pct: number) => void
): Promise<string> {
  return uploadToStorageResumable(storagePath, fileOrBlob, contentType, onProgress, {
    stallTimeoutMs: 25_000,
    maxAttempts: 2,
  });
}

let cachedIdbPromise: Promise<IDBDatabase> | null = null;

function openMediaIdb(): Promise<IDBDatabase> {
  if (cachedIdbPromise) return cachedIdbPromise;
  cachedIdbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
      if (!db.objectStoreNames.contains(IDB_META_STORE)) {
        db.createObjectStore(IDB_META_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cachedIdbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedIdbPromise = null;
      reject(req.error);
    };
  });
  return cachedIdbPromise;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // ignore
  }
  return false;
}

export async function saveBlobToIdb(mediaId: string, blob: Blob): Promise<void> {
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

export async function getBlobFromIdb(mediaId: string): Promise<Blob | null> {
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

export async function deleteBlobFromIdb(mediaId: string): Promise<void> {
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

export async function saveOfflineMediaMeta(meta: OfflineMediaMeta): Promise<void> {
  if (meta.remoteUrl && meta.localKey) {
    remoteUrlToLocalKeyCache.set(meta.remoteUrl, meta.localKey);
  }
  try {
    const db = await openMediaIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_META_STORE, 'readwrite');
      tx.objectStore(IDB_META_STORE).put(meta);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function getOfflineMediaMeta(id: string): Promise<OfflineMediaMeta | null> {
  if (!id) return null;
  try {
    const db = await openMediaIdb();
    return await new Promise<OfflineMediaMeta | null>((resolve, reject) => {
      const tx = db.transaction(IDB_META_STORE, 'readonly');
      const req = tx.objectStore(IDB_META_STORE).get(id);
      req.onsuccess = () => resolve((req.result as OfflineMediaMeta) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteOfflineMediaMeta(id: string): Promise<void> {
  if (!id) return;
  try {
    const existing = await getOfflineMediaMeta(id);
    if (existing?.remoteUrl) {
      remoteUrlToLocalKeyCache.delete(existing.remoteUrl);
    }
    const db = await openMediaIdb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_META_STORE, 'readwrite');
      tx.objectStore(IDB_META_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function listOfflineVideoMeta(): Promise<OfflineMediaMeta[]> {
  try {
    const db = await openMediaIdb();
    const rows = await new Promise<OfflineMediaMeta[]>((resolve, reject) => {
      const tx = db.transaction(IDB_META_STORE, 'readonly');
      const req = tx.objectStore(IDB_META_STORE).getAll();
      req.onsuccess = () => resolve((req.result as OfflineMediaMeta[]) || []);
      req.onerror = () => reject(req.error);
    });
    for (const row of rows) {
      if (row.remoteUrl && row.localKey) {
        remoteUrlToLocalKeyCache.set(row.remoteUrl, row.localKey);
      }
    }
    return rows.sort((a, b) => (b.savedAtMs || 0) - (a.savedAtMs || 0));
  } catch {
    return [];
  }
}

export async function findOfflineMediaKeyByUrl(rawUrl: string): Promise<string | null> {
  if (!rawUrl || isIdbUrl(rawUrl)) return null;
  const cached = remoteUrlToLocalKeyCache.get(rawUrl);
  if (cached) return cached;
  const rows = await listOfflineVideoMeta();
  const match = rows.find(r => r.remoteUrl === rawUrl);
  return match?.localKey || null;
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
    // Local-first: check IndexedDB copy BOTH online and offline!
    const mappedKey = await findOfflineMediaKeyByUrl(rawUrl);
    if (mappedKey) {
      const memMapped = memoryBlobUrlCache.get(mappedKey);
      if (memMapped) return memMapped;
      const mappedBlob = await getBlobFromIdb(mappedKey);
      if (mappedBlob && mappedBlob.size > 0) {
        const normalized = normalizePlayableBlob(mappedBlob, mappedKey.startsWith('offline_aud_') ? 'audio/mpeg' : 'video/mp4');
        const objUrl = URL.createObjectURL(normalized);
        memoryBlobUrlCache.set(mappedKey, objUrl);
        return objUrl;
      }
    }

    const remoteKey = `offline_url_${rawUrl}`;
    const memRemote = memoryBlobUrlCache.get(remoteKey);
    if (memRemote) {
      return memRemote;
    }
    const offlineBlob = await getBlobFromIdb(remoteKey);
    if (offlineBlob && offlineBlob.size > 0) {
      const objUrl = URL.createObjectURL(normalizePlayableBlob(offlineBlob, 'video/mp4'));
      memoryBlobUrlCache.set(remoteKey, objUrl);
      return objUrl;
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
  if (!videoId && !rawVideoUrl) return false;
  if (videoId) {
    const offlineKey = `offline_vid_${videoId}`;
    if (memoryBlobUrlCache.has(offlineKey)) return true;
    const directBlob = await getBlobFromIdb(offlineKey);
    if (directBlob && directBlob.size > 0) return true;
  }

  if (rawVideoUrl && !rawVideoUrl.startsWith('idb://')) {
    const mappedKey = await findOfflineMediaKeyByUrl(rawVideoUrl);
    if (mappedKey) {
      if (memoryBlobUrlCache.has(mappedKey)) return true;
      const mappedBlob = await getBlobFromIdb(mappedKey);
      if (mappedBlob && mappedBlob.size > 0) return true;
    }
    const urlBlob = await getBlobFromIdb(`offline_url_${rawVideoUrl}`);
    if (urlBlob && urlBlob.size > 0) return true;
  }

  if (rawVideoUrl?.startsWith('idb://')) {
    const { key: mediaId } = extractIdbKey(rawVideoUrl);
    const idbBlob = await getBlobFromIdb(mediaId);
    if (idbBlob && idbBlob.size > 0) return true;
  }
  return false;
}

/**
 * Сохраняет видеоролик в локальное хранилище IndexedDB с реальным прогрессом скачивания
 * и метаданными для автономного воспроизведения без интернета (включая после перезапуска).
 */
export async function saveVideoForOffline(
  videoId: string,
  rawVideoUrl: string,
  onProgress?: (pct: number) => void,
  metaInput?: Partial<Omit<OfflineMediaMeta, 'id' | 'localKey' | 'sizeBytes' | 'savedAtMs'>>
): Promise<boolean> {
  if (!videoId || !rawVideoUrl) return false;
  const offlineKey = `offline_vid_${videoId}`;
  onProgress?.(2);

  try {
    void requestPersistentStorage();

    let savedBlob: Blob | null = null;

    if (rawVideoUrl.startsWith('idb://')) {
      const { key: mediaId } = extractIdbKey(rawVideoUrl);
      const existingBlob = await getBlobFromIdb(mediaId);
      if (existingBlob && existingBlob.size > 0) {
        savedBlob = normalizePlayableBlob(existingBlob, metaInput?.mimeType || 'video/mp4');
      }
    } else if (rawVideoUrl.startsWith('data:video/')) {
      savedBlob = dataUrlToTypedBlob(rawVideoUrl, metaInput?.mimeType || 'video/mp4');
    } else {
      // Check if already stored locally under offline_vid_${videoId} or remoteUrl alias
      const existingLocal = await getBlobFromIdb(offlineKey);
      if (existingLocal && existingLocal.size > 0) {
        savedBlob = normalizePlayableBlob(existingLocal, metaInput?.mimeType || 'video/mp4');
      } else {
        const response = await fetch(rawVideoUrl, { mode: 'cors' });
        if (!response.ok) return false;

        const contentLengthHeader = response.headers.get('content-length');
        const totalBytes = contentLengthHeader ? Number.parseInt(contentLengthHeader, 10) : 0;
        const mimeFromHeader = response.headers.get('content-type') || metaInput?.mimeType || 'video/mp4';

        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          const chunks: Uint8Array[] = [];
          let received = 0;

          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              chunks.push(value);
              received += value.byteLength;
              if (totalBytes > 0) {
                const pct = Math.min(96, Math.max(5, Math.round((received / totalBytes) * 94)));
                onProgress?.(pct);
              } else {
                const approxPct = Math.min(90, 10 + Math.round(received / (512 * 1024)));
                onProgress?.(approxPct);
              }
            }
          }
          savedBlob = normalizePlayableBlob(
            new Blob(chunks as BlobPart[], { type: mimeFromHeader }),
            mimeFromHeader
          );
        } else {
          onProgress?.(40);
          const rawBlob = await response.blob();
          savedBlob = normalizePlayableBlob(rawBlob, mimeFromHeader);
        }
      }
    }

    if (!savedBlob || savedBlob.size === 0) return false;

    await saveBlobToIdb(offlineKey, savedBlob);
    memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(savedBlob));
    const remoteUrl = isCloudHttpUrl(rawVideoUrl) ? rawVideoUrl : metaInput?.remoteUrl || '';
    await saveOfflineMediaMeta({
      id: videoId,
      localKey: offlineKey,
      kind: metaInput?.kind || 'video',
      title: metaInput?.title,
      remoteUrl,
      mimeType: savedBlob.type || metaInput?.mimeType || 'video/mp4',
      sizeBytes: savedBlob.size,
      posterDataUrl: metaInput?.posterDataUrl,
      duration: metaInput?.duration,
      authorName: metaInput?.authorName,
      savedAtMs: Date.now(),
      docSnapshot: metaInput?.docSnapshot,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('mender:offline-media-changed', { detail: { videoId, saved: true } }));
    }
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
  await deleteOfflineMediaMeta(videoId);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('mender:offline-media-changed', { detail: { videoId, saved: false } }));
  }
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
  const normalizedMime = normalizeStorageContentType(fileOrBlob.type, filename);
  const isVideo = isVideoFileOrBlob(fileOrBlob, filename) || folder === 'video_circles';
  const effectiveUploadMime =
    normalizedMime && normalizedMime !== 'application/octet-stream'
      ? normalizedMime
      : isVideo
      ? 'video/mp4'
      : fileOrBlob.type || undefined;
  const isGif =
    normalizedMime === 'image/gif' || /\.gif$/i.test(filename);
  const isImage =
    !isGif &&
    (Boolean(normalizedMime?.startsWith('image/')) ||
      /\.(jpe?g|png|webp|bmp|heic|heif)$/i.test(filename));

  // Shared/published media MUST receive a real Firebase Storage https:// URL
  // so it is accessible from Windows, Android, and browsers. Never silently fall back to idb://.
  const requireCloudUrl =
    folder === 'stories' ||
    folder === 'highlights' ||
    folder === 'posts' ||
    folder === 'messages' ||
    folder === 'voice' ||
    folder === 'video_circles' ||
    folder === 'documents' ||
    folder === 'communities' ||
    folder === 'avatars' ||
    folder === 'banners';

  try {
    const uploadedUrl = await uploadToStorageResumable(
      storagePath,
      fileOrBlob,
      effectiveUploadMime,
      undefined,
      {
        stallTimeoutMs: requireCloudUrl ? (isVideo ? 120_000 : 45_000) : 25_000,
        maxAttempts: requireCloudUrl ? 4 : 2,
      }
    );
    if (requireCloudUrl && !isCloudHttpUrl(uploadedUrl)) {
      throw new StorageUploadError(
        'Firebase Storage не вернул облачную ссылку для файла.',
        'unknown',
        true,
        'no_cloud_url'
      );
    }
    return uploadedUrl;
  } catch (err) {
    if (requireCloudUrl) {
      throw classifyStorageError(err);
    }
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

    if (isVideoFileOrBlob(fileOrBlob, filename)) {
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
 * Validates that a non-empty video file was selected without imposing device,
 * container, codec, duration, or file-size restrictions.
 */
export function validateVideoFile(file: File): string | null {
  if (!file) return 'Файл не выбран.';
  if (file.size <= 0) {
    return 'Выбран пустой видеофайл.';
  }
  const mime = String(file.type || '').trim().toLowerCase();
  const isKnownNonVideoMime =
    Boolean(mime) &&
    mime !== 'application/octet-stream' &&
    !mime.startsWith('video/');
  if (isKnownNonVideoMime && !VIDEO_FILE_EXTENSIONS_REGEX.test(file.name || '')) {
    return 'Выбранный файл не является видео.';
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
 * Uploads a video file to Firebase Storage using resumable upload with real byte-level progress (0..100%)
 * and automatic retries. Stores a local copy in IndexedDB for instant offline playback,
 * and NEVER returns `idb://` as a published URL (throws StorageUploadError so the caller can queue it).
 */
export async function uploadVideoWithProgress(
  file: File | Blob,
  uid: string,
  videoId: string,
  onProgress: (percent: number) => void,
  _fallbackPosterDataUrl = '',
  options: ResumableUploadOptions = {}
): Promise<string> {
  const fileName = file instanceof File ? file.name : `${videoId}.mp4`;
  if (file instanceof File) {
    const validationErr = validateVideoFile(file);
    if (validationErr) {
      throw new StorageUploadError(validationErr, 'invalid', false, 'validation');
    }
  } else if (file.size <= 0) {
    throw new StorageUploadError('Выбран пустой видеофайл.', 'invalid', false, 'validation');
  }

  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `mender_videos/${uid}/${videoId}_${safeName}`;
  onProgress(2);

  // Save local copy for instant local-first playback & offline access
  const resolvedMime =
    normalizeStorageContentType(file.type, fileName) || 'video/mp4';
  const normalizedFile = normalizePlayableBlob(file, resolvedMime);
  const offlineKey = `offline_vid_${videoId}`;
  const localOfflineUrl = URL.createObjectURL(normalizedFile);
  memoryBlobUrlCache.set(offlineKey, localOfflineUrl);
  void requestPersistentStorage();
  await saveBlobToIdb(offlineKey, normalizedFile);
  onProgress(5);

  const downloadUrl = await uploadToStorageResumable(
    storagePath,
    normalizedFile,
    normalizedFile.type || resolvedMime,
    pct => onProgress(Math.max(5, Math.min(99, 5 + Math.round(pct * 0.94)))),
    {
      ...options,
      stallTimeoutMs: options.stallTimeoutMs ?? 120_000,
    }
  );

  await saveOfflineMediaMeta({
    id: videoId,
    localKey: offlineKey,
    kind: 'video',
    remoteUrl: downloadUrl,
    mimeType: normalizedFile.type || resolvedMime,
    sizeBytes: normalizedFile.size,
    posterDataUrl: _fallbackPosterDataUrl || undefined,
    savedAtMs: Date.now(),
  });

  onProgress(100);
  return downloadUrl;
}

/**
 * Uploads a News post video to Firebase Storage (`mender_posts/${uid}/...`) with resumable upload,
 * real progress, retries, and NO `idb://` fallback.
 */
export async function uploadPostVideoWithProgress(
  file: File | Blob,
  uid: string,
  postId: string,
  onProgress?: (percent: number) => void,
  options: ResumableUploadOptions = {}
): Promise<string> {
  const fileName = file instanceof File ? file.name : `${postId}.mp4`;
  if (file instanceof File) {
    const validationErr = validateVideoFile(file);
    if (validationErr) {
      throw new StorageUploadError(validationErr, 'invalid', false, 'validation');
    }
  } else if (file.size <= 0) {
    throw new StorageUploadError('Выбран пустой видеофайл.', 'invalid', false, 'validation');
  }
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const storagePath = `mender_posts/${uid}/${postId}_${safeName}`;
  const resolvedMime =
    normalizeStorageContentType(file.type, fileName) || 'video/mp4';
  const normalizedFile = normalizePlayableBlob(file, resolvedMime);
  const offlineKey = `offline_vid_${postId}`;
  memoryBlobUrlCache.set(offlineKey, URL.createObjectURL(normalizedFile));
  void requestPersistentStorage();
  await saveBlobToIdb(offlineKey, normalizedFile);

  const downloadUrl = await uploadToStorageResumable(
    storagePath,
    normalizedFile,
    normalizedFile.type || resolvedMime,
    onProgress,
    {
      ...options,
      stallTimeoutMs: options.stallTimeoutMs ?? 120_000,
    }
  );

  await saveOfflineMediaMeta({
    id: postId,
    localKey: offlineKey,
    kind: 'post',
    remoteUrl: downloadUrl,
    mimeType: normalizedFile.type || resolvedMime,
    sizeBytes: normalizedFile.size,
    savedAtMs: Date.now(),
  });

  onProgress?.(100);
  return downloadUrl;
}

/**
 * Uploads video or image media for Stories and Highlights («Актуальное») to Firebase Storage
 * with resumable upload, stall watchdog (no hard 6s cap), and automatic retries.
 * NEVER returns `idb://` — throws StorageUploadError on offline/failure so the caller can queue it.
 */
export async function uploadUnrestrictedMediaWithProgress(
  file: File | Blob,
  uid: string,
  scope: 'stories' | 'highlights',
  onProgress?: (percent: number) => void,
  options: ResumableUploadOptions = {}
): Promise<{ url: string; mediaType: 'video' | 'image'; localKey: string; mediaId: string }> {
  const fileName = file instanceof File ? file.name : scope === 'stories' ? 'story.mp4' : 'highlight.mp4';
  const isVideo = isVideoFileOrBlob(file, fileName);
  const mediaType: 'video' | 'image' = isVideo ? 'video' : 'image';
  const uidSafe = (uid || 'anon').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeName = (fileName || (isVideo ? 'video.mp4' : 'image.jpg')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const uniqueId = `${scope}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const mediaKey = isVideo ? `offline_vid_${uniqueId}` : `offline_media_${uniqueId}`;
  const storagePath = `mender_${scope}/${uidSafe}/${uniqueId}_${safeName}`;

  if (file.size <= 0) {
    throw new StorageUploadError('Выбран пустой файл.', 'invalid', false, 'empty_file');
  }

  onProgress?.(3);

  const fallbackMime = isVideo ? 'video/mp4' : 'image/jpeg';
  const resolvedMime =
    normalizeStorageContentType(file.type, fileName) || fallbackMime;
  const normalized = normalizePlayableBlob(file, resolvedMime);
  try {
    memoryBlobUrlCache.set(mediaKey, URL.createObjectURL(normalized));
  } catch {
    // ignore URL creation error
  }
  void requestPersistentStorage();
  await saveBlobToIdb(mediaKey, normalized);
  onProgress?.(8);

  const downloadUrl = await uploadToStorageResumable(
    storagePath,
    normalized,
    normalized.type || resolvedMime,
    pct => onProgress?.(Math.max(8, Math.min(99, 8 + Math.round(pct * 0.91)))),
    {
      ...options,
      stallTimeoutMs: options.stallTimeoutMs ?? (isVideo ? 120_000 : 45_000),
    }
  );

  if (isVideo) {
    await saveOfflineMediaMeta({
      id: uniqueId,
      localKey: mediaKey,
      kind: scope === 'stories' ? 'story' : 'highlight',
      remoteUrl: downloadUrl,
      mimeType: normalized.type || resolvedMime,
      sizeBytes: normalized.size,
      savedAtMs: Date.now(),
    });
  }

  onProgress?.(100);
  return { url: downloadUrl, mediaType, localKey: mediaKey, mediaId: uniqueId };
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


