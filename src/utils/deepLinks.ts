import { REMOTE_MENDER_ORIGIN } from './electron';

export type MenderDeepLinkKind = 'post' | 'video' | 'reel';

export interface MenderDeepLink {
  kind: MenderDeepLinkKind;
  id: string;
  commentId?: string;
}

export interface PendingDeepLink extends MenderDeepLink {
  createdAt: number;
}

const ID_PATTERN = /^[a-zA-Z0-9_-]{3,128}$/;
const PENDING_STORAGE_KEY = 'mender_pending_deep_link_v1';
const PENDING_TTL_MS = 60_000;

let inMemoryPendingDeepLink: PendingDeepLink | null = null;

function isValidId(value?: string | null): value is string {
  return Boolean(value && ID_PATTERN.test(value.trim()));
}

export function isMenderAppHost(hostname: string, origin: string): boolean {
  const host = (hostname || '').toLowerCase();
  if (typeof window !== 'undefined' && origin === window.location.origin) {
    return true;
  }
  return (
    host.includes('mender') ||
    host.startsWith('ais-dev-') ||
    host.startsWith('ais-pre-') ||
    host === 'localhost' ||
    host === '127.0.0.1'
  );
}

/**
 * Returns a publicly shareable origin when running inside Capacitor/Electron/file://
 * so links sent to other devices always open properly.
 */
export function getShareableMenderOrigin(): string {
  if (typeof window === 'undefined') return REMOTE_MENDER_ORIGIN;
  const { protocol, hostname, origin } = window.location;
  const host = (hostname || '').toLowerCase();
  if (
    !origin ||
    origin === 'null' ||
    protocol === 'file:' ||
    protocol === 'capacitor:' ||
    protocol === 'ionic:' ||
    protocol === 'app:' ||
    protocol === 'tauri:' ||
    host === 'capacitor'
  ) {
    return REMOTE_MENDER_ORIGIN;
  }
  return origin;
}

export function buildMenderDeepLinkUrl(
  kind: MenderDeepLinkKind,
  id: string,
  commentId?: string
): string {
  const base = getShareableMenderOrigin();
  const params = new URLSearchParams();
  params.set(kind, id);
  if (commentId && isValidId(commentId)) {
    params.set('comment', commentId.trim());
  }
  return `${base}/?${params.toString()}`;
}

export function parseMenderDeepLinkFromSearch(search: string): MenderDeepLink | null {
  try {
    const sp = new URLSearchParams(search || '');
    const rawComment = sp.get('comment')?.trim();
    const commentId = isValidId(rawComment) ? rawComment : undefined;

    const rawReel = sp.get('reel')?.trim();
    if (isValidId(rawReel)) {
      return { kind: 'reel', id: rawReel, commentId };
    }

    const rawVideo = sp.get('video')?.trim();
    if (isValidId(rawVideo)) {
      return { kind: 'video', id: rawVideo, commentId };
    }

    const rawPost = sp.get('post')?.trim();
    if (isValidId(rawPost)) {
      return { kind: 'post', id: rawPost, commentId };
    }
  } catch {
    // ignore malformed query string
  }
  return null;
}

export function extractMenderDeepLink(rawUrl: string): MenderDeepLink | null {
  try {
    const trimmed = (rawUrl || '').trim();
    if (!trimmed) return null;

    const fallbackOrigin =
      typeof window !== 'undefined' && window.location.origin && window.location.origin !== 'null'
        ? window.location.origin
        : REMOTE_MENDER_ORIGIN;

    const normalized =
      trimmed.startsWith('http://') || trimmed.startsWith('https://')
        ? trimmed
        : trimmed.startsWith('www.')
        ? `https://${trimmed}`
        : trimmed.startsWith('/?') || trimmed.startsWith('?')
        ? `${fallbackOrigin}${trimmed.startsWith('/') ? trimmed : `/${trimmed}`}`
        : '';

    if (!normalized) return null;
    const parsed = new URL(normalized);
    if (!isMenderAppHost(parsed.hostname, parsed.origin)) {
      return null;
    }

    return parseMenderDeepLinkFromSearch(parsed.search);
  } catch {
    return null;
  }
}

export function setPendingDeepLink(link: MenderDeepLink): void {
  const entry: PendingDeepLink = {
    kind: link.kind,
    id: link.id,
    ...(link.commentId ? { commentId: link.commentId } : {}),
    createdAt: Date.now(),
  };
  inMemoryPendingDeepLink = entry;
  try {
    sessionStorage.setItem(PENDING_STORAGE_KEY, JSON.stringify(entry));
  } catch {
    // ignore storage errors
  }
}

export function peekPendingDeepLink(kind?: MenderDeepLinkKind): PendingDeepLink | null {
  let candidate = inMemoryPendingDeepLink;
  if (!candidate) {
    try {
      const raw = sessionStorage.getItem(PENDING_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PendingDeepLink>;
        if (
          parsed &&
          (parsed.kind === 'post' || parsed.kind === 'video' || parsed.kind === 'reel') &&
          isValidId(parsed.id) &&
          typeof parsed.createdAt === 'number'
        ) {
          candidate = {
            kind: parsed.kind,
            id: parsed.id,
            commentId: isValidId(parsed.commentId) ? parsed.commentId : undefined,
            createdAt: parsed.createdAt,
          };
          inMemoryPendingDeepLink = candidate;
        }
      }
    } catch {
      // ignore storage errors
    }
  }
  if (!candidate) return null;
  if (Date.now() - candidate.createdAt > PENDING_TTL_MS) {
    clearPendingDeepLink();
    return null;
  }
  if (kind && candidate.kind !== kind) return null;
  return candidate;
}

export function clearPendingDeepLink(kind?: MenderDeepLinkKind, id?: string): void {
  const current = peekPendingDeepLink();
  if (kind && current && current.kind !== kind) return;
  if (id && current && current.id !== id) return;
  inMemoryPendingDeepLink = null;
  try {
    sessionStorage.removeItem(PENDING_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function consumePendingDeepLink(kind: MenderDeepLinkKind): PendingDeepLink | null {
  const found = peekPendingDeepLink(kind);
  if (!found) return null;
  clearPendingDeepLink(kind, found.id);
  return found;
}

export function clearDeepLinkQueryParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    ['post', 'reel', 'video', 'comment'].forEach(key => {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    });
    if (changed) {
      const next = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(window.history.state, '', next || '/');
    }
  } catch {
    // ignore history errors
  }
}

export function dispatchMenderDeepLink(link: MenderDeepLink): void {
  if (typeof window === 'undefined' || !isValidId(link.id)) return;
  setPendingDeepLink(link);
  if (link.kind === 'post') {
    window.dispatchEvent(
      new CustomEvent('mender:open-post-link', {
        detail: { postId: link.id, commentId: link.commentId },
      })
    );
  } else {
    window.dispatchEvent(
      new CustomEvent('mender:open-video-link', {
        detail: {
          kind: link.kind,
          videoId: link.id,
          commentId: link.commentId,
        },
      })
    );
  }
}
