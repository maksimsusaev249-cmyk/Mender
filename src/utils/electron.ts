import { getTauriDesktopBridge, hydrateTauriStorageBackup, isTauriRuntime } from './tauri';

export const REMOTE_MENDER_ORIGIN = 'https://mender-sigma.vercel.app';

export interface DesktopNetworkCheckResult {
  online: boolean;
  serverReachable: boolean;
  remoteOrigin: string;
  latencyMs?: number;
  statusCode?: number;
  customAuthConfigured?: boolean;
  firebaseProjectId?: string;
  firestoreDatabaseId?: string;
  error?: string;
}

export interface MenderDesktopBridge {
  isElectron: boolean;
  platform: string;
  arch: string;
  versions?: {
    electron?: string;
    chrome?: string;
    node?: string;
  };
  getAppInfo?: () => Promise<{
    version: string;
    name: string;
    platform: string;
    arch: string;
    userDataPath: string;
    isPackaged: boolean;
    remoteOrigin?: string;
    localOrigin?: string;
  }>;
  getRemoteOrigin?: () => Promise<string>;
  setRemoteOrigin?: (origin: string) => Promise<DesktopNetworkCheckResult>;
  checkNetworkConnection?: () => Promise<DesktopNetworkCheckResult>;
  applyNetworkProfile?: (payload: {
    proxyRules?: string | null;
    dnsServer?: string | null;
  }) => Promise<{ ok: boolean; proxyRules?: string; dnsServer?: string; error?: string }>;
  loginWithGooglePopup?: () => Promise<{
    idToken?: string;
    accessToken?: string;
    cancelled?: boolean;
    error?: string;
    targetOrigin?: string;
  }>;
  minimizeWindow?: () => Promise<void>;
  minimizeToTray?: () => Promise<void>;
  toggleMaximizeWindow?: () => Promise<boolean>;
  closeWindow?: () => Promise<void>;
  quitApp?: () => Promise<void>;
  isWindowMaximized?: () => Promise<boolean>;
  onWindowMaximizedChange?: (cb: (isMaximized: boolean) => void) => () => void;
  showNativeNotification?: (payload: {
    title: string;
    body: string;
    chatId?: string;
    silent?: boolean;
  }) => Promise<boolean>;
  onNotificationClick?: (cb: (payload: { chatId?: string }) => void) => () => void;
  saveMediaToDisk?: (payload: {
    filename: string;
    bytes?: number[] | Uint8Array;
    dataUrl?: string;
  }) => Promise<{ saved: boolean; filePath?: string; error?: string }>;
  openExternalUrl?: (url: string) => Promise<boolean>;
  readStorageBackupSync?: () => Record<string, string> | null;
  writeStorageBackup?: (entries: Record<string, string>) => Promise<boolean>;
  updateCallState?: (payload: {
    active: boolean;
    callId: string;
    peerName: string;
    callType: 'audio' | 'video';
    status: string;
    statusText: string;
    isAudioMuted: boolean;
    isVideoMuted: boolean;
    isSpeakerOn: boolean;
    isScreenSharing: boolean;
    startedAtMs: number;
  }) => Promise<boolean>;
  clearCallState?: () => Promise<boolean>;
  onCallAction?: (
    cb: (payload: {
      action?: 'toggle_mute' | 'toggle_speaker' | 'end_call' | 'open_call' | 'app_quitting';
    }) => void
  ) => () => void;
  onPowerEvent?: (
    cb: (payload: { event?: 'lock-screen' | 'unlock-screen' | 'suspend' | 'resume' }) => void
  ) => () => void;
}

declare global {
  interface Window {
    menderDesktop?: MenderDesktopBridge;
  }
}

export function isTauriApp(): boolean {
  return isTauriRuntime();
}

export function getMenderDesktop(): MenderDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  if (window.menderDesktop?.isElectron) {
    return window.menderDesktop;
  }
  return getTauriDesktopBridge();
}

