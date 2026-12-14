import { MessageType, VisibilityType } from '../types';

const OFFLINE_SYNC_DB = 'mender_offline_sync_db';
const OUTBOX_STORE = 'outbox';
const SNAPSHOT_STORE = 'snapshots';

export interface OfflineOutboxMediaItem {
  blob?: Blob | null;
  type: 'image' | 'video';
  name?: string;
  size?: number;
  localPreviewUrl?: string;
}

export interface OfflineOutboxMessage {
  messageId: string;
  operation?: 'send' | 'edit' | 'forward' | 'deleteForEveryone';
  chatId: string;
  chatVisibility: VisibilityType;
  senderId: string;
  senderName: string;
  senderAvatar: string;
  recipientId: string;
  type: MessageType;
  content: string;
  mediaBlob?: Blob | null;
  mediaItems?: OfflineOutboxMediaItem[];
  mediaFilename?: string;
  mediaMimeType?: string;
  mediaSize?: number;
  localPreviewUrl?: string;
  duration: number;
  replyTo?: { messageId: string; senderName: string; content: string } | null;
  forwardedFromName?: string;
  createdAtMs: number;
  attempts: number;
  lastError?: string;
}

function openOfflineSyncDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(OFFLINE_SYNC_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
        db.createObjectStore(OUTBOX_STORE, { keyPath: 'messageId' });
      }
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function enqueueOutboxMessage(item: OfflineOutboxMessage): Promise<void> {
  try {
    const db = await openOfflineSyncDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      tx.objectStore(OUTBOX_STORE).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Fallback to JSON localStorage for text/small preview if IndexedDB unavailable
    try {
      const raw = localStorage.getItem('mender_offline_outbox_fallback') || '[]';
      const arr = JSON.parse(raw) as OfflineOutboxMessage[];
      const serializable: OfflineOutboxMessage = {
        ...item,
        mediaBlob: null,
        mediaItems: item.mediaItems?.map(m => ({ ...m, blob: null })),
      };
      const next = [...arr.filter(x => x.messageId !== item.messageId), serializable];
      localStorage.setItem('mender_offline_outbox_fallback', JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
}

export async function listOutboxMessages(senderUid?: string): Promise<OfflineOutboxMessage[]> {
  try {
    const db = await openOfflineSyncDb();
    const all = await new Promise<OfflineOutboxMessage[]>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readonly');
      const req = tx.objectStore(OUTBOX_STORE).getAll();
      req.onsuccess = () => resolve((req.result as OfflineOutboxMessage[]) || []);
      req.onerror = () => reject(req.error);
    });
    const filtered = senderUid ? all.filter(m => m.senderId === senderUid) : all;
    return filtered.sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch {
    try {
      const raw = localStorage.getItem('mender_offline_outbox_fallback') || '[]';
      const arr = JSON.parse(raw) as OfflineOutboxMessage[];
      const filtered = senderUid ? arr.filter(m => m.senderId === senderUid) : arr;
      return filtered.sort((a, b) => a.createdAtMs - b.createdAtMs);
    } catch {
      return [];
    }
  }
}

export async function removeOutboxMessage(messageId: string): Promise<void> {
  try {
    const db = await openOfflineSyncDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(OUTBOX_STORE, 'readwrite');
      tx.objectStore(OUTBOX_STORE).delete(messageId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
  try {
    const raw = localStorage.getItem('mender_offline_outbox_fallback');
    if (raw) {
      const arr = JSON.parse(raw) as OfflineOutboxMessage[];
      localStorage.setItem(
        'mender_offline_outbox_fallback',
        JSON.stringify(arr.filter(x => x.messageId !== messageId))
      );
    }
  } catch {
    // ignore
  }
}

export async function saveOfflineSnapshot<T>(key: string, data: T): Promise<void> {
  try {
    const db = await openOfflineSyncDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readwrite');
      tx.objectStore(SNAPSHOT_STORE).put(data, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore IndexedDB snapshot errors
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const serialized = JSON.stringify(data);
      if (serialized && serialized.length <= 180_000) {
        localStorage.setItem(`mender_idb_snap_${key}`, serialized);
      }
    }
  } catch {
    // ignore localStorage quota errors
  }
}

export async function loadOfflineSnapshot<T>(key: string): Promise<T | null> {
  try {
    const db = await openOfflineSyncDb();
    const res = await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, 'readonly');
      const req = tx.objectStore(SNAPSHOT_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => reject(req.error);
    });
    if (res !== null) return res;
  } catch {
    // fallback to localStorage mirror below
  }
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`mender_idb_snap_${key}`);
      if (raw) {
        return JSON.parse(raw) as T;
      }
    }
  } catch {
    // ignore parse error
  }
  return null;
}

