import { generateSalt, hashPassword, verifyPasswordHash } from './crypto';

export type RecordingSource = 'call' | 'manual';
export type RecordingMediaKind = 'audio' | 'video' | 'screen';
export type RecordingStatus = 'recording' | 'saved';
export type RecordingsLockMode = 'none' | 'account' | 'separate';

export interface SavedRecording {
  id: string;
  uid: string;
  title: string;
  source: RecordingSource;
  mediaKind: RecordingMediaKind;
  peerName?: string;
  mimeType: string;
  durationSeconds: number;
  sizeBytes: number;
  createdAtMs: number;
  updatedAtMs: number;
  status: RecordingStatus;
  blob: Blob;
}

export interface RecordingsLockConfig {
  mode: RecordingsLockMode;
  passwordHash?: string;
  passwordSalt?: string;
  failedAttempts: number;
  lockoutUntilMs: number;
  updatedAtMs: number;
}

export interface AccountPasswordCredentials {
  passwordHash?: string;
  passwordSalt?: string;
}

const DB_NAME = 'mender_recordings_vault_db';
const DB_VERSION = 1;
const STORE_NAME = 'recordings';
const LOCK_STORAGE_PREFIX = 'mender_recordings_lock_v1_';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 60_000;

let openDbPromise: Promise<IDBDatabase> | null = null;

function openRecordingsDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB не поддерживается в этом браузере.'));
  }
  if (openDbPromise) return openDbPromise;

  openDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('by_uid', 'uid', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        openDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      openDbPromise = null;
      reject(req.error || new Error('Не удалось открыть хранилище записей.'));
    };
  });

  return openDbPromise;
}

function notifyRecordingsChanged(uid: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('mender:recordings-changed', { detail: { uid } }));
}

function notifyLockChanged(uid: string): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('mender:recordings-lock-changed', { detail: { uid } }));
}

export async function upsertRecording(record: SavedRecording): Promise<void> {
  const db = await openRecordingsDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({
      ...record,
      sizeBytes: record.blob?.size ?? record.sizeBytes ?? 0,
      updatedAtMs: Date.now(),
    });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Не удалось сохранить запись.'));
  });
  notifyRecordingsChanged(record.uid);
}

export async function finalizeRecording(
  id: string,
  blob: Blob,
  durationSeconds: number,
  nextTitle?: string
): Promise<SavedRecording | null> {
  const db = await openRecordingsDb();
  const existing = await new Promise<SavedRecording | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result as SavedRecording | undefined);
    req.onerror = () => reject(req.error);
  });

  if (!existing) return null;

  const updated: SavedRecording = {
    ...existing,
    title: nextTitle?.trim() || existing.title,
    mimeType: blob.type || existing.mimeType,
    durationSeconds: Math.max(existing.durationSeconds || 0, Math.round(durationSeconds)),
    sizeBytes: blob.size,
    updatedAtMs: Date.now(),
    status: 'saved',
    blob,
  };

  await upsertRecording(updated);
  return updated;
}

export async function listRecordings(uid: string): Promise<SavedRecording[]> {
  if (!uid) return [];
  const db = await openRecordingsDb();
  const items = await new Promise<SavedRecording[]>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const index = store.index('by_uid');
    const req = index.getAll(IDBKeyRange.only(uid));
    req.onsuccess = () => resolve((req.result as SavedRecording[]) || []);
    req.onerror = () => reject(req.error || new Error('Не удалось загрузить список записей.'));
  });
  return items.sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
}

export async function getRecordingsCount(uid: string): Promise<number> {
  if (!uid) return 0;
  try {
    const db = await openRecordingsDb();
    return await new Promise<number>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const index = store.index('by_uid');
      const req = index.count(IDBKeyRange.only(uid));
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return 0;
  }
}

export async function renameRecording(id: string, nextTitle: string): Promise<void> {
  const cleanTitle = nextTitle.trim();
  if (!cleanTitle) return;
  const db = await openRecordingsDb();
  const existing = await new Promise<SavedRecording | undefined>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(id);
    req.onsuccess = () => resolve(req.result as SavedRecording | undefined);
    req.onerror = () => reject(req.error);
  });
  if (!existing) return;

  await upsertRecording({
    ...existing,
    title: cleanTitle.slice(0, 120),
    updatedAtMs: Date.now(),
  });
}

