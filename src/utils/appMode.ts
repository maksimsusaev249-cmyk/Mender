export const LOCAL_MODE_STORAGE_KEY = 'mender_local_mode_v1';
export const PENDING_CLOUD_SYNC_OFFER_KEY = 'mender_pending_cloud_sync_offer_v1';
export const APP_LOCAL_MODE_EVENT = 'mender:local-mode-changed';
export const APP_PENDING_SYNC_OFFER_EVENT = 'mender:pending-cloud-sync-offer-changed';

export function isLocalModeEnabled(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(LOCAL_MODE_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setLocalModeEnabled(enabled: boolean): void {
  const prev = isLocalModeEnabled();
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LOCAL_MODE_STORAGE_KEY, enabled ? '1' : '0');
      if (prev && !enabled) {
        window.localStorage.setItem(PENDING_CLOUD_SYNC_OFFER_KEY, '1');
        window.dispatchEvent(
          new CustomEvent(APP_PENDING_SYNC_OFFER_EVENT, { detail: { pending: true } }),
        );
      }
      window.dispatchEvent(
        new CustomEvent(APP_LOCAL_MODE_EVENT, { detail: { enabled, previous: prev } }),
      );
    }
  } catch {
    // ignore storage errors
  }
}

export function subscribeLocalMode(listener: (enabled: boolean, previous: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = (event: Event) => {
    const detail = (event as CustomEvent<{ enabled?: boolean; previous?: boolean }>).detail;
    const enabled = typeof detail?.enabled === 'boolean' ? detail.enabled : isLocalModeEnabled();
    const previous = typeof detail?.previous === 'boolean' ? detail.previous : enabled;
    listener(enabled, previous);
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === LOCAL_MODE_STORAGE_KEY) {
      const enabled = event.newValue === '1';
      const previous = event.oldValue === '1';
      listener(enabled, previous);
    }
  };
  window.addEventListener(APP_LOCAL_MODE_EVENT, onEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(APP_LOCAL_MODE_EVENT, onEvent);
    window.removeEventListener('storage', onStorage);
  };
}

export function hasPendingCloudSyncOffer(): boolean {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(PENDING_CLOUD_SYNC_OFFER_KEY) === '1';
  } catch {
    return false;
  }
}

export function markPendingCloudSyncOffer(pending: boolean): void {
  try {
    if (typeof window !== 'undefined') {
      if (pending) {
        window.localStorage.setItem(PENDING_CLOUD_SYNC_OFFER_KEY, '1');
      } else {
        window.localStorage.removeItem(PENDING_CLOUD_SYNC_OFFER_KEY);
      }
      window.dispatchEvent(
        new CustomEvent(APP_PENDING_SYNC_OFFER_EVENT, { detail: { pending } }),
      );
    }
  } catch {
    // ignore storage errors
  }
}

export function subscribePendingCloudSyncOffer(listener: (pending: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onEvent = (event: Event) => {
    const detail = (event as CustomEvent<{ pending?: boolean }>).detail;
    listener(typeof detail?.pending === 'boolean' ? detail.pending : hasPendingCloudSyncOffer());
  };
  const onStorage = (event: StorageEvent) => {
    if (event.key === PENDING_CLOUD_SYNC_OFFER_KEY) {
      listener(event.newValue === '1');
    }
  };
  window.addEventListener(APP_PENDING_SYNC_OFFER_EVENT, onEvent);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(APP_PENDING_SYNC_OFFER_EVENT, onEvent);
    window.removeEventListener('storage', onStorage);
  };
}
