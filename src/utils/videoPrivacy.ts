import {
  MenderVideo,
  VideoContentType,
  VideoWatchAccess,
  VideoCommentAccess,
  VideoShareAccess,
  VideoDownloadAccess,
  VideoCommentMediaAccess,
  VisibilityType,
} from '../types';

export interface VideoPrivacySettings {
  watchAccess: VideoWatchAccess;
  watchAllowedUserIds: string[];
  commentAccess: VideoCommentAccess;
  commentAllowedUserIds: string[];
  shareAccess: VideoShareAccess;
  downloadAccess: VideoDownloadAccess;
  commentMediaAccess: VideoCommentMediaAccess;
  commentMediaAllowedUserIds: string[];
}

export interface VideoAccessContext {
  friendsUids: string[];
  isSubscribedToAuthor: (authorId: string) => boolean;
}

export const DEFAULT_VIDEO_PRIVACY: VideoPrivacySettings = {
  watchAccess: 'everyone',
  watchAllowedUserIds: [],
  commentAccess: 'everyone',
  commentAllowedUserIds: [],
  shareAccess: 'everyone',
  downloadAccess: 'everyone',
  commentMediaAccess: 'everyone',
  commentMediaAllowedUserIds: [],
};

export const WATCH_ACCESS_OPTIONS: Array<{ value: VideoWatchAccess; label: string; hint: string }> = [
  { value: 'everyone', label: 'Все', hint: 'Видео видно всем пользователям Mender' },
  { value: 'subscribers', label: 'Подписчики', hint: 'Только ваши подписчики и друзья' },
  { value: 'friends', label: 'Друзья', hint: 'Только взаимные друзья' },
  { value: 'selected', label: 'Некоторые люди', hint: 'Только выбранные вами пользователи' },
  { value: 'only_me', label: 'Только я', hint: 'Приватное видео, видно только вам' },
];

export const COMMENT_ACCESS_OPTIONS: Array<{ value: VideoCommentAccess; label: string; hint: string }> = [
  { value: 'everyone', label: 'Все', hint: 'Любой, кто может смотреть видео' },
  { value: 'subscribers', label: 'Подписчики', hint: 'Только ваши подписчики и друзья' },
  { value: 'friends', label: 'Друзья', hint: 'Только взаимные друзья' },
  { value: 'selected', label: 'Некоторые люди', hint: 'Выбранные подписчики или друзья' },
  { value: 'nobody', label: 'Никто', hint: 'Комментарии полностью отключены' },
];

export const SHARE_ACCESS_OPTIONS: Array<{ value: VideoShareAccess; label: string; hint: string }> = [
  { value: 'everyone', label: 'Все', hint: 'Все, у кого есть доступ к просмотру' },
  { value: 'subscribers', label: 'Подписчики', hint: 'Только подписчики и друзья' },
  { value: 'friends', label: 'Друзья', hint: 'Только взаимные друзья' },
  { value: 'only_me', label: 'Только я', hint: 'Пересылать в чаты можете только вы' },
];

export const DOWNLOAD_ACCESS_OPTIONS: Array<{ value: VideoDownloadAccess; label: string; hint: string }> = [
  { value: 'everyone', label: 'Все', hint: 'Скачивать могут все зрители' },
  { value: 'subscribers', label: 'Подписчики', hint: 'Только подписчики и друзья' },
  { value: 'friends', label: 'Друзья', hint: 'Только взаимные друзья' },
  { value: 'only_me', label: 'Только я', hint: 'Скачивание доступно только автору' },
  { value: 'nobody', label: 'Никто', hint: 'Скачивание отключено для всех' },
];

export const COMMENT_MEDIA_ACCESS_OPTIONS: Array<{
  value: VideoCommentMediaAccess;
  label: string;
  hint: string;
}> = [
  { value: 'everyone', label: 'Все', hint: 'Все, кто может комментировать' },
  { value: 'subscribers', label: 'Подписчики', hint: 'Только подписчики и друзья' },
  { value: 'friends', label: 'Друзья', hint: 'Только взаимные друзья' },
  { value: 'selected', label: 'Некоторые люди', hint: 'Только выбранные пользователи' },
  { value: 'only_me', label: 'Только я', hint: 'GIF и стикеры может отправлять только автор' },
  { value: 'nobody', label: 'Никто', hint: 'GIF и стикеры в комментариях запрещены' },
];

export const MAX_SELECTED_VIDEO_USERS = 50;

export function sanitizeAllowedUserIds(ids?: string[] | null): string[] {
  if (!Array.isArray(ids)) return [];
  const unique = new Set<string>();
  for (const raw of ids) {
    const clean = String(raw || '').trim();
    if (clean && /^[a-zA-Z0-9_-]{1,128}$/.test(clean)) {
      unique.add(clean);
      if (unique.size >= MAX_SELECTED_VIDEO_USERS) break;
    }
  }
  return Array.from(unique);
}

export function isReelVideo(video?: Partial<MenderVideo> | null): boolean {
  if (!video) return false;
  return video.isReel === true || video.contentType === 'reel';
}

