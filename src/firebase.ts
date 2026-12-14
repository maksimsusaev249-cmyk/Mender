import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  setPersistence,
  indexedDBLocalPersistence,
  browserLocalPersistence,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

function initPersistentDb() {
  try {
    return initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = initPersistentDb();
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const authPersistenceReady: Promise<void> = setPersistence(
  auth,
  indexedDBLocalPersistence
)
  .catch(() => setPersistence(auth, browserLocalPersistence))
  .catch(() => {});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function isTargetIdCollisionError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  return msg.includes('target id already exists');
}

export function isRecoverableFirestoreWatchError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error || '')).toLowerCase();
  const isUnauthTeardown =
    !auth.currentUser &&
    (msg.includes('missing or insufficient permissions') || msg.includes('permission-denied'));
  return (
    isUnauthTeardown ||
    msg.includes('target id already exists') ||
    msg.includes('the client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('failed to get document because the client is offline')
  );
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errMsg = error instanceof Error ? error.message : String(error);
  const errInfo: FirestoreErrorInfo = {
    error: errMsg,
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map(provider => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function formatFirestoreErrorForUser(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : String(error || '');
  let inner = raw;
  let code = String((error as any)?.code || '').toLowerCase();

  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as Partial<FirestoreErrorInfo>;
      if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
        inner = parsed.error;
      }
    } catch {
      // ignore JSON parse failure
    }
  }

  const lower = `${code} ${inner}`.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Недостаточно прав для отправки в этот чат или сессия устарела. Обновите страницу или перевойдите в чат.';
  }
  if (lower.includes('unauthenticated')) {
    return 'Сессия авторизации истекла. Войдите в аккаунт заново.';
  }
  if (lower.includes('quota') || lower.includes('resource-exhausted')) {
    return 'Превышен лимит запросов к базе данных. Попробуйте немного позже.';
  }
  if (
    lower.includes('unavailable') ||
    lower.includes('offline') ||
    lower.includes('network_timeout') ||
    lower.includes('timeout') ||
    lower.includes('deadline-exceeded')
  ) {
    return 'Проблема с подключением к серверу. Проверьте интернет и повторите попытку.';
  }
  if (lower.includes('not-found')) {
    return 'Чат не найден или был удалён.';
  }
  if (lower.includes('invalid-argument')) {
    return 'Некорректные данные сообщения. Проверьте текст или вложение.';
  }
  if (inner && inner !== raw && !inner.startsWith('{')) {
    return inner;
  }
  if (raw && !raw.trim().startsWith('{')) {
    return raw;
  }
  return fallback;
}

async function testConnection() {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    // В автономном режиме без интернета работаем из локального кэша IndexedDB
    return;
  }
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (isRecoverableFirestoreWatchError(error)) {
      console.warn('Mender работает в автономном офлайн-режиме (локальный кэш активен).');
    }
  }
}

testConnection();