export function sanitizeForSnapshot<T>(val: T): T {
  try {
    return JSON.parse(
      JSON.stringify(val, (_k, v) => {
        if (v && typeof v === 'object' && typeof v.toMillis === 'function') {
          return { seconds: Math.floor(v.toMillis() / 1000) };
        }
        return v;
      })
    ) as T;
  } catch {
    return val;
  }
}

const CHAT_DRAFTS_KEY_PREFIX = 'mender_chat_drafts_v1_';

export function listChatDrafts(uid?: string | null): Record<string, string> {
  if (!uid || typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(`${CHAT_DRAFTS_KEY_PREFIX}${uid}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, string> = {};
    for (const [chatId, value] of Object.entries(parsed)) {
      if (typeof value === 'string' && value.trim().length > 0) {
        out[chatId] = value.slice(0, 4000);
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function getChatDraft(uid: string | undefined | null, chatId: string | undefined | null): string {
  if (!uid || !chatId) return '';
  const all = listChatDrafts(uid);
  return all[chatId] || '';
}

export function saveChatDraft(uid: string | undefined | null, chatId: string | undefined | null, text: string): void {
  if (!uid || !chatId || typeof localStorage === 'undefined') return;
  try {
    const all = listChatDrafts(uid);
    const cleaned = text.slice(0, 4000);
    if (!cleaned.trim()) {
      if (!(chatId in all)) return;
      delete all[chatId];
    } else {
      all[chatId] = cleaned;
    }
    localStorage.setItem(`${CHAT_DRAFTS_KEY_PREFIX}${uid}`, JSON.stringify(all));
    window.dispatchEvent(new CustomEvent('mender:drafts-updated', { detail: { uid, chatId } }));
  } catch {
    // ignore storage quota errors
  }
}

export function clearChatDraft(uid: string | undefined | null, chatId: string | undefined | null): void {
  saveChatDraft(uid, chatId, '');
}

export async function clearUserOfflineSnapshots(uid: string): Promise<void> {
  if (!uid) return;
  try {
    const db = await openOfflineSyncDb();
    await new Promise<void>(resolve => {
      try {
        const tx = db.transaction([SNAPSHOT_STORE, OUTBOX_STORE], 'readwrite');
        const snapStore = tx.objectStore(SNAPSHOT_STORE);
        const keyReq = snapStore.getAllKeys();
        keyReq.onsuccess = () => {
          const keys = (keyReq.result || []) as IDBValidKey[];
          for (const k of keys) {
            const ks = String(k);
            if (ks.endsWith(`_${uid}`) || ks.includes(`_${uid}_`)) {
              snapStore.delete(k);
            } else if (ks.startsWith('users_')) {
              const getReq = snapStore.get(k);
              getReq.onsuccess = () => {
                const val = getReq.result;
                if (Array.isArray(val)) {
                  const filtered = val.filter((item: any) => item?.uid !== uid);
                  if (filtered.length !== val.length) {
                    snapStore.put(filtered, k);
                  }
                }
              };
            }
          }
        };
        const outboxStore = tx.objectStore(OUTBOX_STORE);
        const outReq = outboxStore.getAll();
        outReq.onsuccess = () => {
          const items = (outReq.result || []) as OfflineOutboxMessage[];
          for (const item of items) {
            if (item?.senderId === uid) {
              outboxStore.delete(item.messageId);
            }
          }
        };
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch {
        resolve();
      }
    });
  } catch {
    // ignore IndexedDB errors
  }

  try {
    if (typeof localStorage !== 'undefined') {
      const toRemove: string[] = [];
      const toPruneUsers: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key) continue;
        if (
          key.endsWith(`_${uid}`) ||
          key.includes(`_${uid}_`) ||
          key.startsWith(`mender_idb_snap_chat_messages_${uid}_`)
        ) {
          toRemove.push(key);
        } else if (key.startsWith('mender_idb_snap_users_')) {
          toPruneUsers.push(key);
        }
      }
      toRemove.forEach(k => {
        try {
          localStorage.removeItem(k);
        } catch {
          // ignore
        }
      });
      toPruneUsers.forEach(k => {
        try {
          const raw = localStorage.getItem(k);
          if (!raw) return;
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            const filtered = parsed.filter((item: any) => item?.uid !== uid);
            if (filtered.length !== parsed.length) {
              localStorage.setItem(k, JSON.stringify(filtered));
            }
          }
        } catch {
          // ignore
        }
      });

      const rawOutbox = localStorage.getItem('mender_offline_outbox_fallback');
      if (rawOutbox) {
        try {
          const parsed = JSON.parse(rawOutbox) as OfflineOutboxMessage[];
          if (Array.isArray(parsed)) {
            localStorage.setItem(
              'mender_offline_outbox_fallback',
              JSON.stringify(parsed.filter(m => m?.senderId !== uid))
            );
          }
        } catch {
          // ignore
        }
      }
    }
  } catch {
    // ignore
  }
}
