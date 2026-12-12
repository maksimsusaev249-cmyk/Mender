import { getMenderDesktop } from './electron';

export type BrowserNotificationPermissionState = NotificationPermission | 'unsupported';

export function isBrowserNotificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export function getBrowserNotificationPermission(): BrowserNotificationPermissionState {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  return window.Notification.permission;
}

export async function requestBrowserNotificationPermission(): Promise<BrowserNotificationPermissionState> {
  if (!isBrowserNotificationSupported()) return 'unsupported';
  if (window.Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    const result = await new Promise<NotificationPermission>((resolve, reject) => {
      try {
        const maybePromise = window.Notification.requestPermission(perm => {
          resolve(perm);
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve, reject);
        }
      } catch (err) {
        reject(err);
      }
    });
    return result;
  } catch {
    return window.Notification.permission || 'default';
  }
}

export async function showBrowserOrNativeNotification(payload: {
  title: string;
  body: string;
  chatId?: string;
  silent?: boolean;
  tag?: string;
  icon?: string;
}): Promise<boolean> {
  const desktop = getMenderDesktop();
  if (desktop?.showNativeNotification) {
    try {
      return await desktop.showNativeNotification({
        title: payload.title,
        body: payload.body,
        chatId: payload.chatId,
        silent: payload.silent,
      });
    } catch {
      // fallback to web Notification if available
    }
  }

  if (!isBrowserNotificationSupported() || window.Notification.permission !== 'granted') {
    return false;
  }

  try {
    const note = new window.Notification(payload.title, {
      body: payload.body,
      icon: payload.icon || '/icon.svg',
      badge: '/icon.svg',
      tag: payload.tag || payload.chatId || 'mender_notification',
      silent: Boolean(payload.silent),
    });

    note.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore focus restrictions
      }
      if (payload.chatId) {
        window.dispatchEvent(
          new CustomEvent('mender:open-chat', {
            detail: { chatId: payload.chatId },
          })
        );
      }
      note.close();
    };

    window.setTimeout(() => {
      try {
        note.close();
      } catch {
        // ignore
      }
    }, 8000);

    return true;
  } catch {
    return false;
  }
}
