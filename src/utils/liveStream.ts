import { auth } from '../firebase';
import { resolveApiUrl } from './api';

const FALLBACK_LIVE_RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
  iceCandidatePoolSize: 8,
};

export async function getLiveRtcConfig(): Promise<RTCConfiguration> {
  try {
    const idToken = await auth.currentUser?.getIdToken?.();
    if (!idToken) return FALLBACK_LIVE_RTC_CONFIG;
    const res = await fetch(resolveApiUrl('/api/turn-credentials'), {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return FALLBACK_LIVE_RTC_CONFIG;
    const data = (await res.json()) as { iceServers?: RTCIceServer[] };
    if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
      return { iceServers: data.iceServers, iceCandidatePoolSize: 8 };
    }
  } catch {
    // fall back to public STUN
  }
  return FALLBACK_LIVE_RTC_CONFIG;
}

/** Cryptographically random stream key (never Math.random). */
export function generateStreamKey(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `mnd_live_${hex}`;
}

/** Validates HTTPS HLS playback URL (or localhost HTTP for local MediaMTX / Nginx-RTMP). */
export function isValidHlsUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    if (u.protocol === 'https:') return true;
    if (u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isValidIngestUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const u = new URL(trimmed);
    return ['rtmp:', 'rtmps:', 'srt:', 'https:', 'http:'].includes(u.protocol);
  } catch {
    return false;
  }
}

export async function probeHlsStream(
  rawUrl: string
): Promise<{ ok: boolean; message: string; isPlaylist?: boolean }> {
  const url = rawUrl.trim();
  if (!isValidHlsUrl(url)) {
    return {
      ok: false,
      message: 'Укажите корректную https:// ссылку (или http://localhost для локального MediaMTX).',
    };
  }
  try {
    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        ok: false,
        message: `Сервер ответил HTTP ${res.status}. Проверьте, запущен ли поток в OBS.`,
      };
    }
    const text = (await res.text()).slice(0, 512);
    const isPlaylist = text.includes('#EXTM3U');
    if (isPlaylist) {
      return { ok: true, isPlaylist: true, message: 'HLS-плейлист (#EXTM3U) найден и доступен.' };
    }
    return {
      ok: false,
      isPlaylist: false,
      message: 'Ответ получен, но это не HLS-плейлист (#EXTM3U). Проверьте ссылку .m3u8.',
    };
  } catch {
    return {
      ok: false,
      message:
        'Не удалось прочитать поток (поток не запущен, недоступен или сервер не отдаёт CORS-заголовки Access-Control-Allow-Origin).',
    };
  }
}

export interface ParsedExternalLive {
  platform: string;
  embedUrl: string;
  originalUrl: string;
}

export function parseExternalLiveUrl(raw: string): ParsedExternalLive | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^www\./, '').toLowerCase();

  // YouTube
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be') {
    let vid = '';
    if (host === 'youtu.be') {
      vid = u.pathname.replace('/', '').split('/')[0] || '';
    } else if (u.pathname.startsWith('/live/')) {
      vid = u.pathname.split('/live/')[1]?.split('/')[0] || '';
    } else if (u.pathname.startsWith('/embed/')) {
      vid = u.pathname.split('/embed/')[1]?.split('/')[0] || '';
    } else {
      vid = u.searchParams.get('v') || '';
    }
    if (/^[a-zA-Z0-9_-]{6,20}$/.test(vid)) {
      return {
        platform: 'YouTube Live',
        embedUrl: `https://www.youtube.com/embed/${vid}?autoplay=1`,
        originalUrl: u.toString(),
      };
    }
  }

  // Twitch
  if (host === 'twitch.tv' || host === 'm.twitch.tv') {
    const channel = u.pathname.replace(/^\//, '').split('/')[0] || '';
    const parent = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
    if (/^[a-zA-Z0-9_]{2,40}$/.test(channel)) {
      return {
        platform: 'Twitch',
        embedUrl: `https://player.twitch.tv/?channel=${encodeURIComponent(channel)}&parent=${encodeURIComponent(parent)}`,
        originalUrl: u.toString(),
      };
    }
  }

  // Rutube
  if (host === 'rutube.ru') {
    const m = u.pathname.match(/\/(?:video|play\/embed)\/([a-f0-9]{16,40})/i);
    if (m?.[1]) {
      return {
        platform: 'Rutube',
        embedUrl: `https://rutube.ru/play/embed/${m[1]}`,
        originalUrl: u.toString(),
      };
    }
  }

  // VK Live / VK Video
  if (host === 'live.vkplay.ru' || host === 'live.vkvideo.ru') {
    const channel = u.pathname.replace(/^\//, '').split('/')[0] || '';
    if (/^[a-zA-Z0-9_.-]{2,64}$/.test(channel)) {
      return {
        platform: 'VK Видео Live',
        embedUrl: `https://live.vkvideo.ru/app/embed/${encodeURIComponent(channel)}`,
        originalUrl: u.toString(),
      };
    }
  }

  return null;
}

export function formatLiveModeLabel(mode: 'webrtc' | 'hls' | 'external'): string {
  if (mode === 'webrtc') return 'WebRTC (OBS Virtual Camera / Камера)';
  if (mode === 'hls') return 'OBS → RTMP / HLS (.m3u8)';
  return 'Внешний эфир';
}

export function isViewerActive(lastSeenMs?: number): boolean {
  if (!lastSeenMs || !Number.isFinite(lastSeenMs)) return false;
  return Date.now() - lastSeenMs < 65_000;
}

export const LIVE_PLATFORM_OWNER_EMAIL = 'maksimsusaev249@gmail.com';
export const LOCAL_LIVE_PLATFORM_SETTINGS_KEY = 'mender_local_live_platform_settings_v1';

export function buildLiveChatOverlayUrl(
  streamId: string,
  options?: { bg?: 'transparent' | 'dark' | 'light'; font?: number }
): string {
  if (typeof window === 'undefined') return '';
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set('liveChat', streamId);
  url.searchParams.set('bg', options?.bg || 'transparent');
  if (options?.font) url.searchParams.set('font', String(options.font));
  return url.toString();
}

export function getLiveChatChannelName(streamId: string): string {
  return `mender_live_chat_overlay_${streamId}`;
}

export function publishLiveChatOverlaySync(
  streamId: string,
  payload: { stream?: unknown; messages?: unknown[] }
): void {
  if (typeof window === 'undefined') return;
  try {
    if (payload.stream) {
      localStorage.setItem(`mender_live_stream_snapshot_${streamId}`, JSON.stringify(payload.stream));
    }
    if (payload.messages) {
      localStorage.setItem(`mender_local_live_chat_v1_${streamId}`, JSON.stringify(payload.messages));
    }
  } catch {
    // ignore storage errors
  }
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(getLiveChatChannelName(streamId));
      ch.postMessage(payload);
      ch.close();
    }
  } catch {
    // ignore BroadcastChannel errors
  }
}

