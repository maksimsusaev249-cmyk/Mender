import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Plus,
  X,
  Film,
  Image as ImageIcon,
  Bookmark,
  Trash2,
  Edit3,
  Lock,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Star,
  Search,
  Shield,
  Download,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { resolveApiUrl } from '../../utils/api';
import {
  getSyncCachedMediaUrl,
  isCloudHttpUrl,
  isIdbUrl,
  isVideoFileOrBlob,
  resolvePlayableMediaUrl,
  StorageUploadError,
  uploadUnrestrictedMediaWithProgress,
} from '../../utils/media';
import {
  toggleOfflineVideo,
  useUnifiedVideoSource,
} from '../../utils/unifiedMediaPlayback';
import {
  enqueueVideoUpload,
  flushVideoUploadQueue,
  isNetworkOnlineNow,
  registerVideoUploadProcessor,
} from '../../utils/videoUploadQueue';
import {
  migrateLegacyHighlights,
  migrateLegacyStories,
} from '../../utils/legacyIdbMigration';
import { isLocalModeEnabled } from '../../utils/appMode';
import type {
  StoryHighlight,
  StoryHighlightItem,
  StoryItem,
  StoryOwnerType,
} from '../../types';
import { MenderPlusBadge } from '../common/MenderPlusBadge';

function useResolvedMediaSrc(rawUrl?: string | null): string {
  const [resolved, setResolved] = useState<string>(() => getSyncCachedMediaUrl(rawUrl));

  useEffect(() => {
    if (!rawUrl) {
      setResolved('');
      return;
    }
    const syncVal = getSyncCachedMediaUrl(rawUrl);
    if (syncVal && !syncVal.startsWith('data:image/') && !rawUrl.startsWith('idb://')) {
      setResolved(syncVal);
      return;
    }
    if (!rawUrl.startsWith('idb://') && !rawUrl.startsWith('data:video/')) {
      setResolved(rawUrl);
      return;
    }
    let active = true;
    void resolvePlayableMediaUrl(rawUrl).then(url => {
      if (active && url) setResolved(url);
    });
    return () => {
      active = false;
    };
  }, [rawUrl]);

  return resolved || (!rawUrl?.startsWith('idb://') ? rawUrl || '' : '');
}

function extractInlinePosterFromIdb(rawUrl?: string | null): string {
  if (!rawUrl || !rawUrl.startsWith('idb://')) return '';
  const pipe = rawUrl.indexOf('|');
  if (pipe < 0) return '';
  return rawUrl.slice(pipe + 1);
}

const ResolvedStoryMedia: React.FC<{
  mediaUrl: string;
  mediaType: 'image' | 'video';
  mediaId?: string;
  kind?: 'story' | 'highlight';
  alt?: string;
  className?: string;
  controls?: boolean;
  autoPlay?: boolean;
  muted?: boolean;
}> = ({
  mediaUrl,
  mediaType,
  mediaId,
  kind = 'story',
  alt = '',
  className = '',
  controls = false,
  autoPlay = false,
  muted = false,
}) => {
  const unified = useUnifiedVideoSource({
    id: mediaType === 'video' ? mediaId : undefined,
    remoteUrl: mediaUrl,
    kind,
  });
  const legacyImgSrc = useResolvedMediaSrc(mediaType === 'image' ? mediaUrl : '');
  const src = mediaType === 'video' ? unified.url : legacyImgSrc;
  const poster = useMemo(() => unified.poster || extractInlinePosterFromIdb(mediaUrl), [unified.poster, mediaUrl]);

  if (mediaType === 'video' && unified.sourceType === 'missing_local') {
    return (
      <div className={`flex flex-col items-center justify-center bg-[#111318] text-white/80 p-4 text-center gap-1 ${className}`}>
        <Lock className="w-5 h-5 text-white/60" />
        <span className="text-xs font-semibold">Локальный файл недоступен на этом устройстве</span>
      </div>
    );
  }

  if (!src && mediaType === 'video') {
    return poster ? (
      <img src={poster} alt={alt} className={className} />
    ) : (
      <div className={`flex items-center justify-center bg-black text-white/60 ${className}`}>
        <Loader2 className="w-5 h-5 animate-spin" />
      </div>
    );
  }

  if (mediaType === 'video') {
    return (
      <video
        key={src}
        src={src}
        poster={poster || undefined}
        controls={controls}
        autoPlay={autoPlay}
        muted={muted}
        playsInline
        className={className}
      />
    );
  }

  return src ? <img src={src} alt={alt} className={className} /> : null;
};

const ResolvedHighlightThumb: React.FC<{
  coverUrl?: string;
  firstItem?: StoryHighlightItem;
  title: string;
  className?: string;
  fallback: React.ReactNode;
}> = ({ coverUrl, firstItem, title, className = '', fallback }) => {
  const explicitUrl = coverUrl || '';
  const fallbackPoster = extractInlinePosterFromIdb(firstItem?.mediaUrl);
  const candidateUrl =
    explicitUrl && (!explicitUrl.startsWith('idb://') || !firstItem || firstItem.mediaType === 'image')
      ? explicitUrl
      : fallbackPoster || (firstItem?.mediaType === 'image' ? firstItem.mediaUrl : '') || explicitUrl;

  const isVideoCandidate =
    Boolean(candidateUrl) &&
    firstItem?.mediaType === 'video' &&
    candidateUrl === firstItem.mediaUrl &&
    !fallbackPoster;

  const src = useResolvedMediaSrc(candidateUrl);

  if (!candidateUrl || !src) {
    if (fallbackPoster) {
      return <img src={fallbackPoster} alt={title} className={className} />;
    }
    return <>{fallback}</>;
  }

  if (isVideoCandidate) {
    return <video src={src} muted playsInline className={className} />;
  }

  return <img src={src} alt={title} className={className} />;
};

interface StoriesStripProps {
  ownerType?: StoryOwnerType;
  ownerId?: string;
  ownerName?: string;
  canPublish?: boolean;
  publishBlockedReason?: string;
  title?: string;
  embedded?: boolean;
  className?: string;
}