export function getVideoContentType(video?: Partial<MenderVideo> | null): VideoContentType {
  return isReelVideo(video) ? 'reel' : 'video';
}

export function extractVideoPrivacy(video?: Partial<MenderVideo> | null): VideoPrivacySettings {
  if (!video) return { ...DEFAULT_VIDEO_PRIVACY };
  const legacyPrivate = video.visibility === 'private';
  return {
    watchAccess: video.watchAccess || (legacyPrivate ? 'only_me' : 'everyone'),
    watchAllowedUserIds: sanitizeAllowedUserIds(video.watchAllowedUserIds),
    commentAccess: video.commentAccess || 'everyone',
    commentAllowedUserIds: sanitizeAllowedUserIds(video.commentAllowedUserIds),
    shareAccess: video.shareAccess || 'everyone',
    downloadAccess: video.downloadAccess || 'everyone',
    commentMediaAccess: video.commentMediaAccess || 'everyone',
    commentMediaAllowedUserIds: sanitizeAllowedUserIds(video.commentMediaAllowedUserIds),
  };
}

export function watchAccessToVisibility(watchAccess: VideoWatchAccess): VisibilityType {
  return watchAccess === 'everyone' ? 'public' : 'private';
}

function isFriendOrSubscriber(
  authorId: string,
  viewerUid: string,
  ctx: VideoAccessContext
): { isFriend: boolean; isSubscriber: boolean } {
  if (!authorId || !viewerUid) return { isFriend: false, isSubscriber: false };
  const isFriend = ctx.friendsUids.includes(authorId);
  const isSubscriber = isFriend || ctx.isSubscribedToAuthor(authorId);
  return { isFriend, isSubscriber };
}

export function canWatchVideo(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): boolean {
  if (!video) return false;
  if (viewerUid && video.authorId === viewerUid) return true;
  if (video.status !== 'published') return false;

  const p = extractVideoPrivacy(video);
  if (p.watchAccess === 'everyone') return true;
  if (!viewerUid) return false;
  if (p.watchAccess === 'only_me') return false;
  if (p.watchAccess === 'selected') return p.watchAllowedUserIds.includes(viewerUid);

  const rel = isFriendOrSubscriber(video.authorId, viewerUid, ctx);
  if (p.watchAccess === 'friends') return rel.isFriend;
  if (p.watchAccess === 'subscribers') return rel.isSubscriber;
  return false;
}

export function getCommentAccessResult(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): { allowed: boolean; reason?: string } {
  if (!video) return { allowed: false, reason: 'Видео недоступно.' };
  const p = extractVideoPrivacy(video);
  if (p.commentAccess === 'nobody') {
    return { allowed: false, reason: 'Автор отключил комментарии для этого видео.' };
  }
  if (!viewerUid) return { allowed: false, reason: 'Войдите в аккаунт, чтобы комментировать.' };
  if (video.authorId === viewerUid) return { allowed: true };
  if (!canWatchVideo(video, viewerUid, ctx)) {
    return { allowed: false, reason: 'Нет доступа к этому видео.' };
  }
  if (p.commentAccess === 'everyone') return { allowed: true };
  if (p.commentAccess === 'selected') {
    return p.commentAllowedUserIds.includes(viewerUid)
      ? { allowed: true }
      : { allowed: false, reason: 'Автор ограничил комментарии выбранным списком пользователей.' };
  }
  const rel = isFriendOrSubscriber(video.authorId, viewerUid, ctx);
  if (p.commentAccess === 'friends') {
    return rel.isFriend
      ? { allowed: true }
      : { allowed: false, reason: 'Комментировать могут только друзья автора.' };
  }
  if (p.commentAccess === 'subscribers') {
    return rel.isSubscriber
      ? { allowed: true }
      : { allowed: false, reason: 'Комментировать могут только подписчики автора. Подпишитесь, чтобы оставить комментарий.' };
  }
  return { allowed: false, reason: 'Комментирование недоступно.' };
}

export function canCommentOnVideo(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): boolean {
  return getCommentAccessResult(video, viewerUid, ctx).allowed;
}

export function getShareAccessResult(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): { allowed: boolean; reason?: string } {
  if (!video) return { allowed: false, reason: 'Видео недоступно.' };
  if (!viewerUid) return { allowed: false, reason: 'Войдите в аккаунт, чтобы пересылать видео.' };
  if (video.authorId === viewerUid) return { allowed: true };
  if (!canWatchVideo(video, viewerUid, ctx)) {
    return { allowed: false, reason: 'У вас нет доступа к этому видео.' };
  }
  const p = extractVideoPrivacy(video);
  if (p.shareAccess === 'everyone') return { allowed: true };
  if (p.shareAccess === 'only_me') {
    return { allowed: false, reason: 'Автор запретил пересылку этого видео в чаты.' };
  }
  const rel = isFriendOrSubscriber(video.authorId, viewerUid, ctx);
  if (p.shareAccess === 'friends') {
    return rel.isFriend
      ? { allowed: true }
      : { allowed: false, reason: 'Пересылать в чаты могут только друзья автора.' };
  }
  if (p.shareAccess === 'subscribers') {
    return rel.isSubscriber
      ? { allowed: true }
      : { allowed: false, reason: 'Пересылать в чаты могут только подписчики автора.' };
  }
  return { allowed: false, reason: 'Пересылка недоступна.' };
}