export async function deleteRecording(id: string, uid?: string): Promise<void> {
  const db = await openRecordingsDb();
  let resolvedUid = uid || '';
  if (!resolvedUid) {
    const existing = await new Promise<SavedRecording | undefined>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(id);
      req.onsuccess = () => resolve(req.result as SavedRecording | undefined);
      req.onerror = () => resolve(undefined);
    });
    resolvedUid = existing?.uid || '';
  }

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Не удалось удалить запись.'));
  });
  if (resolvedUid) notifyRecordingsChanged(resolvedUid);
}

function getLockStorageKey(uid: string): string {
  return `${LOCK_STORAGE_PREFIX}${uid || 'guest'}`;
}

export function getRecordingsLockConfig(uid: string): RecordingsLockConfig {
  const fallback: RecordingsLockConfig = {
    mode: 'none',
    failedAttempts: 0,
    lockoutUntilMs: 0,
    updatedAtMs: 0,
  };
  if (typeof window === 'undefined' || !uid) return fallback;

  try {
    const raw = localStorage.getItem(getLockStorageKey(uid));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<RecordingsLockConfig>;
    const mode: RecordingsLockMode =
      parsed.mode === 'account' || parsed.mode === 'separate' ? parsed.mode : 'none';
    return {
      mode,
      passwordHash: typeof parsed.passwordHash === 'string' ? parsed.passwordHash : undefined,
      passwordSalt: typeof parsed.passwordSalt === 'string' ? parsed.passwordSalt : undefined,
      failedAttempts: typeof parsed.failedAttempts === 'number' ? parsed.failedAttempts : 0,
      lockoutUntilMs: typeof parsed.lockoutUntilMs === 'number' ? parsed.lockoutUntilMs : 0,
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : 0,
    };
  } catch {
    return fallback;
  }
}

function saveRecordingsLockConfig(uid: string, config: RecordingsLockConfig): void {
  if (typeof window === 'undefined' || !uid) return;
  localStorage.setItem(getLockStorageKey(uid), JSON.stringify(config));
  notifyLockChanged(uid);
}

export function getRecordingsLockLabel(mode: RecordingsLockMode): string {
  if (mode === 'account') return 'Пароль от аккаунта';
  if (mode === 'separate') return 'Отдельный пароль';
  return 'Без пароля';
}

export async function verifyRecordingsUnlock(
  uid: string,
  password: string,
  accountCredentials?: AccountPasswordCredentials | null
): Promise<{
  ok: boolean;
  error?: string;
  remainingAttempts?: number;
  lockoutSeconds?: number;
}> {
  const config = getRecordingsLockConfig(uid);
  if (config.mode === 'none') {
    return { ok: true };
  }

  const now = Date.now();
  if (config.lockoutUntilMs > now) {
    const sec = Math.max(1, Math.ceil((config.lockoutUntilMs - now) / 1000));
    return {
      ok: false,
      lockoutSeconds: sec,
      error: `Слишком много неверных попыток. Повторите через ${sec} сек.`,
    };
  }

  if (!password) {
    return { ok: false, error: 'Введите пароль для доступа к папке записей.' };
  }

  let matched = false;
  if (config.mode === 'account') {
    if (!accountCredentials?.passwordHash || !accountCredentials?.passwordSalt) {
      return {
        ok: false,
        error:
          'Пароль аккаунта не задан или ещё не загружен. Задайте пароль в «Настройки → Пароль и 2FA».',
      };
    }
    matched = await verifyPasswordHash(
      password,
      accountCredentials.passwordSalt,
      accountCredentials.passwordHash
    );
  } else if (config.mode === 'separate') {
    if (!config.passwordHash || !config.passwordSalt) {
      return { ok: false, error: 'Отдельный пароль повреждён. Сбросьте настройку защиты.' };
    }
    matched = await verifyPasswordHash(password, config.passwordSalt, config.passwordHash);
  }

  if (matched) {
    if (config.failedAttempts > 0 || config.lockoutUntilMs > 0) {
      saveRecordingsLockConfig(uid, {
        ...config,
        failedAttempts: 0,
        lockoutUntilMs: 0,
      });
    }
    return { ok: true };
  }

  const nextAttempts = (config.failedAttempts || 0) + 1;
  if (nextAttempts >= MAX_FAILED_ATTEMPTS) {
    saveRecordingsLockConfig(uid, {
      ...config,
      failedAttempts: 0,
      lockoutUntilMs: Date.now() + LOCKOUT_DURATION_MS,
    });
    return {
      ok: false,
      lockoutSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
      error: 'Превышено число попыток. Доступ заблокирован на 60 сек.',
    };
  }

  const remaining = MAX_FAILED_ATTEMPTS - nextAttempts;
  saveRecordingsLockConfig(uid, {
    ...config,
    failedAttempts: nextAttempts,
  });

  return {
    ok: false,
    remainingAttempts: remaining,
    error: `Неверный пароль. Осталось попыток: ${remaining} из ${MAX_FAILED_ATTEMPTS}.`,
  };
}

