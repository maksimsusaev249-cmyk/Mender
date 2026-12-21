import type { DesktopNetworkCheckResult, MenderDesktopBridge } from './electron';

interface TauriInternals {
  invoke: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

interface TauriGlobalEvent {
  listen?: <T = unknown>(
    event: string,
    handler: (event: { payload: T }) => void
  ) => Promise<() => void>;
}

interface TauriWindow extends Window {
  __TAURI_INTERNALS__?: TauriInternals;
  __TAURI__?: {
    core?: {
      invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
    };
    event?: TauriGlobalEvent;
  };
}

function getTauriWindow(): TauriWindow | null {
  if (typeof window === 'undefined') return null;
  return window as TauriWindow;
}

export function isTauriRuntime(): boolean {
  const win = getTauriWindow();
  return Boolean(win?.__TAURI_INTERNALS__?.invoke || win?.__TAURI__?.core?.invoke);
}

async function tauriInvoke<T = unknown>(
  command: string,
  args?: Record<string, unknown>
): Promise<T> {
  const win = getTauriWindow();
  if (win?.__TAURI__?.core?.invoke) {
    return win.__TAURI__.core.invoke<T>(command, args);
  }
  if (win?.__TAURI_INTERNALS__?.invoke) {
    return win.__TAURI_INTERNALS__.invoke<T>(command, args);
  }
  throw new Error('TAURI_RUNTIME_UNAVAILABLE');
}

function tauriListen<T = unknown>(
  eventName: string,
  callback: (payload: T) => void
): () => void {
  const win = getTauriWindow();
  const listenFn = win?.__TAURI__?.event?.listen;
  if (!listenFn) {
    return () => {};
  }
  let active = true;
  let unlisten: (() => void) | null = null;
  void listenFn<T>(eventName, event => {
    if (active) callback(event.payload);
  })
    .then(fn => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    })
    .catch(() => {});
  return () => {
    active = false;
    unlisten?.();
  };
}

let cachedTauriBridge: MenderDesktopBridge | null = null;

export function getTauriDesktopBridge(): MenderDesktopBridge | null {
  if (!isTauriRuntime()) return null;
  if (cachedTauriBridge) return cachedTauriBridge;

  cachedTauriBridge = {
    isElectron: true,
    platform: typeof navigator !== 'undefined' ? navigator.platform || 'desktop' : 'desktop',
    arch: 'native',
    getAppInfo: () => tauriInvoke('get_app_info'),
    getRemoteOrigin: () => tauriInvoke<string>('get_remote_origin'),
    setRemoteOrigin: origin =>
      tauriInvoke<DesktopNetworkCheckResult>('set_remote_origin', { origin }),
    checkNetworkConnection: () => tauriInvoke<DesktopNetworkCheckResult>('check_network'),
    applyNetworkProfile: payload =>
      tauriInvoke('apply_network_profile', { payload }),
    minimizeWindow: () => tauriInvoke<void>('window_minimize'),
    minimizeToTray: () => tauriInvoke<void>('window_hide_to_tray'),
    toggleMaximizeWindow: () => tauriInvoke<boolean>('window_toggle_maximize'),
    closeWindow: () => tauriInvoke<void>('window_close'),
    quitApp: () => tauriInvoke<void>('app_quit'),
    isWindowMaximized: () => tauriInvoke<boolean>('window_is_maximized'),
    onWindowMaximizedChange: cb =>
      tauriListen<boolean>('mender:window-maximized', isMax => cb(Boolean(isMax))),
    showNativeNotification: payload =>
      tauriInvoke<boolean>('show_notification', { payload }),
    onNotificationClick: cb =>
      tauriListen<{ chatId?: string }>('mender:notification-click', p => cb(p || {})),
    saveMediaToDisk: payload =>
      tauriInvoke('save_media_to_disk', {
        payload: {
          filename: payload.filename,
          dataUrl: payload.dataUrl,
          bytes:
            payload.bytes instanceof Uint8Array
              ? Array.from(payload.bytes)
              : payload.bytes,
        },
      }),
    openExternalUrl: url => tauriInvoke<boolean>('open_external', { url }),
    writeStorageBackup: entries => tauriInvoke<boolean>('kv_sync_all', { entries }),
    updateCallState: payload => tauriInvoke<boolean>('call_update_state', { payload }),
    clearCallState: () => tauriInvoke<boolean>('call_clear_state'),
  };

  return cachedTauriBridge;
}

export async function hydrateTauriStorageBackup(): Promise<void> {
  if (!isTauriRuntime() || typeof window === 'undefined') return;
  try {
    const saved = await tauriInvoke<Record<string, string> | null>('kv_read_all');
    if (saved && typeof saved === 'object') {
      for (const [key, val] of Object.entries(saved)) {
        if (
          typeof key === 'string' &&
          key.startsWith('mender_') &&
          typeof val === 'string' &&
          localStorage.getItem(key) === null
        ) {
          localStorage.setItem(key, val);
        }
      }
    }
  } catch {
    // ignore backup restore failures
  }
}