export function canShareVideoToChats(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): boolean {
  return getShareAccessResult(video, viewerUid, ctx).allowed;
}

export function getDownloadAccessResult(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): { allowed: boolean; reason?: string } {
  if (!video) return { allowed: false, reason: 'Видео недоступно.' };
  const p = extractVideoPrivacy(video);
  if (p.downloadAccess === 'nobody') {
    return { allowed: false, reason: 'Скачивание отключено для всех.' };
  }
  if (!viewerUid) return { allowed: false, reason: 'Войдите в аккаунт, чтобы скачивать видео.' };
  if (video.authorId === viewerUid) return { allowed: true };
  if (p.downloadAccess === 'only_me') {
    return { allowed: false, reason: 'Скачивать это видео может только автор.' };
  }
  if (!canWatchVideo(video, viewerUid, ctx)) {
    return { allowed: false, reason: 'У вас нет доступа к этому видео.' };
  }
  if (p.downloadAccess === 'everyone') return { allowed: true };
  const rel = isFriendOrSubscriber(video.authorId, viewerUid, ctx);
  if (p.downloadAccess === 'friends') {
    return rel.isFriend
      ? { allowed: true }
      : { allowed: false, reason: 'Скачивать могут только друзья автора.' };
  }
  if (p.downloadAccess === 'subscribers') {
    return rel.isSubscriber
      ? { allowed: true }
      : { allowed: false, reason: 'Скачивать могут только подписчики автора.' };
  }
  return { allowed: false, reason: 'Скачивание недоступно.' };
}

export function canDownloadVideo(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): boolean {
  return getDownloadAccessResult(video, viewerUid, ctx).allowed;
}

export function getCommentMediaAccessResult(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): { allowed: boolean; reason?: string } {
  if (!video) return { allowed: false, reason: 'Видео недоступно.' };
  const commentRes = getCommentAccessResult(video, viewerUid, ctx);
  if (!commentRes.allowed) return commentRes;
  const p = extractVideoPrivacy(video);
  if (p.commentMediaAccess === 'nobody') {
    return { allowed: false, reason: 'GIF и стикеры в комментариях отключены.' };
  }
  if (!viewerUid) return { allowed: false, reason: 'Войдите в аккаунт.' };
  if (video.authorId === viewerUid) return { allowed: true };
  if (p.commentMediaAccess === 'only_me') {
    return { allowed: false, reason: 'Отправлять GIF и стикеры может только автор.' };
  }
  if (p.commentMediaAccess === 'everyone') return { allowed: true };
  if (p.commentMediaAccess === 'selected') {
    return p.commentMediaAllowedUserIds.includes(viewerUid)
      ? { allowed: true }
      : { allowed: false, reason: 'GIF и стикеры доступны только выбранным пользователям.' };
  }
  const rel = isFriendOrSubscriber(video.authorId, viewerUid, ctx);
  if (p.commentMediaAccess === 'friends') {
    return rel.isFriend
      ? { allowed: true }
      : { allowed: false, reason: 'Отправлять GIF и стикеры могут только друзья автора.' };
  }
  if (p.commentMediaAccess === 'subscribers') {
    return rel.isSubscriber
      ? { allowed: true }
      : { allowed: false, reason: 'Отправлять GIF и стикеры могут только подписчики автора.' };
  }
  return { allowed: false, reason: 'Отправка GIF и стикеров недоступна.' };
}

export function canSendCommentMedia(
  video: MenderVideo | null | undefined,
  viewerUid: string | null | undefined,
  ctx: VideoAccessContext
): boolean {
  return getCommentMediaAccessResult(video, viewerUid, ctx).allowed;
}

export function getWatchAccessLabel(access?: VideoWatchAccess): string {
  return WATCH_ACCESS_OPTIONS.find(o => o.value === (access || 'everyone'))?.label || 'Все';
}
export function getCommentAccessLabel(access?: VideoCommentAccess): string {
  return COMMENT_ACCESS_OPTIONS.find(o => o.value === (access || 'everyone'))?.label || 'Все';
}
export function getShareAccessLabel(access?: VideoShareAccess): string {
  return SHARE_ACCESS_OPTIONS.find(o => o.value === (access || 'everyone'))?.label || 'Все';
}
export function getDownloadAccessLabel(access?: VideoDownloadAccess): string {
  return DOWNLOAD_ACCESS_OPTIONS.find(o => o.value === (access || 'everyone'))?.label || 'Все';
}
export function getCommentMediaAccessLabel(access?: VideoCommentMediaAccess): string {
  return COMMENT_MEDIA_ACCESS_OPTIONS.find(o => o.value === (access || 'everyone'))?.label || 'Все';
}
