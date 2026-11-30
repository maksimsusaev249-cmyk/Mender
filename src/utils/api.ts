import { Capacitor } from '@capacitor/core';
import { REMOTE_MENDER_ORIGIN, isElectronApp } from './electron';

/**
 * Resolves the target API endpoint URL across all Mender runtimes:
 * - Web (Vite dev / Vercel / Cloudflare Pages): relative '/api/...'
 * - Windows Electron Desktop: relative '/api/...' (proxied by electron/main.cjs to REMOTE_API_ORIGIN)
 * - Android APK (Capacitor): absolute `${VITE_API_BASE_URL || REMOTE_MENDER_ORIGIN}/api/...`
 *   because Capacitor WebView loads assets from https://localhost.
 */
export function resolveApiUrl(apiPath: string): string {
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const configuredBase = (
    (import.meta as any)?.env?.VITE_API_BASE_URL as string | undefined
  )
    ?.trim()
    .replace(/\/+$/, '');

  if (Capacitor.isNativePlatform()) {
    const base = configuredBase || REMOTE_MENDER_ORIGIN;
    return `${base}${normalizedPath}`;
  }

  if (typeof window !== 'undefined') {
    if (window.location.protocol === 'file:') {
      const base = configuredBase || REMOTE_MENDER_ORIGIN;
      return `${base}${normalizedPath}`;
    }
    if (!isElectronApp() && configuredBase) {
      const origin = window.location.origin;
      const isLocalDev = origin.includes('localhost') || origin.includes('127.0.0.1');
      if (!isLocalDev && origin !== configuredBase) {
        return `${configuredBase}${normalizedPath}`;
      }
    }
  }

  return normalizedPath;
}