export async function configureRecordingsLock(params: {
  uid: string;
  nextMode: RecordingsLockMode;
  newSeparatePassword?: string;
  currentUnlockPassword?: string;
  accountCredentials?: AccountPasswordCredentials | null;
}): Promise<{ ok: boolean; config?: RecordingsLockConfig; error?: string }> {
  const { uid, nextMode, newSeparatePassword, currentUnlockPassword, accountCredentials } = params;
  if (!uid) {
    return { ok: false, error: 'Требуется авторизация.' };
  }

  const current = getRecordingsLockConfig(uid);
  if (current.mode !== 'none') {
    const verifyRes = await verifyRecordingsUnlock(
      uid,
      currentUnlockPassword || '',
      accountCredentials
    );
    if (!verifyRes.ok) {
      return { ok: false, error: verifyRes.error || 'Подтвердите текущий пароль папки.' };
    }
  }

  if (nextMode === 'account') {
    if (!accountCredentials?.passwordHash || !accountCredentials?.passwordSalt) {
      return {
        ok: false,
        error:
          'У аккаунта ещё не задан пароль. Сначала задайте его в «Настройки → Пароль и 2FA» или выберите отдельный пароль.',
      };
    }
    const nextConfig: RecordingsLockConfig = {
      mode: 'account',
      failedAttempts: 0,
      lockoutUntilMs: 0,
      updatedAtMs: Date.now(),
    };
    saveRecordingsLockConfig(uid, nextConfig);
    return { ok: true, config: nextConfig };
  }

  if (nextMode === 'separate') {
    const pwd = newSeparatePassword || '';
    if (pwd.length < 4) {
      return {
        ok: false,
        error: 'Отдельный пароль должен содержать минимум 4 символа.',
      };
    }
    const salt = generateSalt(16);
    const passwordHash = await hashPassword(pwd, salt);
    const nextConfig: RecordingsLockConfig = {
      mode: 'separate',
      passwordHash,
      passwordSalt: salt,
      failedAttempts: 0,
      lockoutUntilMs: 0,
      updatedAtMs: Date.now(),
    };
    saveRecordingsLockConfig(uid, nextConfig);
    return { ok: true, config: nextConfig };
  }

  const nextConfig: RecordingsLockConfig = {
    mode: 'none',
    failedAttempts: 0,
    lockoutUntilMs: 0,
    updatedAtMs: Date.now(),
  };
  saveRecordingsLockConfig(uid, nextConfig);
  return { ok: true, config: nextConfig };
}

export function formatRecordingBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 КБ';
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} КБ`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} ГБ`;
}

export function formatRecordingDuration(totalSeconds: number): string {
  const clean = Math.max(0, Math.floor(totalSeconds || 0));
  const hours = Math.floor(clean / 3600);
  const mins = Math.floor((clean % 3600) / 60);
  const secs = clean % 60;
  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}