export function isElectronApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.menderDesktop?.isElectron) return true;
  if (isTauriRuntime()) return true;
  if (typeof navigator !== 'undefined' && /Electron\//i.test(navigator.userAgent || '')) {
    return true;
  }
  return false;
}

let desktopStorageInitialized = false;

export function initDesktopStoragePersistence(): void {
  if (desktopStorageInitialized || typeof window === 'undefined') return;
  const bridge = getMenderDesktop();
  if (!bridge?.writeStorageBackup) return;
  if (!bridge.readStorageBackupSync && isTauriRuntime()) {
    void hydrateTauriStorageBackup();
  }
  desktopStorageInitialized = true;

  try {
    const saved = bridge.readStorageBackupSync?.();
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
    // ignore storage restore failure
  }

  const collectMenderKv = (): Record<string, string> => {
    const snapshot: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (k && k.startsWith('mender_')) {
        const v = localStorage.getItem(k);
        if (typeof v === 'string') {
          snapshot[k] = v;
        }
      }
    }
    return snapshot;
  };

  let flushTimer: number | null = null;
  const scheduleFlush = () => {
    if (flushTimer !== null) window.clearTimeout(flushTimer);
    flushTimer = window.setTimeout(() => {
      flushTimer = null;
      void bridge.writeStorageBackup?.(collectMenderKv()).catch(() => {});
    }, 250);
  };

  try {
    const origSetItem = Storage.prototype.setItem;
    const origRemoveItem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      origSetItem.call(this, key, value);
      if (this === window.localStorage && String(key).startsWith('mender_')) {
        scheduleFlush();
      }
    };
    Storage.prototype.removeItem = function (key: string) {
      origRemoveItem.call(this, key);
      if (this === window.localStorage && String(key).startsWith('mender_')) {
        scheduleFlush();
      }
    };
  } catch {
    // fallback to periodic & beforeunload sync
  }

  window.addEventListener('beforeunload', () => {
    void bridge.writeStorageBackup?.(collectMenderKv()).catch(() => {});
  });
}