export const StoriesStrip: React.FC<StoriesStripProps> = ({
  ownerType = 'user',
  ownerId,
  ownerName,
  canPublish = true,
  publishBlockedReason,
  title = 'Истории',
  embedded = false,
  className = '',
}) => {
  const { profile, menderPlus, getSyncAuthHeader, refreshMenderPlusStatus } = useAuth();
  const effectiveOwnerId = ownerId || profile?.uid || '';

  const [stories, setStories] = useState<StoryItem[]>([]);
  const [quota, setQuota] = useState<{
    usedVideoStoriesToday: number;
    dailyVideoStoryLimit: number;
    remainingVideoStoriesToday: number;
    isMenderPlus: boolean;
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const [showComposer, setShowComposer] = useState(false);
  const [mediaType, setMediaType] = useState<'video' | 'image'>('video');
  const [mediaUrl, setMediaUrl] = useState('');
  const [pendingStoryFile, setPendingStoryFile] = useState<File | null>(null);
  const [caption, setCaption] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadingMediaPct, setUploadingMediaPct] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingOfflineStoryId, setSavingOfflineStoryId] = useState<string | null>(null);

  const [viewerGroupIdx, setViewerGroupIdx] = useState<number | null>(null);
  const [viewerStoryIdx, setViewerStoryIdx] = useState(0);

  const loadStories = useCallback(async () => {
    if (!profile?.uid) return;
    setLoading(true);
    try {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) return;
      const params = new URLSearchParams();
      if (ownerId) {
        params.set('ownerType', ownerType);
        params.set('ownerId', ownerId);
      }
      const qs = params.toString() ? `?${params.toString()}` : '';
      const res = await fetch(resolveApiUrl(`/api/mender-plus/stories/list${qs}`), {
        headers,
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        stories?: StoryItem[];
        quota?: typeof quota;
      };
      if (Array.isArray(data.stories)) setStories(data.stories);
      if (data.quota) setQuota(data.quota);
    } catch {
      // ignore offline
    } finally {
      setLoading(false);
    }
  }, [profile?.uid, ownerId, ownerType, getSyncAuthHeader]);

  useEffect(() => {
    void loadStories();
  }, [loadStories]);

  // Register background processor for queued offline stories
  useEffect(() => {
    if (!profile?.uid) return;
    const myUid = profile.uid;
    registerVideoUploadProcessor('story', async (item, helpers) => {
      const m = item.metadata as {
        ownerType: StoryOwnerType;
        ownerId: string;
        authorName?: string;
        authorAvatar?: string;
        caption?: string;
      };
      const fileObj = new File([item.fileBlob], item.fileName, { type: item.mimeType || 'video/mp4' });
      const uploaded = await uploadUnrestrictedMediaWithProgress(
        fileObj,
        myUid,
        'stories',
        pct => void helpers.setProgress(pct)
      );
      if (!isCloudHttpUrl(uploaded.url)) {
        throw new StorageUploadError(
          'Firebase Storage не вернул облачный URL для истории.',
          'unknown',
          true,
          'no_cloud_url'
        );
      }
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/stories/publish'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          ownerType: m.ownerType || 'user',
          ownerId: m.ownerId || myUid,
          authorName: m.authorName || profile.displayName,
          authorAvatar: m.authorAvatar || profile.avatarUrl,
          mediaType: uploaded.mediaType,
          mediaUrl: uploaded.url,
          caption: m.caption || '',
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Не удалось опубликовать историю из очереди');
      }
      void loadStories();
      return { remoteUrl: uploaded.url };
    });
    void flushVideoUploadQueue(myUid);
  }, [profile?.uid, profile?.displayName, profile?.avatarUrl, getSyncAuthHeader, loadStories]);

  // Non-destructive legacy idb:// story migration
  useEffect(() => {
    if (!profile?.uid || !stories.length) return;
    const hasLegacy = stories.some(s => s.authorId === profile.uid && isIdbUrl(s.mediaUrl));
    if (!hasLegacy) return;
    void migrateLegacyStories(
      profile.uid,
      stories.map(s => ({
        id: s.storyId,
        authorId: s.authorId,
        mediaUrl: s.mediaUrl,
        mediaType: s.mediaType === 'video' ? 'video' : 'image',
      })),
      async (storyId, newCloudUrl) => {
        const headers = await getSyncAuthHeader();
        const res = await fetch(resolveApiUrl('/api/mender-plus/stories/migrate-url'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ storyId, mediaUrl: newCloudUrl }),
        });
        if (res.ok) {
          setStories(prev =>
            prev.map(st => (st.storyId === storyId ? { ...st, mediaUrl: newCloudUrl } : st))
          );
          return true;
        }
        return false;
      }
    );
  }, [profile?.uid, stories, getSyncAuthHeader]);

  const groupedStories = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        ownerType: StoryOwnerType;
        ownerId: string;
        targetName: string;
        targetAvatar: string;
        hasBadge: boolean;
        badgeStyle?: string;
        items: StoryItem[];
      }
    >();
    for (const s of stories) {
      const key = `${s.ownerType}:${s.ownerId}`;
      const existing = map.get(key);
      if (existing) {
        existing.items.push(s);
      } else {
        map.set(key, {
          key,
          ownerType: s.ownerType,
          ownerId: s.ownerId,
          targetName: s.targetName || s.authorName || 'История',
          targetAvatar: s.targetAvatar || s.authorAvatar || '',
          hasBadge: Boolean(s.authorHasMenderPlus),
          badgeStyle: s.authorBadgeStyle,
          items: [s],
        });
      }
    }
    return Array.from(map.values());
  }, [stories]);

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    const isVid = isVideoFileOrBlob(file);
    setMediaType(isVid ? 'video' : 'image');

    if (isLocalModeEnabled()) {
      setPendingStoryFile(file);
      setMediaUrl('');
      setErrorMsg(
        'Включён локальный режим. Нажмите «Опубликовать», чтобы сохранить историю в локальную очередь до перехода в облачный режим.'
      );
      return;
    }

    if (!(await isNetworkOnlineNow())) {
      setPendingStoryFile(file);
      setMediaUrl('');
      setErrorMsg('Нет интернета. Нажмите «Опубликовать», чтобы сохранить историю в очередь загрузки.');
      return;
    }

    setUploadingMediaPct(5);
    try {
      const result = await uploadUnrestrictedMediaWithProgress(
        file,
        profile?.uid || effectiveOwnerId || 'user',
        'stories',
        pct => setUploadingMediaPct(pct)
      );
      setPendingStoryFile(null);
      setMediaType(result.mediaType);
      setMediaUrl(result.url);
    } catch (err: any) {
      if (err instanceof StorageUploadError && (err.code === 'offline' || err.retryable)) {
        setPendingStoryFile(file);
        setErrorMsg(
          'Нет стабильного соединения. Нажмите «Опубликовать», чтобы сохранить историю в очередь и загрузить позже.'
        );
      } else {
        setErrorMsg(err?.message || 'Не удалось загрузить файл');
      }
    } finally {
      setUploadingMediaPct(null);
    }
  };

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pendingStoryFile && !mediaUrl.trim()) {
      setSubmitting(true);
      setErrorMsg(null);
      try {
        await enqueueVideoUpload({
          uid: profile?.uid || effectiveOwnerId || 'user',
          kind: 'story',
          title: caption.trim().slice(0, 60) || 'История',
          fileBlob: pendingStoryFile,
          fileName: pendingStoryFile.name,
          mimeType: pendingStoryFile.type || (mediaType === 'video' ? 'video/mp4' : 'image/jpeg'),
          lastError: 'Ожидает подключения к интернету…',
          metadata: {
            ownerType,
            ownerId: effectiveOwnerId,
            authorName: profile?.displayName,
            authorAvatar: profile?.avatarUrl,
            caption: caption.trim(),
          },
        });
        setPendingStoryFile(null);
        setCaption('');
        setErrorMsg('История сохранена в очередь и опубликуется автоматически после восстановления сети.');
      } catch (err: any) {
        setErrorMsg(err?.message || 'Не удалось сохранить историю в очередь');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!mediaUrl.trim()) {
      setErrorMsg('Выберите видео/фото или вставьте ссылку на медиа.');
      return;
    }
    const trimmedStoryUrl = mediaUrl.trim();
    if (
      isIdbUrl(trimmedStoryUrl) ||
      trimmedStoryUrl.startsWith('blob:') ||
      trimmedStoryUrl.startsWith('data:video/')
    ) {
      setErrorMsg('Нельзя публиковать локальную ссылку. Загрузите файл в Firebase Storage.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/stories/publish'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          ownerType,
          ownerId: effectiveOwnerId,
          authorName: profile?.displayName,
          authorAvatar: profile?.avatarUrl,
          mediaType,
          mediaUrl: mediaUrl.trim(),
          caption: caption.trim(),
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        story?: StoryItem;
        quota?: typeof quota;
      };
      if (!res.ok || !data.story) {
        setErrorMsg(data.error || 'Не удалось опубликовать историю');
        return;
      }
      setStories(prev => [data.story!, ...prev]);
      if (data.quota) setQuota(data.quota);
      setMediaUrl('');
      setPendingStoryFile(null);
      setCaption('');
      setShowComposer(false);
      void refreshMenderPlusStatus();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Ошибка публикации истории');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteStory = async (storyId: string) => {
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/stories/delete'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ storyId }),
      });
      if (res.ok) {
        setStories(prev => prev.filter(s => s.storyId !== storyId));
        setViewerGroupIdx(null);
      }
    } catch {
      // ignore
    }
  };

  const activeGroup = viewerGroupIdx !== null ? groupedStories[viewerGroupIdx] || null : null;
  const activeStory = activeGroup ? activeGroup.items[viewerStoryIdx] || null : null;

  const usedVideos = quota?.usedVideoStoriesToday ?? 0;
  const limitVideos = quota?.dailyVideoStoryLimit ?? menderPlus.dailyVideoStoryLimit;

  return (
    <div
      className={`${
        embedded ? 'space-y-3' : 'bg-white border border-[#E1E3E6] rounded-2xl p-4 shadow-xs space-y-3'
      } ${className}`.trim()}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Film className="w-4 h-4 text-[#0077FF]" />
          <h3 className="text-sm font-bold text-[#19191A]">{title}</h3>
        </div>
        {!canPublish && publishBlockedReason && (
          <span className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
            <Lock className="w-3 h-3" />
            <span>{publishBlockedReason}</span>
          </span>
        )}
      </div>

      <div className="flex items-center gap-3 overflow-x-auto pb-1 no-scrollbar">
        {canPublish && (
          <button
            type="button"
            onClick={() => {
              setErrorMsg(null);
              setShowComposer(true);
            }}
            className="flex flex-col items-center gap-1.5 shrink-0 group cursor-pointer"
          >
            <div className="w-14 h-14 rounded-full border-2 border-dashed border-[#0077FF] bg-[#EBF3FF] group-hover:bg-[#DCEBFF] flex items-center justify-center text-[#0077FF] transition-colors">
              <Plus className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-[#0077FF] max-w-[70px] truncate">
              Добавить
            </span>
          </button>
        )}

        {loading && groupedStories.length === 0 && (
          <div className="text-xs text-[#818C99] flex items-center gap-1.5 px-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>Загрузка историй...</span>
          </div>
        )}

        {!loading && groupedStories.length === 0 && (
          <div className="text-xs text-[#818C99] px-1">
            Пока нет активных историй за последние 24 часа.
          </div>
        )}

        {groupedStories.map((grp, gIdx) => (
          <button
            key={grp.key}
            type="button"
            onClick={() => {
              setViewerGroupIdx(gIdx);
              setViewerStoryIdx(0);
            }}
            className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer group"
          >
            <div className="p-[2px] rounded-full bg-gradient-to-tr from-amber-400 via-fuchsia-500 to-[#0077FF]">
              <div className="w-14 h-14 rounded-full bg-white p-[2px] overflow-hidden">
                {grp.targetAvatar ? (
                  <img
                    src={grp.targetAvatar}
                    alt={grp.targetName}
                    className="w-full h-full rounded-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full rounded-full bg-[#EBF3FF] text-[#0077FF] flex items-center justify-center text-sm font-bold">
                    {grp.targetName.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>
            </div>
            <span className="text-[11px] font-medium text-[#19191A] max-w-[72px] truncate flex items-center gap-0.5">
              <span className="truncate">{grp.targetName}</span>
              {grp.hasBadge && (
                <MenderPlusBadge active badgeStyle={grp.badgeStyle} size="xs" />
              )}
            </span>
          </button>
        ))}
      </div>

      {/* Модальное окно создания истории */}
      {showComposer && (
        <div
          className="fixed inset-0 z-[80] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowComposer(false)}
        >
          <form
            onSubmit={handlePublish}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-2xl border border-[#E1E3E6] shadow-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-extrabold text-[#19191A]">
                  Новая история{ownerName ? ` · ${ownerName}` : ''}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="w-8 h-8 rounded-full hover:bg-[#F0F2F5] flex items-center justify-center text-[#656565] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMediaType('video')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  mediaType === 'video'
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#656565]'
                }`}
              >
                <Film className="w-3.5 h-3.5" />
                <span>Видеоролик</span>
              </button>
              <button
                type="button"
                onClick={() => setMediaType('image')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                  mediaType === 'image'
                    ? 'bg-[#0077FF] text-white'
                    : 'bg-[#F0F2F5] text-[#656565]'
                }`}
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Фото</span>
              </button>
            </div>

            <label className="block border-2 border-dashed border-[#E1E3E6] hover:border-[#0077FF] rounded-xl p-4 text-center cursor-pointer transition-colors">
              <input
                type="file"
                accept={
                  mediaType === 'video'
                    ? 'video/*,.mp4,.webm,.mov,.mkv,.m4v,.3gp,.3g2,.avi,.mpeg,.mpg,.ts,.mts,.m2ts,.flv,.wmv,.ogg,.ogv'
                    : 'image/*'
                }
                onChange={handleFilePick}
                disabled={uploadingMediaPct !== null}
                className="hidden"
              />
              <span className="text-xs font-semibold text-[#0077FF]">
                {uploadingMediaPct !== null
                  ? `Обработка файла... ${uploadingMediaPct}%`
                  : `Выбрать ${mediaType === 'video' ? 'видеофайл' : 'изображение'} с устройства (без ограничений)`}
              </span>
            </label>

            <input
              type="url"
              value={mediaUrl.startsWith('data:') || mediaUrl.startsWith('idb://') ? '' : mediaUrl}
              onChange={e => setMediaUrl(e.target.value)}
              placeholder="Или вставьте прямую ссылку https://..."
              className="v7-input text-xs py-2"
            />

            {mediaUrl && (
              <div className="rounded-xl overflow-hidden bg-black/90 max-h-48 flex items-center justify-center">
                <ResolvedStoryMedia
                  mediaUrl={mediaUrl}
                  mediaType={mediaType}
                  alt="Preview"
                  controls={mediaType === 'video'}
                  className="max-h-48 w-full object-contain"
                />
              </div>
            )}

            <input
              type="text"
              maxLength={400}
              value={caption}
              onChange={e => setCaption(e.target.value)}
              placeholder="Подпись к истории (необязательно)"
              className="v7-input text-xs py-2"
            />

            {errorMsg && (
              <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-500/30 text-xs font-semibold text-[#E64646]">
                {errorMsg}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowComposer(false)}
                className="px-4 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#EDEFEF] text-xs font-semibold text-[#19191A] cursor-pointer"
              >
                Отмена
              </button>
              <button
                type="submit"
                disabled={submitting || uploadingMediaPct !== null}
                className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Опубликовать</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Просмотрщик историй */}
      {activeGroup && activeStory && (
        <div
          className="fixed inset-0 z-[90] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setViewerGroupIdx(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-[#111318] rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col max-h-[88vh]"
          >
            <div className="p-3.5 flex items-center justify-between gap-2 text-white border-b border-white/10">
              <div className="flex items-center gap-2.5 min-w-0">
                {activeGroup.targetAvatar ? (
                  <img
                    src={activeGroup.targetAvatar}
                    alt={activeGroup.targetName}
                    className="w-8 h-8 rounded-full object-cover"
                  />
                ) : (
                  <div className="w-8 h-8 rounded-full bg-white/15 flex items-center justify-center text-xs font-bold">
                    {activeGroup.targetName.slice(0, 1)}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="text-xs font-bold flex items-center gap-1 truncate">
                    <span className="truncate">{activeGroup.targetName}</span>
                    {activeStory.authorHasMenderPlus && (
                      <MenderPlusBadge
                        active
                        badgeStyle={activeStory.authorBadgeStyle}
                        size="xs"
                      />
                    )}
                  </div>
                  <div className="text-[10px] text-white/60">
                    {viewerStoryIdx + 1} / {activeGroup.items.length}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {activeStory.mediaType === 'video' && (
                  <button
                    type="button"
                    disabled={savingOfflineStoryId === activeStory.storyId}
                    onClick={async () => {
                      setSavingOfflineStoryId(activeStory.storyId);
                      await toggleOfflineVideo({
                        id: activeStory.storyId,
                        remoteUrl: activeStory.mediaUrl,
                        kind: 'story',
                        title: activeStory.caption || activeGroup.targetName,
                      });
                      setSavingOfflineStoryId(null);
                    }}
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-emerald-600/80 flex items-center justify-center cursor-pointer"
                    title="Сохранить историю офлайн / удалить из кэша"
                  >
                    {savingOfflineStoryId === activeStory.storyId ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Download className="w-4 h-4" />
                    )}
                  </button>
                )}
                {profile?.uid === activeStory.authorId && (
                  <button
                    type="button"
                    onClick={() => void handleDeleteStory(activeStory.storyId)}
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-rose-500/80 flex items-center justify-center cursor-pointer"
                    title="Удалить историю"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewerGroupIdx(null)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 bg-black flex items-center justify-center min-h-[320px]">
              <ResolvedStoryMedia
                key={activeStory.storyId}
                mediaId={activeStory.storyId}
                kind="story"
                mediaUrl={activeStory.mediaUrl}
                mediaType={activeStory.mediaType === 'video' ? 'video' : 'image'}
                alt={activeStory.caption || 'Story'}
                controls={activeStory.mediaType === 'video'}
                autoPlay={activeStory.mediaType === 'video'}
                className="max-h-[64vh] w-full object-contain"
              />
              {viewerStoryIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setViewerStoryIdx(i => Math.max(0, i - 1))}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              {viewerStoryIdx < activeGroup.items.length - 1 && (
                <button
                  type="button"
                  onClick={() => setViewerStoryIdx(i => i + 1)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>

            {activeStory.caption && (
              <div className="p-3.5 text-xs text-white/90 bg-black/60">{activeStory.caption}</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

interface HighlightsStripProps {
  ownerType: StoryOwnerType;
  ownerId: string;
  ownerName?: string;
  canEdit: boolean;
  className?: string;
  privacyLabel?: string;
  onOpenPrivacy?: () => void;
}

export const HighlightsStrip: React.FC<HighlightsStripProps> = ({
  ownerType,
  ownerId,
  ownerName,
  canEdit,
  className = '',
  privacyLabel,
  onOpenPrivacy,
}) => {
  const { profile, menderPlus, getSyncAuthHeader } = useAuth();
  const [highlights, setHighlights] = useState<StoryHighlight[]>([]);
  const [loading, setLoading] = useState(false);
  const [showAllModal, setShowAllModal] = useState(false);
  const [highlightQuery, setHighlightQuery] = useState('');

  const [editingHighlight, setEditingHighlight] = useState<StoryHighlight | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [titleInput, setTitleInput] = useState('');
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [itemsInput, setItemsInput] = useState<StoryHighlightItem[]>([]);
  const [newItemUrl, setNewItemUrl] = useState('');
  const [newItemType, setNewItemType] = useState<'image' | 'video'>('image');
  const [newItemCaption, setNewItemCaption] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingItemPct, setUploadingItemPct] = useState<number | null>(null);
  const [pendingCoverFile, setPendingCoverFile] = useState<File | null>(null);
  const [pendingItemFiles, setPendingItemFiles] = useState<Array<{ file: File; caption: string; mediaType: 'image' | 'video' }>>([]);
  const [err, setErr] = useState<string | null>(null);

  const [viewingHighlight, setViewingHighlight] = useState<StoryHighlight | null>(null);
  const [viewingItemIdx, setViewingItemIdx] = useState(0);

  const loadHighlights = useCallback(async () => {
    if (!ownerId || !profile?.uid) return;
    setLoading(true);
    try {
      const headers = await getSyncAuthHeader();
      if (!headers.Authorization) return;
      const res = await fetch(
        resolveApiUrl(
          `/api/mender-plus/highlights/list?ownerType=${encodeURIComponent(
            ownerType
          )}&ownerId=${encodeURIComponent(ownerId)}`
        ),
        { headers }
      );
      if (!res.ok) return;
      const data = (await res.json()) as { highlights?: StoryHighlight[] };
      if (Array.isArray(data.highlights)) {
        setHighlights(data.highlights);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, [ownerType, ownerId, profile?.uid, getSyncAuthHeader]);

  useEffect(() => {
    void loadHighlights();
  }, [loadHighlights]);

  // Register offline queue processor for Highlight («Актуальное») media uploads
  useEffect(() => {
    if (!profile?.uid) return;
    const myUid = profile.uid;
    registerVideoUploadProcessor('highlight_item', async (item, helpers) => {
      const m = item.metadata as {
        highlightId?: string;
        ownerType?: StoryOwnerType;
        ownerId?: string;
        title?: string;
        coverUrl?: string;
        items?: StoryHighlightItem[];
        caption?: string;
        mediaType?: 'image' | 'video';
        role?: 'cover' | 'item';
        extraItems?: Array<{ blob: Blob; name: string; type: string; caption: string }>;
      };
      const uploadedPrimary = await uploadUnrestrictedMediaWithProgress(
        new File([item.fileBlob], item.fileName, { type: item.mimeType || undefined }),
        myUid,
        'highlights',
        pct => void helpers.setProgress(Math.round(pct * 0.7))
      );
      if (!isCloudHttpUrl(uploadedPrimary.url)) {
        throw new StorageUploadError(
          'Firebase Storage не вернул облачный URL для подборки «Актуальное».',
          'unknown',
          true,
          'no_cloud_url'
        );
      }

      let nextCoverUrl = (m.coverUrl || '').trim();
      const nextItems: StoryHighlightItem[] = Array.isArray(m.items) ? [...m.items] : [];

      if (m.role === 'cover') {
        nextCoverUrl = uploadedPrimary.url;
      } else {
        nextItems.push({
          storyId: `hl_item_${Date.now().toString(36)}_q0`,
          mediaType: uploadedPrimary.mediaType,
          mediaUrl: uploadedPrimary.url,
          caption: (m.caption || '').trim(),
          createdAtMs: Date.now(),
        });
      }

      if (Array.isArray(m.extraItems)) {
        for (let idx = 0; idx < m.extraItems.length; idx += 1) {
          const ex = m.extraItems[idx];
          const exFile = new File([ex.blob], ex.name || `hl_${idx}`, { type: ex.type || undefined });
          const exUploaded = await uploadUnrestrictedMediaWithProgress(
            exFile,
            myUid,
            'highlights',
            pct => void helpers.setProgress(70 + Math.round(((idx + pct / 100) / m.extraItems!.length) * 28))
          );
          if (!isCloudHttpUrl(exUploaded.url)) {
            throw new StorageUploadError(
              'Не удалось загрузить файл подборки в Firebase Storage.',
              'unknown',
              true,
              'no_cloud_url'
            );
          }
          nextItems.push({
            storyId: `hl_item_${Date.now().toString(36)}_q${idx + 1}`,
            mediaType: exUploaded.mediaType,
            mediaUrl: exUploaded.url,
            caption: (ex.caption || '').trim(),
            createdAtMs: Date.now() + idx + 1,
          });
        }
      }

      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/highlights/save'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          highlightId: m.highlightId,
          ownerType: m.ownerType || ownerType,
          ownerId: m.ownerId || ownerId,
          title: (m.title || item.title || 'Актуальное').slice(0, 60),
          coverUrl: nextCoverUrl,
          items: nextItems,
        }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Не удалось сохранить подборку из очереди');
      }
      void loadHighlights();
      return { remoteUrl: uploadedPrimary.url };
    });
    void flushVideoUploadQueue(myUid);
  }, [profile?.uid, ownerType, ownerId, getSyncAuthHeader, loadHighlights]);

  // Non-destructive legacy idb:// highlight migration
  useEffect(() => {
    if (!profile?.uid || !highlights.length || !canEdit) return;
    const hasLegacy = highlights.some(
      h =>
        h.ownerId === ownerId &&
        (isIdbUrl(h.coverUrl) || (h.items || []).some(it => isIdbUrl(it.mediaUrl)))
    );
    if (!hasLegacy) return;
    void migrateLegacyHighlights(
      profile.uid,
      highlights.map(h => ({
        id: h.highlightId,
        ownerId: h.ownerId,
        title: h.title,
        coverUrl: h.coverUrl,
        items: (h.items || []).map(it => ({
          id: it.storyId,
          mediaUrl: it.mediaUrl,
          mediaType: it.mediaType === 'video' ? 'video' : 'image',
          caption: it.caption,
        })),
      })),
      async payload => {
        const headers = await getSyncAuthHeader();
        const res = await fetch(resolveApiUrl('/api/mender-plus/highlights/save'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({
            highlightId: payload.highlightId,
            ownerType,
            ownerId,
            title: payload.title,
            coverUrl: payload.coverUrl,
            items: payload.items.map((it, idx) => ({
              storyId: it.id || `hl_item_${idx}`,
              mediaUrl: it.mediaUrl,
              mediaType: it.mediaType,
              caption: it.caption || '',
            })),
          }),
        });
        if (res.ok) {
          void loadHighlights();
          return true;
        }
        return false;
      }
    );
  }, [profile?.uid, highlights, canEdit, ownerId, ownerType, getSyncAuthHeader, loadHighlights]);

  const openCreateModal = () => {
    setErr(null);
    setEditingHighlight(null);
    setTitleInput('');
    setCoverUrlInput('');
    setItemsInput([]);
    setPendingCoverFile(null);
    setPendingItemFiles([]);
    setShowEditor(true);
  };

  const openEditModal = (hl: StoryHighlight) => {
    setErr(null);
    setEditingHighlight(hl);
    setTitleInput(hl.title);
    setCoverUrlInput(hl.coverUrl);
    setItemsInput(hl.items || []);
    setPendingCoverFile(null);
    setPendingItemFiles([]);
    setShowEditor(true);
  };

  const handleCoverPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErr(null);

    if (isLocalModeEnabled()) {
      setPendingCoverFile(file);
      setCoverUrlInput('');
      setErr('Включён локальный режим. Обложка сохранится в локальную очередь до перехода в облачный режим.');
      return;
    }

    if (!(await isNetworkOnlineNow())) {
      setPendingCoverFile(file);
      setCoverUrlInput('');
      setErr('Нет интернета. Обложка сохранится в очередь и загрузится в облако при появлении сети.');
      return;
    }

    setUploadingItemPct(5);
    try {
      const uploaded = await uploadUnrestrictedMediaWithProgress(
        file,
        profile?.uid || ownerId || 'user',
        'highlights',
        pct => setUploadingItemPct(pct)
      );
      if (!isCloudHttpUrl(uploaded.url)) {
        throw new StorageUploadError(
          'Firebase Storage не вернул облачный URL для обложки.',
          'unknown',
          true,
          'no_cloud_url'
        );
      }
      setPendingCoverFile(null);
      setCoverUrlInput(uploaded.url);
    } catch (uploadErr: any) {
      if (uploadErr instanceof StorageUploadError && (uploadErr.code === 'offline' || uploadErr.retryable)) {
        setPendingCoverFile(file);
        setCoverUrlInput('');
        setErr('Нет стабильного соединения. Обложка будет загружена в облако при сохранении после появления сети.');
      } else {
        setErr(uploadErr?.message || 'Не удалось загрузить обложку в Firebase Storage');
      }
    } finally {
      setUploadingItemPct(null);
    }
  };

  const handleAddStoryItemFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setErr(null);

    if (isLocalModeEnabled()) {
      const queuedMeta = files.map(file => ({
        file,
        caption: newItemCaption.trim(),
        mediaType: (isVideoFileOrBlob(file) ? 'video' : 'image') as 'image' | 'video',
      }));
      setPendingItemFiles(prev => [...prev, ...queuedMeta]);
      setNewItemCaption('');
      setErr(`Включён локальный режим. Файлы (${files.length}) сохранятся в локальную очередь до перехода в облачный режим.`);
      return;
    }

    if (!(await isNetworkOnlineNow())) {
      const queuedMeta = files.map(file => ({
        file,
        caption: newItemCaption.trim(),
        mediaType: (isVideoFileOrBlob(file) ? 'video' : 'image') as 'image' | 'video',
      }));
      setPendingItemFiles(prev => [...prev, ...queuedMeta]);
      setNewItemCaption('');
      setErr(`Нет интернета. Файлы (${files.length}) добавлены в очередь — нажмите «Сохранить», чтобы загрузить их при появлении сети.`);
      return;
    }

    setUploadingItemPct(5);
    const failedOffline: Array<{ file: File; caption: string; mediaType: 'image' | 'video' }> = [];
    try {
      const addedItems: StoryHighlightItem[] = [];
      for (let idx = 0; idx < files.length; idx += 1) {
        const file = files[idx];
        const isVid = isVideoFileOrBlob(file);
        try {
          const uploaded = await uploadUnrestrictedMediaWithProgress(
            file,
            profile?.uid || ownerId || 'user',
            'highlights',
            pct => {
              const overall = Math.round(((idx + pct / 100) / files.length) * 100);
              setUploadingItemPct(overall);
            }
          );
          if (!isCloudHttpUrl(uploaded.url)) {
            throw new StorageUploadError(
              'Firebase Storage не вернул облачный URL для файла.',
              'unknown',
              true,
              'no_cloud_url'
            );
          }
          addedItems.push({
            storyId: `hl_item_${Date.now().toString(36)}_${idx}`,
            mediaType: uploaded.mediaType,
            mediaUrl: uploaded.url,
            caption: newItemCaption.trim(),
            createdAtMs: Date.now() + idx,
          });
        } catch (fileErr: any) {
          if (fileErr instanceof StorageUploadError && (fileErr.code === 'offline' || fileErr.retryable)) {
            failedOffline.push({
              file,
              caption: newItemCaption.trim(),
              mediaType: isVid ? 'video' : 'image',
            });
          } else {
            throw fileErr;
          }
        }
      }
      if (addedItems.length > 0) {
        setItemsInput(prev => [...prev, ...addedItems]);
      }
      if (failedOffline.length > 0) {
        setPendingItemFiles(prev => [...prev, ...failedOffline]);
        setErr(`Часть файлов (${failedOffline.length}) не загружена из-за сети. Нажмите «Сохранить», чтобы поставить их в очередь.`);
      }
      setNewItemCaption('');
    } catch (uploadErr: any) {
      setErr(uploadErr?.message || 'Не удалось загрузить файл в Firebase Storage');
    } finally {
      setUploadingItemPct(null);
    }
  };

  const handleAddItemByUrl = () => {
    const trimmed = newItemUrl.trim();
    if (!trimmed) return;
    if (isIdbUrl(trimmed) || trimmed.startsWith('blob:') || trimmed.startsWith('data:video/')) {
      setErr('Нельзя добавлять локальные ссылки (idb://, blob:, data:video/). Загрузите файл в Firebase Storage или укажите https:// ссылку.');
      return;
    }
    setErr(null);
    setItemsInput(prev => [
      ...prev,
      {
        storyId: `hl_item_${Date.now().toString(36)}`,
        mediaType: newItemType,
        mediaUrl: trimmed,
        caption: newItemCaption.trim(),
        createdAtMs: Date.now(),
      },
    ]);
    setNewItemUrl('');
    setNewItemCaption('');
  };

  const handleSaveHighlight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleInput.trim()) {
      setErr('Укажите название подборки');
      return;
    }

    const legacyUrls = new Set<string>();
    if (editingHighlight) {
      if (isIdbUrl(editingHighlight.coverUrl)) legacyUrls.add(editingHighlight.coverUrl);
      for (const it of editingHighlight.items || []) {
        if (isIdbUrl(it.mediaUrl)) legacyUrls.add(it.mediaUrl);
      }
    }

    const trimmedCover = coverUrlInput.trim();
    if (
      (isIdbUrl(trimmedCover) && !legacyUrls.has(trimmedCover)) ||
      trimmedCover.startsWith('blob:') ||
      trimmedCover.startsWith('data:video/')
    ) {
      setErr('Нельзя сохранять локальную ссылку для обложки. Загрузите файл в Firebase Storage.');
      return;
    }
    const invalidNewItem = itemsInput.some(
      it =>
        (isIdbUrl(it.mediaUrl) && !legacyUrls.has(it.mediaUrl)) ||
        it.mediaUrl.startsWith('blob:') ||
        it.mediaUrl.startsWith('data:video/')
    );
    if (invalidNewItem) {
      setErr('Нельзя сохранять локальные ссылки (idb://, blob:) в «Актуальное». Дождитесь загрузки в Firebase Storage.');
      return;
    }

    // Queue offline files instead of publishing incomplete/local highlight
    if (pendingCoverFile || pendingItemFiles.length > 0) {
      setSaving(true);
      setErr(null);
      try {
        const primaryFile = pendingCoverFile || pendingItemFiles[0].file;
        const primaryRole: 'cover' | 'item' = pendingCoverFile ? 'cover' : 'item';
        const extraQueueItems = (pendingCoverFile ? pendingItemFiles : pendingItemFiles.slice(1)).map(
          it => ({
            blob: it.file,
            name: it.file.name,
            type: it.file.type || (it.mediaType === 'video' ? 'video/mp4' : 'image/jpeg'),
            caption: it.caption,
          })
        );
        await enqueueVideoUpload({
          uid: profile?.uid || ownerId || 'user',
          kind: 'highlight_item',
          title: titleInput.trim(),
          fileBlob: primaryFile,
          fileName: primaryFile.name,
          mimeType: primaryFile.type || 'video/mp4',
          lastError: 'Ожидает подключения к интернету…',
          metadata: {
            highlightId: editingHighlight?.highlightId,
            ownerType,
            ownerId,
            title: titleInput.trim(),
            coverUrl: trimmedCover,
            items: itemsInput,
            role: primaryRole,
            caption: pendingCoverFile ? '' : pendingItemFiles[0]?.caption || '',
            extraItems: extraQueueItems,
          },
        });
        setPendingCoverFile(null);
        setPendingItemFiles([]);
        setErr('Подборка сохранена в очередь загрузки и опубликуется автоматически после восстановления сети.');
      } catch (qErr: any) {
        setErr(qErr?.message || 'Не удалось сохранить подборку в очередь');
      } finally {
        setSaving(false);
      }
      return;
    }

    setSaving(true);
    setErr(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/highlights/save'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({
          highlightId: editingHighlight?.highlightId,
          ownerType,
          ownerId,
          title: titleInput.trim(),
          coverUrl: trimmedCover,
          items: itemsInput,
        }),
      });
      const data = (await res.json()) as { error?: string; highlight?: StoryHighlight };
      if (!res.ok || !data.highlight) {
        setErr(data.error || 'Не удалось сохранить подборку');
        return;
      }
      setHighlights(prev => {
        const filtered = prev.filter(h => h.highlightId !== data.highlight!.highlightId);
        return [data.highlight!, ...filtered];
      });
      setShowEditor(false);
    } catch (error: any) {
      setErr(error?.message || 'Ошибка сохранения подборки');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteHighlight = async (highlightId: string) => {
    setErr(null);
    try {
      const headers = await getSyncAuthHeader();
      const res = await fetch(resolveApiUrl('/api/mender-plus/highlights/delete'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...headers,
        },
        body: JSON.stringify({ highlightId }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setErr(data.error || 'Не удалось удалить подборку');
        return;
      }
      setHighlights(prev => prev.filter(h => h.highlightId !== highlightId));
      setShowEditor(false);
      setViewingHighlight(null);
    } catch {
      // ignore
    }
  };

  const filteredHighlights = useMemo(() => {
    const q = highlightQuery.trim().toLowerCase();
    if (!q) return highlights;
    return highlights.filter(h => h.title.toLowerCase().includes(q));
  }, [highlights, highlightQuery]);

  return (
    <div className={`space-y-2.5 ${className}`.trim()}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 min-w-0">
          <Bookmark className="w-4 h-4 text-amber-500 shrink-0" />
          <h4 className="text-xs font-bold text-[#19191A] truncate">
            Актуальное ({highlights.length})
          </h4>
          {canEdit && privacyLabel && (
            <button
              type="button"
              onClick={onOpenPrivacy}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F0F2F5] hover:bg-[#EDEFEF] text-[10px] font-semibold text-[#656565] cursor-pointer shrink-0"
              title="Кто может смотреть Актуальное"
            >
              <Shield className="w-3 h-3 text-[#0077FF]" />
              <span>{privacyLabel}</span>
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setHighlightQuery('');
            setShowAllModal(true);
          }}
          className="px-2.5 py-1 rounded-lg bg-[#F0F2F5] hover:bg-[#EDEFEF] text-[#19191A] text-[11px] font-semibold flex items-center gap-1 cursor-pointer transition-colors shrink-0"
        >
          <span>Подробнее</span>
          <ChevronRight className="w-3.5 h-3.5 text-[#0077FF]" />
        </button>
      </div>

      <div className="flex items-center gap-3 overflow-x-auto pb-1 no-scrollbar">
        {canEdit && (
          <button
            type="button"
            onClick={openCreateModal}
            className="flex flex-col items-center gap-1.5 shrink-0 cursor-pointer group"
          >
            <div className="w-14 h-14 rounded-full border-2 border-dashed border-amber-500 bg-[#F7F8FA] group-hover:bg-[#EDEFEF] flex items-center justify-center text-amber-500 transition-colors">
              <Plus className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-semibold text-amber-500 max-w-[70px] truncate">
              Создать
            </span>
          </button>
        )}

        {loading && highlights.length === 0 && (
          <span className="text-xs text-[#818C99]">Загрузка...</span>
        )}

        {!loading && highlights.length === 0 && (
          <span className="text-xs text-[#818C99]">
            {canEdit
              ? 'Создайте первую подборку «Актуальное» с обложкой и историями.'
              : 'Подборки «Актуальное» пока отсутствуют.'}
          </span>
        )}

        {highlights.map(hl => (
          <div key={hl.highlightId} className="flex flex-col items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                setViewingHighlight(hl);
                setViewingItemIdx(0);
              }}
              className="w-14 h-14 rounded-full p-[2px] border-2 border-amber-400 bg-white overflow-hidden cursor-pointer hover:scale-105 transition-transform"
              title={hl.title}
            >
              <ResolvedHighlightThumb
                coverUrl={hl.coverUrl}
                firstItem={hl.items?.[0]}
                title={hl.title}
                className="w-full h-full rounded-full object-cover"
                fallback={
                  <div className="w-full h-full rounded-full bg-amber-50 text-amber-500 flex items-center justify-center">
                    <Star className="w-5 h-5" />
                  </div>
                }
              />
            </button>
            <div className="flex items-center gap-1 max-w-[78px]">
              <span className="text-[11px] font-medium text-[#19191A] truncate">{hl.title}</span>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openEditModal(hl)}
                  className="text-[#818C99] hover:text-[#0077FF] cursor-pointer shrink-0"
                  title="Редактировать"
                >
                  <Edit3 className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Полноэкранное окно «Подробнее» — все подборки Актуального */}
      {showAllModal &&
        createPortal(
          <div
            className="fixed inset-0 z-[240] bg-black/55 backdrop-blur-xs flex items-stretch sm:items-center justify-center p-0 sm:p-6"
            onClick={e => {
              e.stopPropagation();
              setShowAllModal(false);
            }}
          >
            <div
              onClick={e => e.stopPropagation()}
              className="w-full h-full sm:max-w-2xl sm:h-[calc(100dvh-3rem)] bg-white sm:border sm:border-[#E1E3E6] rounded-none sm:rounded-2xl shadow-2xl text-[#19191A] flex flex-col overflow-hidden"
            >
              <div className="px-4 sm:px-5 py-3.5 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-500 flex items-center justify-center shrink-0">
                    <Bookmark className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-[#19191A] truncate">
                      Актуальное ({highlights.length})
                    </h4>
                    <p className="text-[11px] text-[#818C99] truncate">
                      {ownerName || 'Подборки историй'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openCreateModal()}
                      className="px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-700 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">Создать</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowAllModal(false)}
                    className="p-2 rounded-xl text-[#818C99] hover:text-[#19191A] hover:bg-[#EDEFEF] cursor-pointer"
                    title="Закрыть"
                  >
                    <X className="w-4.5 h-4.5" />
                  </button>
                </div>
              </div>

              {canEdit && privacyLabel && (
                <div className="px-4 sm:px-5 py-2 border-b border-[#E1E3E6] bg-[#F7F8FA] flex items-center justify-between gap-2 text-[11px] shrink-0">
                  <div className="flex items-center gap-1.5 text-[#818C99] min-w-0">
                    <Shield className="w-3.5 h-3.5 text-[#0077FF] shrink-0" />
                    <span className="truncate">
                      Кто видит «Актуальное»: <strong className="text-[#19191A]">{privacyLabel}</strong>
                    </span>
                  </div>
                  {onOpenPrivacy && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowAllModal(false);
                        onOpenPrivacy();
                      }}
                      className="text-[#0077FF] font-semibold hover:underline cursor-pointer shrink-0"
                    >
                      Изменить
                    </button>
                  )}
                </div>
              )}

              <div className="px-4 sm:px-5 pt-3 pb-2 shrink-0">
                <div className="relative flex items-center">
                  <Search className="w-4 h-4 text-[#818C99] absolute left-3 pointer-events-none" />
                  <input
                    type="text"
                    value={highlightQuery}
                    onChange={e => setHighlightQuery(e.target.value)}
                    placeholder="Найти подборку по названию..."
                    className="w-full pl-9 pr-8 py-2 rounded-xl bg-[#F7F8FA] border border-[#E1E3E6] focus:border-[#0077FF] text-xs text-[#19191A] placeholder-[#818C99] outline-none"
                  />
                  {highlightQuery && (
                    <button
                      type="button"
                      onClick={() => setHighlightQuery('')}
                      className="p-1 rounded-md text-[#818C99] hover:text-[#19191A] absolute right-2 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pb-5 pt-1">
                {loading && highlights.length === 0 ? (
                  <div className="py-12 flex items-center justify-center gap-2 text-xs text-[#818C99]">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0077FF]" />
                    <span>Загрузка...</span>
                  </div>
                ) : filteredHighlights.length === 0 ? (
                  <div className="py-12 rounded-2xl bg-[#F7F8FA] border border-[#E1E3E6] text-center space-y-2 px-4">
                    <Bookmark className="w-8 h-8 text-amber-500 mx-auto opacity-80" />
                    <div className="text-xs font-bold text-[#19191A]">
                      {highlightQuery.trim()
                        ? 'Подборки не найдены'
                        : 'Подборок «Актуальное» пока нет'}
                    </div>
                    {!highlightQuery.trim() && (
                      <p className="text-[11px] text-[#818C99] max-w-xs mx-auto">
                        {canEdit
                          ? 'Создайте первую подборку с обложкой и сохраняйте туда лучшие истории.'
                          : 'Здесь появятся сохранённые подборки историй.'}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    {filteredHighlights.map(hl => {
                      return (
                        <div
                          key={hl.highlightId}
                          className="rounded-2xl border border-[#E1E3E6] bg-[#F7F8FA] overflow-hidden flex flex-col"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setViewingHighlight(hl);
                              setViewingItemIdx(0);
                            }}
                            className="relative aspect-[3/4] bg-[#19191A] overflow-hidden cursor-pointer group"
                          >
                            <ResolvedHighlightThumb
                              coverUrl={hl.coverUrl}
                              firstItem={hl.items?.[0]}
                              title={hl.title}
                              className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                              fallback={
                                <div className="w-full h-full flex items-center justify-center bg-amber-50 text-amber-500">
                                  <Star className="w-8 h-8" />
                                </div>
                              }
                            />
                            <div className="absolute inset-x-0 bottom-0 p-2 bg-gradient-to-t from-black/80 to-transparent text-left text-white">
                              <div className="text-xs font-bold truncate">{hl.title}</div>
                              <div className="text-[10px] text-white/80">
                                {hl.items?.length || 0} историй
                              </div>
                            </div>
                          </button>
                          {canEdit && (
                            <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-t border-[#E1E3E6]">
                              <button
                                type="button"
                                onClick={() => openEditModal(hl)}
                                className="flex-1 py-1 rounded-lg text-[11px] font-semibold text-[#0077FF] hover:bg-[#EBF3FF] flex items-center justify-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Изменить</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteHighlight(hl.highlightId)}
                                className="p-1.5 rounded-lg text-[#818C99] hover:text-[#E64646] hover:bg-[#FFEAEA] cursor-pointer"
                                title="Удалить подборку"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Модальное окно создания/редактирования Актуального */}
      {showEditor &&
        createPortal(
        <div
          className="fixed inset-0 z-[250] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowEditor(false)}
        >
          <form
            onSubmit={handleSaveHighlight}
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-white text-[#19191A] rounded-2xl border border-[#E1E3E6] shadow-2xl p-5 space-y-3.5 max-h-[88vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-extrabold text-[#19191A]">
                {editingHighlight ? 'Редактировать «Актуальное»' : 'Новое «Актуальное»'}
              </h4>
              <button
                type="button"
                onClick={() => setShowEditor(false)}
                className="w-8 h-8 rounded-full hover:bg-[#EDEFEF] flex items-center justify-center text-[#656565] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-[#656565]">Название подборки</label>
              <input
                type="text"
                maxLength={60}
                value={titleInput}
                onChange={e => setTitleInput(e.target.value)}
                placeholder="Например: Путешествия"
                className="v7-input text-xs py-2"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-bold text-[#656565]">Обложка</label>
              <div className="flex items-center gap-2">
                <label className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#EDEFEF] text-xs font-semibold text-[#19191A] cursor-pointer shrink-0">
                  <input type="file" accept="image/*" onChange={handleCoverPick} className="hidden" />
                  <span>Загрузить</span>
                </label>
                <input
                  type="url"
                  value={
                    coverUrlInput.startsWith('data:') || coverUrlInput.startsWith('idb://')
                      ? ''
                      : coverUrlInput
                  }
                  onChange={e => setCoverUrlInput(e.target.value)}
                  placeholder="Или ссылка на обложку"
                  className="v7-input flex-1 text-xs py-2"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-[#E1E3E6] pt-3">
              <div className="text-[11px] font-bold text-[#656565]">
                Истории в подборке ({itemsInput.length})
              </div>
              <div className="flex gap-1.5">
                <select
                  value={newItemType}
                  onChange={e => setNewItemType(e.target.value as 'image' | 'video')}
                  className="px-2.5 py-2 rounded-xl bg-[#F3F5F8] border border-[#E1E3E6] text-xs text-[#19191A] outline-none focus:border-[#0077FF]"
                >
                  <option value="image">Фото</option>
                  <option value="video">Видео</option>
                </select>
                <input
                  type="url"
                  value={newItemUrl}
                  onChange={e => setNewItemUrl(e.target.value)}
                  placeholder="Ссылка на фото/видео"
                  className="v7-input flex-1 text-xs py-2"
                />
                <button
                  type="button"
                  onClick={handleAddItemByUrl}
                  className="px-3 py-2 rounded-xl bg-[#EBF3FF] hover:bg-[#DCEBFF] text-[#0077FF] text-xs font-bold cursor-pointer shrink-0"
                >
                  +
                </button>
              </div>

              <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#EDEFEF] text-[#19191A] text-xs font-semibold cursor-pointer transition-colors">
                <input
                  type="file"
                  multiple
                  accept="image/*,video/*"
                  onChange={handleAddStoryItemFile}
                  disabled={uploadingItemPct !== null}
                  className="hidden"
                />
                {uploadingItemPct !== null ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0077FF]" />
                    <span>Загрузка файла... {uploadingItemPct}%</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3.5 h-3.5 text-[#0077FF]" />
                    <span>Добавить файл с устройства</span>
                  </>
                )}
              </label>

              {(pendingCoverFile || pendingItemFiles.length > 0) && (
                <div className="text-[11px] text-amber-700 font-medium">
                  В очереди на загрузку в облако:{' '}
                  {[
                    pendingCoverFile ? 'обложка' : null,
                    pendingItemFiles.length > 0 ? `файлы (${pendingItemFiles.length})` : null,
                  ]
                    .filter(Boolean)
                    .join(' и ')}
                </div>
              )}

              {itemsInput.length > 0 && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  {itemsInput.map((it, idx) => (
                    <div
                      key={`${it.storyId}_${idx}`}
                      className="relative rounded-lg overflow-hidden border border-[#E1E3E6] h-16 bg-[#111]"
                    >
                      <ResolvedStoryMedia
                        mediaUrl={it.mediaUrl}
                        mediaType={it.mediaType === 'video' ? 'video' : 'image'}
                        muted
                        className="w-full h-full object-cover"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setItemsInput(prev => prev.filter((_, i) => i !== idx))
                        }
                        className="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {err && (
              <div className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-500/30 text-xs font-semibold text-[#E64646]">
                {err}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-1">
              {editingHighlight ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteHighlight(editingHighlight.highlightId)}
                  className="px-3 py-2 rounded-xl bg-[#FFEAEA] hover:bg-[#FFD6D6] text-xs font-semibold text-[#E64646] cursor-pointer"
                >
                  Удалить
                </button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowEditor(false)}
                  className="px-3 py-2 rounded-xl bg-[#F0F2F5] hover:bg-[#EDEFEF] text-xs font-semibold text-[#19191A] cursor-pointer"
                >
                  Отмена
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingItemPct !== null}
                  className="px-4 py-2 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold cursor-pointer disabled:opacity-60 flex items-center gap-1.5"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Сохранить</span>
                </button>
              </div>
            </div>
          </form>
        </div>,
        document.body
      )}

      {/* Просмотрщик подборки Актуального */}
      {viewingHighlight &&
        createPortal(
        <div
          className="fixed inset-0 z-[260] bg-black/92 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setViewingHighlight(null)}
        >
          <div
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md bg-[#111318] rounded-3xl overflow-hidden shadow-2xl border border-white/10 flex flex-col max-h-[88vh]"
          >
            <div className="p-3.5 flex items-center justify-between gap-2 text-white border-b border-white/10">
              <div className="min-w-0">
                <div className="text-xs font-bold truncate">{viewingHighlight.title}</div>
                <div className="text-[10px] text-white/60">
                  {viewingHighlight.items.length > 0
                    ? `${viewingItemIdx + 1} / ${viewingHighlight.items.length}`
                    : 'Пустая подборка'}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {viewingHighlight.items[viewingItemIdx]?.mediaType === 'video' && (
                  <button
                    type="button"
                    onClick={async () => {
                      const it = viewingHighlight.items[viewingItemIdx];
                      if (!it) return;
                      await toggleOfflineVideo({
                        id: it.storyId || `${viewingHighlight.highlightId}_${viewingItemIdx}`,
                        remoteUrl: it.mediaUrl,
                        kind: 'highlight',
                        title: viewingHighlight.title,
                      });
                    }}
                    className="w-8 h-8 rounded-full bg-white/10 hover:bg-emerald-600/80 flex items-center justify-center cursor-pointer"
                    title="Сохранить видео подборки офлайн / удалить из кэша"
                  >
                    <Download className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setViewingHighlight(null)}
                  className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 bg-black flex items-center justify-center min-h-[300px]">
              {viewingHighlight.items.length === 0 ? (
                <div className="text-xs text-white/60 p-6 text-center">
                  В этой подборке пока нет историй.
                </div>
              ) : (
                <ResolvedStoryMedia
                  key={`${viewingHighlight.highlightId}_${viewingItemIdx}`}
                  mediaId={
                    viewingHighlight.items[viewingItemIdx]?.storyId ||
                    `${viewingHighlight.highlightId}_${viewingItemIdx}`
                  }
                  kind="highlight"
                  mediaUrl={viewingHighlight.items[viewingItemIdx]?.mediaUrl || ''}
                  mediaType={viewingHighlight.items[viewingItemIdx]?.mediaType === 'video' ? 'video' : 'image'}
                  alt={viewingHighlight.title}
                  controls={viewingHighlight.items[viewingItemIdx]?.mediaType === 'video'}
                  autoPlay={viewingHighlight.items[viewingItemIdx]?.mediaType === 'video'}
                  className="max-h-[64vh] w-full object-contain"
                />
              )}

              {viewingItemIdx > 0 && (
                <button
                  type="button"
                  onClick={() => setViewingItemIdx(i => Math.max(0, i - 1))}
                  className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
              )}
              {viewingItemIdx < viewingHighlight.items.length - 1 && (
                <button
                  type="button"
                  onClick={() => setViewingItemIdx(i => i + 1)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
