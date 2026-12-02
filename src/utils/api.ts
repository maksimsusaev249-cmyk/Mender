import { Capacitor } from '@capacitor/core';
import { REMOTE_MENDER_ORIGIN, getMenderDesktop, isElectronApp } from './electron';

export const API_ORIGIN_STORAGE_KEY = 'mender_api_origin';

export function normalizeApiOrigin(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getSavedCustomApiOrigin(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return normalizeApiOrigin(localStorage.getItem(API_ORIGIN_STORAGE_KEY));
  } catch {
    return null;
  }
}

export function getActiveApiOrigin(): string {
  const custom = getSavedCustomApiOrigin();
  if (custom) return custom;

  const envBase = normalizeApiOrigin(
    (import.meta as any)?.env?.VITE_API_BASE_URL as string | undefined
  );
  if (envBase) return envBase;

  if (typeof window !== 'undefined' && !isElectronApp() && !Capacitor.isNativePlatform()) {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      return window.location.origin;
    }
  }

  return REMOTE_MENDER_ORIGIN;
}

export async function setActiveApiOrigin(nextOrigin: string | null): Promise<string> {
  const normalized = normalizeApiOrigin(nextOrigin);
  if (typeof window !== 'undefined') {
    try {
      if (normalized) {
        localStorage.setItem(API_ORIGIN_STORAGE_KEY, normalized);
      } else {
        localStorage.removeItem(API_ORIGIN_STORAGE_KEY);
      }
      window.dispatchEvent(
        new CustomEvent('mender:api-origin-changed', {
          detail: normalized || REMOTE_MENDER_ORIGIN,
        })
      );
    } catch {
      // ignore storage failure
    }
  }

  const desktop = getMenderDesktop();
  if (desktop?.setRemoteOrigin) {
    const res = await desktop.setRemoteOrigin(normalized || REMOTE_MENDER_ORIGIN);
    return res?.remoteOrigin || normalized || REMOTE_MENDER_ORIGIN;
  }

  return normalized || getActiveApiOrigin();
}

/**
 * Resolves the target API endpoint URL across all Mender runtimes:
 * - Web (Vite dev / Vercel / Cloudflare Pages): relative '/api/...' or saved custom backend origin
 * - Windows Electron Desktop: relative '/api/...' (proxied by electron/main.cjs to currentRemoteOrigin)
 * - Android APK (Capacitor): absolute `${savedOverride || VITE_API_BASE_URL || REMOTE_MENDER_ORIGIN}/api/...`
 */
export function resolveApiUrl(apiPath: string): string {
  const normalizedPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const customOverride = getSavedCustomApiOrigin();
  const configuredBase = normalizeApiOrigin(
    (import.meta as any)?.env?.VITE_API_BASE_URL as string | undefined
  );

  if (Capacitor.isNativePlatform()) {
    const base = customOverride || configuredBase || REMOTE_MENDER_ORIGIN;
    return `${base}${normalizedPath}`;
  }

  if (typeof window !== 'undefined') {
    if (window.location.protocol === 'file:') {
      const base = customOverride || configuredBase || REMOTE_MENDER_ORIGIN;
      return `${base}${normalizedPath}`;
    }

    // In Electron Desktop HTTP proxy mode, always route through same-origin /api/* so Electron's Node proxy avoids CORS & enforces currentRemoteOrigin
    if (isElectronApp()) {
      return normalizedPath;
    }

    if (customOverride && customOverride !== window.location.origin) {
      return `${customOverride}${normalizedPath}`;
    }

    if (configuredBase) {
      const origin = window.location.origin;
      const isLocalDev = origin.includes('localhost') || origin.includes('127.0.0.1');
      if (!isLocalDev && origin !== configuredBase) {
        return `${configuredBase}${normalizedPath}`;
      }
    }
  }

  return normalizedPath;
}