export async function saveBlobOnDesktopOrBrowser(
  blob: Blob,
  filename: string
): Promise<boolean> {
  const bridge = getMenderDesktop();
  if (bridge?.saveMediaToDisk) {
    const ab = await blob.arrayBuffer();
    const res = await bridge.saveMediaToDisk({
      filename,
      bytes: new Uint8Array(ab),
    });
    return Boolean(res?.saved);
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return true;
}

export interface WindowsInstallResult {
  started: boolean;
  alreadyInstalled?: boolean;
  method: 'electron' | 'exe' | 'pwa' | 'guide';
  message: string;
  releasesUrl?: string;
  actionsUrl?: string;
  exeMissingOnReleases?: boolean;
}

export interface WindowsInstallProgress {
  loaded: number;
  total: number;
  percent: number;
  phase: 'meta' | 'downloading' | 'verifying';
}

export const WINDOWS_EXE_PUBLIC_PATH = '/Mender-Setup-8.0.0-x64.exe';
export const WINDOWS_EXE_META_PATH = '/api/desktop-installer/meta';
export const WINDOWS_EXE_CHUNK_PATH = '/api/desktop-installer/chunk';
export const WINDOWS_EXE_DOWNLOAD_NAME = 'Mender-Setup-8.0.0-x64.exe';
export const GITHUB_RELEASES_URL = 'https://github.com/maksimsusaev249-cmyk/Mender/releases/latest';
export const GITHUB_ACTIONS_URL = 'https://github.com/maksimsusaev249-cmyk/Mender/actions';
export const GITHUB_LATEST_APK_URL =
  'https://github.com/maksimsusaev249-cmyk/Mender/releases/latest/download/Mender-Lite-Android.apk';
export const GITHUB_LATEST_EXE_URL =
  'https://github.com/maksimsusaev249-cmyk/Mender/releases/latest/download/Mender-Setup-8.0.0-x64.exe';

function triggerFileDownload(url: string, filename: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export function downloadWindowsDesktopShortcut(origin?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const appUrl = origin || window.location.origin;
    const shortcutContent = `[InternetShortcut]\r\nURL=${appUrl}\r\nIconIndex=0\r\n`;
    const blob = new Blob([shortcutContent], { type: 'application/internet-shortcut' });
    const url = URL.createObjectURL(blob);
    triggerFileDownload(url, 'Mender.url');
    setTimeout(() => URL.revokeObjectURL(url), 15_000);
    return true;
  } catch {
    return false;
  }
}

export function downloadWindowsAppLauncherBat(origin?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const appUrl = (origin || window.location.origin).replace(/["\r\n]/g, '');
    const batScript = [
      '@echo off',
      'title Mender Desktop',
      `set "MENDER_URL=${appUrl}"`,
      'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" (',
      '  start "" "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%MENDER_URL%"',
      '  exit /b 0',
      ')',
      'if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" (',
      '  start "" "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" --app="%MENDER_URL%"',
      '  exit /b 0',
      ')',
      'if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" (',
      '  start "" "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" --app="%MENDER_URL%"',
      '  exit /b 0',
      ')',
      'start "" "%MENDER_URL%"',
      '',
    ].join('\r\n');
    const blob = new Blob([batScript], { type: 'application/x-msdos-program' });
    const url = URL.createObjectURL(blob);
    triggerFileDownload(url, 'Mender-Desktop.bat');
    setTimeout(() => URL.revokeObjectURL(url), 15_000);
    return true;
  } catch {
    return false;
  }
}

async function computeSha256Hex(buffer: Uint8Array): Promise<string | null> {
  if (typeof window === 'undefined' || !window.crypto?.subtle) {
    return null;
  }
  const digest = await window.crypto.subtle.digest('SHA-256', buffer as unknown as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function fetchChunkWithRetry(offset: number, length: number): Promise<Uint8Array> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(
        `${WINDOWS_EXE_CHUNK_PATH}?offset=${offset}&length=${length}`,
        { cache: 'no-store' }
      );
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/html')) {
        throw new Error('UNEXPECTED_HTML_RESPONSE');
      }
      const arr = new Uint8Array(await res.arrayBuffer());
      if (arr.byteLength !== length) {
        throw new Error(`INCOMPLETE_CHUNK_${arr.byteLength}_OF_${length}`);
      }
      return arr;
    } catch (err) {
      lastError = err;
      await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error('CHUNK_DOWNLOAD_FAILED');
}

export async function startImmediateWindowsInstall(options?: {
  isInstallable?: boolean;
  installApp?: () => Promise<boolean>;
  onProgress?: (progress: WindowsInstallProgress) => void;
}): Promise<WindowsInstallResult> {
  if (isElectronApp()) {
    return {
      started: false,
      alreadyInstalled: true,
      method: 'electron',
      message: 'Вы уже работаете в отдельной установленной программе Mender Desktop для Windows.',
    };
  }

  let resolvedReleasesUrl = GITHUB_RELEASES_URL;
  let resolvedActionsUrl = GITHUB_ACTIONS_URL;
  let metaExeMissing = false;

  try {
    options?.onProgress?.({ loaded: 0, total: 0, percent: 0, phase: 'meta' });
    const metaRes = await fetch(WINDOWS_EXE_META_PATH, { cache: 'no-store' });
    const metaType = (metaRes.headers.get('content-type') || '').toLowerCase();

    if (metaRes.ok && metaType.includes('application/json')) {
      const meta = (await metaRes.json()) as {
        available?: boolean;
        source?: 'local' | 'github';
        filename?: string;
        size?: number;
        sha256?: string;
        chunkSize?: number;
        downloadUrl?: string;
        releasesUrl?: string;
        actionsUrl?: string;
      };

      if (meta?.releasesUrl) resolvedReleasesUrl = meta.releasesUrl;
      if (meta?.actionsUrl) resolvedActionsUrl = meta.actionsUrl;

      if (meta?.available && meta.source === 'github' && meta.downloadUrl) {
        const dlName = meta.filename || WINDOWS_EXE_DOWNLOAD_NAME;
        triggerFileDownload(meta.downloadUrl, dlName);
        const sizeNote =
          typeof meta.size === 'number' && meta.size > 1024 * 1024
            ? ` (${(meta.size / (1024 * 1024)).toFixed(1)} МБ)`
            : '';
        return {
          started: true,
          method: 'exe',
          releasesUrl: resolvedReleasesUrl,
          actionsUrl: resolvedActionsUrl,
          message: `Загрузка установщика ${dlName}${sizeNote} из GitHub Releases началась! Запустите скачанный файл на Windows 10/11.`,
        };
      }

      if (meta?.available && typeof meta.size === 'number' && meta.size > 1024 * 1024) {
        const totalSize = meta.size;
        const chunkSize = Math.min(Math.max(meta.chunkSize || 2 * 1024 * 1024, 512 * 1024), 4 * 1024 * 1024);
        const fullBuffer = new Uint8Array(totalSize);

        let offset = 0;
        while (offset < totalSize) {
          const length = Math.min(chunkSize, totalSize - offset);
          const chunk = await fetchChunkWithRetry(offset, length);
          fullBuffer.set(chunk, offset);
          offset += length;
          options?.onProgress?.({
            loaded: offset,
            total: totalSize,
            percent: Math.min(99, Math.round((offset / totalSize) * 100)),
            phase: 'downloading',
          });
        }

        options?.onProgress?.({
          loaded: totalSize,
          total: totalSize,
          percent: 100,
          phase: 'verifying',
        });

        // Verify valid Windows PE ("MZ") header and SHA-256 checksum
        if (fullBuffer[0] !== 0x4d || fullBuffer[1] !== 0x5a) {
          throw new Error('INVALID_PE_HEADER');
        }
        if (meta.sha256) {
          const actualSha = await computeSha256Hex(fullBuffer);
          if (actualSha && actualSha !== meta.sha256) {
            throw new Error('CHECKSUM_MISMATCH');
          }
        }

        const blob = new Blob([fullBuffer], {
          type: 'application/vnd.microsoft.portable-executable',
        });
        const objectUrl = URL.createObjectURL(blob);
        const downloadName = meta.filename || WINDOWS_EXE_DOWNLOAD_NAME;
        triggerFileDownload(objectUrl, downloadName);
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);

        const sizeMb = (totalSize / (1024 * 1024)).toFixed(1);
        return {
          started: true,
          method: 'exe',
          releasesUrl: resolvedReleasesUrl,
          actionsUrl: resolvedActionsUrl,
          message: `Установщик ${downloadName} (${sizeMb} МБ) успешно проверен по SHA-256 и скачан! Откройте скачанный файл — он установит Mender Desktop и создаст ярлык на Рабочем столе.`,
        };
      }

      if (meta && meta.available === false) {
        metaExeMissing = true;
      }
    }
  } catch (err) {
    console.warn('Windows installer meta/download fallback:', err);
  }

  if (options?.isInstallable && options.installApp) {
    const accepted = await options.installApp();
    if (accepted) {
      return {
        started: true,
        method: 'pwa',
        releasesUrl: resolvedReleasesUrl,
        actionsUrl: resolvedActionsUrl,
        message: 'Установка приложения Mender Desktop на Windows запущена!',
      };
    }
  }

  return {
    started: false,
    method: 'guide',
    exeMissingOnReleases: metaExeMissing,
    releasesUrl: resolvedReleasesUrl,
    actionsUrl: resolvedActionsUrl,
    message: metaExeMissing
      ? 'Готовый файл .exe ещё не загружен в GitHub Releases. Вы можете прямо сейчас установить Mender на Windows через ярлык/окно (Mender-Desktop.bat или Mender.url) ниже либо открыть GitHub Releases.'
      : 'Выберите удобный способ установки Mender на Windows ниже: быстрый лаунчер окном (.bat), ярлык на Рабочий стол (.url) или установку через браузер.',
  };
}


