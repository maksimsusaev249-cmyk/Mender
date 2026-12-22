import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import {
  Heart,
  MessageSquare,
  Share2,
  Download,
  Volume2,
  VolumeX,
  Play,
  Plus,
  ChevronUp,
  ChevronDown,
  UserPlus,
  Check,
  Send,
  X,
  Smile,
  Trash2,
  CornerDownRight,
  Pencil,
  Lock,
  Clapperboard,
  ListPlus,
  Loader2,
  RefreshCw,
  ArrowDown,
  MoreVertical,
  Link2,
} from 'lucide-react';
import { MenderVideo, MenderVideoComment } from '../../types';
import { useVideo } from '../../context/VideoContext';
import { useAuth } from '../../context/AuthContext';
import { useChat } from '../../context/ChatContext';
import { resolvePlayableMediaUrl } from '../../utils/media';
import {
  toggleOfflineVideo,
  useUnifiedVideoSource,
} from '../../utils/unifiedMediaPlayback';
import { sanitizeForSnapshot } from '../../utils/offlineSync';
import { renderRichText } from '../../utils/richText';
import {
  buildMenderDeepLinkUrl,
  clearDeepLinkQueryParams,
  clearPendingDeepLink,
  peekPendingDeepLink,
} from '../../utils/deepLinks';
import { usePullToRefresh } from '../../utils/usePullToRefresh';
import {
  getCommentAccessResult,
  getCommentMediaAccessResult,
  getDownloadAccessResult,
  getShareAccessResult,
} from '../../utils/videoPrivacy';
import { ChatEmojiPicker } from '../chats/ChatEmojiPicker';
import { StickerStudioModal } from '../chats/StickerStudioModal';
import { ShareVideoModal } from './ShareVideoModal';
import { VideoLikesList } from './VideoLikesList';
import { formatVideoDate } from './VideoCard';

interface ReelSlideProps {
  reel: MenderVideo;
  isActive: boolean;
  isMuted: boolean;
  liveLikesCount: number;
  liveCommentsCount: number;
  onOpenComments: (reel: MenderVideo) => void;
  onOpenLikes: (reel: MenderVideo) => void;
  onOpenShare: (reel: MenderVideo) => void;
  onOpenPlaylistModal: (reel: MenderVideo) => void;
  onToast: (msg: string) => void;
}

const ReelSlide: React.FC<ReelSlideProps> = ({
  reel,
  isActive,
  isMuted,
  liveLikesCount,
  liveCommentsCount,
  onOpenComments,
  onOpenLikes,
  onOpenShare,
  onOpenPlaylistModal,
  onToast,
}) => {
  const {
    videoLikesByMe,
    toggleLikeVideo,
    recordUniqueVideoView,
    openAuthorProfile,
    openUploadStudio,
    downloadVideo,
    accessContext,
  } = useVideo();
  const { firebaseUser, isSubscribed, toggleSubscription } = useAuth();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const unifiedReel = useUnifiedVideoSource({
    id: reel.videoId,
    remoteUrl: reel.videoUrl,
    kind: 'reel',
    poster: reel.thumbnailUrl,
  });
  const src = unifiedReel.url;
  const [poster, setPoster] = useState('');
  const [isPlaying, setIsPlaying] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [downloading, setDownloading] = useState(false);
  const [savingOffline, setSavingOffline] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const isLiked = Boolean(videoLikesByMe[reel.videoId]);
  const isOwner = Boolean(firebaseUser?.uid && reel.authorId === firebaseUser.uid);
  const subscribed = isSubscribed(reel.authorId);

  const shareCheck = getShareAccessResult(reel, firebaseUser?.uid || null, accessContext);
  const downloadCheck = getDownloadAccessResult(reel, firebaseUser?.uid || null, accessContext);
  const commentCheck = getCommentAccessResult(reel, firebaseUser?.uid || null, accessContext);

  useEffect(() => {
    let alive = true;
    if (reel.thumbnailUrl) {
      resolvePlayableMediaUrl(reel.thumbnailUrl).then(url => {
        if (alive && url) setPoster(url);
      });
    } else if (unifiedReel.poster) {
      setPoster(unifiedReel.poster);
    }
    return () => {
      alive = false;
    };
  }, [reel.thumbnailUrl, unifiedReel.poster]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid) return;
    vid.muted = isMuted;
  }, [isMuted]);

  useEffect(() => {
    const vid = videoRef.current;
    if (!vid || !src) return;
    if (isActive) {
      vid.play()
        .then(() => {
          setIsPlaying(true);
          void recordUniqueVideoView(reel);
        })
        .catch(() => {
          vid.muted = true;
          vid
            .play()
            .then(() => setIsPlaying(true))
            .catch(() => setIsPlaying(false));
        });
    } else {
      vid.pause();
      vid.currentTime = 0;
      setIsPlaying(false);
      setShowMoreMenu(false);
    }
  }, [isActive, src, reel, recordUniqueVideoView]);

  useEffect(() => {
    if (!showMoreMenu) return;
    const handleOutsideClick = (e: MouseEvent | TouchEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setShowMoreMenu(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setShowMoreMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('touchstart', handleOutsideClick);
    window.addEventListener('keydown', handleEscape, true);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('touchstart', handleOutsideClick);
      window.removeEventListener('keydown', handleEscape, true);
    };
  }, [showMoreMenu]);

  const handleTogglePlay = () => {
    const vid = videoRef.current;
    if (!vid) return;
    if (vid.paused) {
      vid
        .play()
        .then(() => setIsPlaying(true))
        .catch(() => {});
    } else {
      vid.pause();
      setIsPlaying(false);
    }
  };

  const handleDownload = async () => {
    if (!downloadCheck.allowed) {
      onToast(downloadCheck.reason || 'Скачивание запрещено.');
      return;
    }
    if (downloading) return;
    setDownloading(true);
    const res = await downloadVideo(reel);
    setDownloading(false);
    if (res.ok) onToast('Рилс сохранён на устройство');
    else onToast(res.error || 'Не удалось скачать рилс');
  };

  const handleToggleOffline = async () => {
    if (savingOffline) return;
    setSavingOffline(true);
    const res = await toggleOfflineVideo({
      id: reel.videoId,
      remoteUrl: reel.videoUrl,
      kind: 'reel',
      title: reel.title,
      authorName: reel.authorName,
      poster: poster || reel.thumbnailUrl,
      duration: reel.duration,
      mimeType: reel.mimeType,
      docSnapshot: sanitizeForSnapshot(reel) as unknown as Record<string, unknown>,
    });
    setSavingOffline(false);
    if (res.error) onToast(res.error);
    else onToast(res.saved ? 'Рилс сохранён для просмотра без интернета' : 'Рилс удалён из офлайн-кэша');
  };

  return (
    <div className="relative w-full h-full bg-black flex items-center justify-center overflow-hidden select-none">
      {src ? (
        <video
          ref={videoRef}
          src={src}
          poster={poster || undefined}
          playsInline
          loop
          muted={isMuted}
          preload={isActive ? 'auto' : 'metadata'}
          onTimeUpdate={e => {
            const vid = e.currentTarget;
            if (vid.duration > 0) {
              setProgressPct(Math.min(100, (vid.currentTime / vid.duration) * 100));
            }
          }}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          className="w-full h-full object-cover"
        />
      ) : unifiedReel.sourceType === 'missing_local' ? (
        <div className="w-full h-full flex flex-col items-center justify-center bg-[#0F172A] text-white/80 p-6 text-center gap-2">
          <Lock className="w-7 h-7 text-white/60" />
          <p className="text-xs font-semibold">Локальный файл недоступен на этом устройстве</p>
        </div>
      ) : poster ? (
        <img src={poster} alt={reel.title} className="w-full h-full object-cover" />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-[#0F172A] text-white/60">
          <Loader2 className="w-8 h-8 animate-spin text-[#0077FF]" />
        </div>
      )}

      {/* Tap to play/pause surface */}
      <div onClick={handleTogglePlay} className="absolute inset-0 z-10 cursor-pointer" />

      {/* Center Play icon when paused */}
      {!isPlaying && (
        <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
          <div className="w-16 h-16 rounded-full bg-black/55 backdrop-blur-xs text-white flex items-center justify-center">
            <Play className="w-8 h-8 fill-current ml-1" />
          </div>
        </div>
      )}

      {/* Gradient Scrims */}
      <div className="absolute inset-x-0 top-0 h-28 bg-gradient-to-b from-black/70 via-black/30 to-transparent pointer-events-none z-10" />
      <div className="absolute inset-x-0 bottom-0 h-60 bg-gradient-to-t from-black/90 via-black/45 to-transparent pointer-events-none z-10" />

      {/* Right Action Rail */}
      <div
        className="absolute right-3 sm:right-4 bottom-[max(5.5rem,calc(env(safe-area-inset-bottom)+4.5rem))] z-30 flex flex-col items-center gap-4 text-white"
        onClick={e => e.stopPropagation()}
      >
        {/* Like + who liked */}
        <div className="flex flex-col items-center gap-1">
          <button
            type="button"
            onClick={() => toggleLikeVideo(reel)}
            className="cursor-pointer group"
            title={isLiked ? 'Убрать лайк' : 'Нравится'}
          >
            <span
              className={`w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-xs transition-transform active:scale-90 ${
                isLiked ? 'bg-[#E64646] text-white' : 'bg-black/45 text-white hover:bg-black/65'
              }`}
            >
              <Heart className={`w-5 h-5 ${isLiked ? 'fill-current' : ''}`} />
            </span>
          </button>
          <button
            type="button"
            onClick={() => onOpenLikes(reel)}
            className="text-[11px] font-bold tabular-nums drop-shadow px-1.5 py-0.5 rounded-full hover:bg-white/15 cursor-pointer transition-colors"
            title="Посмотреть, кто лайкнул"
          >
            {liveLikesCount}
          </button>
        </div>

        {/* Comments */}
        <button
          type="button"
          onClick={() => onOpenComments(reel)}
          className="flex flex-col items-center gap-1 cursor-pointer"
          title={commentCheck.allowed ? 'Комментарии' : commentCheck.reason || 'Комментарии'}
        >
          <span className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-xs flex items-center justify-center transition-colors">
            {commentCheck.allowed ? (
              <MessageSquare className="w-5 h-5" />
            ) : (
              <Lock className="w-4 h-4 text-white/75" />
            )}
          </span>
          <span className="text-[11px] font-bold tabular-nums drop-shadow">
            {liveCommentsCount}
          </span>
        </button>

        {/* Share */}
        <button
          type="button"
          onClick={() => {
            if (!shareCheck.allowed) {
              onToast(shareCheck.reason || 'Пересылка ограничена.');
              return;
            }
            onOpenShare(reel);
          }}
          className={`flex flex-col items-center gap-1 cursor-pointer ${
            !shareCheck.allowed ? 'opacity-60' : ''
          }`}
          title={shareCheck.allowed ? 'Поделиться' : shareCheck.reason}
        >
          <span className="w-11 h-11 rounded-full bg-black/45 hover:bg-black/65 backdrop-blur-xs flex items-center justify-center transition-colors">
            <Share2 className="w-5 h-5" />
          </span>
          <span className="text-[10px] font-semibold drop-shadow">Поделиться</span>
        </button>

        {/* More menu (Download, Offline cache, Playlist, Edit) */}
        <div ref={moreMenuRef} className="relative flex flex-col items-center">
          <button
            type="button"
            onClick={() => setShowMoreMenu(prev => !prev)}
            className="flex flex-col items-center gap-1 cursor-pointer"
            title="Ещё"
            aria-label="Дополнительные действия"
            aria-expanded={showMoreMenu}
            aria-haspopup="menu"
          >
            <span
              className={`relative w-11 h-11 rounded-full backdrop-blur-xs flex items-center justify-center transition-colors ${
                showMoreMenu
                  ? 'bg-white/25 text-white'
                  : 'bg-black/45 hover:bg-black/65 text-white'
              }`}
            >
              <MoreVertical className="w-5 h-5" />
              {unifiedReel.isSavedOffline && (
                <span
                  className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-emerald-400 ring-2 ring-black/60"
                  aria-hidden="true"
                />
              )}
            </span>
          </button>

          {showMoreMenu && (
            <div
              role="menu"
              onClick={e => e.stopPropagation()}
              className="absolute right-full mr-2.5 bottom-0 min-w-[196px] py-1.5 rounded-2xl bg-[#16181D]/95 backdrop-blur-md border border-white/15 shadow-2xl text-white z-40"
            >
              {/* Download */}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMoreMenu(false);
                  void handleDownload();
                }}
                disabled={downloading}
                className={`w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-xs font-semibold hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  !downloadCheck.allowed ? 'opacity-60' : ''
                }`}
                title={downloadCheck.allowed ? 'Скачать рилс' : downloadCheck.reason}
              >
                {downloading ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : downloadCheck.allowed ? (
                  <Download className="w-4 h-4 shrink-0" />
                ) : (
                  <Lock className="w-4 h-4 text-white/75 shrink-0" />
                )}
                <span>Скачать</span>
              </button>

              {/* Save Offline */}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMoreMenu(false);
                  void handleToggleOffline();
                }}
                disabled={savingOffline}
                className={`w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-xs font-semibold hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap disabled:opacity-50 ${
                  unifiedReel.isSavedOffline ? 'text-emerald-400' : ''
                }`}
                title={
                  unifiedReel.isSavedOffline
                    ? 'Сохранено офлайн (нажмите, чтобы удалить)'
                    : 'Сохранить для просмотра без интернета'
                }
              >
                {savingOffline ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : unifiedReel.isSavedOffline ? (
                  <Check className="w-4 h-4 shrink-0" />
                ) : (
                  <Download className="w-4 h-4 shrink-0" />
                )}
                <span>{unifiedReel.isSavedOffline ? 'Сохранено офлайн' : 'Кэш (офлайн)'}</span>
              </button>

              {/* Add to playlist */}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setShowMoreMenu(false);
                  onOpenPlaylistModal(reel);
                }}
                className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-xs font-semibold hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                title="В плейлист"
              >
                <ListPlus className="w-4 h-4 shrink-0" />
                <span>В плейлист</span>
              </button>

              {/* Author edit */}
              {isOwner && (
                <>
                  <div className="my-1 border-t border-white/10" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowMoreMenu(false);
                      openUploadStudio(reel, 'reel');
                    }}
                    className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left text-xs font-semibold hover:bg-white/10 transition-colors cursor-pointer whitespace-nowrap"
                    title="Настройки и приватность рилса"
                  >
                    <Pencil className="w-4 h-4 shrink-0" />
                    <span>Редактировать</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Author & Caption Info */}
      <div
        className="absolute left-3.5 sm:left-4 right-20 bottom-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.9rem))] z-30 text-white space-y-2"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={() => openAuthorProfile(reel.authorId)}
            className="flex items-center gap-2 cursor-pointer group"
          >
            <img
              src={reel.authorAvatar}
              alt={reel.authorName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border-2 border-white/80 shrink-0"
            />
            <span className="text-sm font-bold drop-shadow group-hover:underline truncate max-w-[160px]">
              {reel.authorName}
            </span>
          </button>

          {!isOwner && (
            <button
              type="button"
              onClick={() => toggleSubscription(reel.authorId, 'user')}
              className={`px-3 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                subscribed
                  ? 'bg-white/25 backdrop-blur-xs text-white border border-white/40'
                  : 'bg-[#0077FF] hover:bg-[#0066EA] text-white'
              }`}
            >
              {subscribed ? <Check className="w-3 h-3" /> : <UserPlus className="w-3 h-3" />}
              <span>{subscribed ? 'Вы подписаны' : 'Подписаться'}</span>
            </button>
          )}
        </div>

        <h3 className="text-sm font-bold leading-snug drop-shadow line-clamp-2">{reel.title}</h3>
        {reel.description && (
          <p className="text-xs text-white/85 leading-snug drop-shadow line-clamp-2">
            {reel.description}
          </p>
        )}
        {reel.hashtags?.length > 0 && (
          <div className="flex flex-wrap gap-1.5 text-[11px] font-semibold text-[#93C5FD]">
            {reel.hashtags.slice(0, 4).map(tag => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
        )}
      </div>

      {/* Bottom Progress Bar */}
      <div className="absolute inset-x-0 bottom-0 h-1 bg-white/20 z-30 pointer-events-none">
        <div
          className="h-full bg-[#0077FF] transition-all duration-150"
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
};

interface ReelsViewProps {
  onOpenPlaylistModal: (video: MenderVideo) => void;
}

export const ReelsView: React.FC<ReelsViewProps> = ({ onOpenPlaylistModal }) => {
  const {
    reels,
    activeReelId,
    setVideoSubView,
    openUploadStudio,
    refreshVideosFeed,
    subscribeToVideoLikes,
    subscribeToVideoComments,
    videoLikesListMap,
    videoCommentsMap,
    addVideoComment,
    toggleLikeVideoComment,
    deleteVideoComment,
    openAuthorProfile,
    accessContext,
  } = useVideo();
  const { firebaseUser, profile } = useAuth();
  const { customStickers, refreshPageDataNow } = useChat();

  const [activeIndex, setActiveIndex] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [commentsReel, setCommentsReel] = useState<MenderVideo | null>(null);
  const [activityTab, setActivityTab] = useState<'comments' | 'likes'>('comments');
  const [shareReel, setShareReel] = useState<MenderVideo | null>(null);
  const [commentText, setCommentText] = useState('');
  const [replyTarget, setReplyTarget] = useState<MenderVideoComment | null>(null);
  const [showPicker, setShowPicker] = useState(false);
  const [showStickerStudio, setShowStickerStudio] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const [copiedCommentId, setCopiedCommentId] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2400);
  }, []);

  const handleRefreshReels = useCallback(
    async (opts?: { force?: boolean }) => {
      await Promise.all([
        refreshVideosFeed(),
        refreshPageDataNow({ force: opts?.force ?? true }),
      ]);
      showToast('Лента рилсов обновлена');
    },
    [refreshVideosFeed, refreshPageDataNow, showToast]
  );

  const {
    scrollContainerRef,
    pullDistance,
    isPullRefreshing,
    pullJustUpdated,
    showPullStatus,
    bindPullToRefresh,
  } = usePullToRefresh(handleRefreshReels);

  const handleClose = useCallback(() => {
    setVideoSubView('home');
  }, [setVideoSubView]);

  const handleManualRefreshClick = async () => {
    if (manualRefreshing || isPullRefreshing) return;
    setManualRefreshing(true);
    try {
      await handleRefreshReels({ force: true });
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTo({ top: 0, behavior: 'smooth' });
      }
      setActiveIndex(0);
    } finally {
      setManualRefreshing(false);
    }
  };

  // Lock background page scroll while fullscreen Reels is open
  useEffect(() => {
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, []);

  // Scroll to requested activeReelId when opening Reels (and open comments drawer if deep link includes commentId)
  useEffect(() => {
    if (!activeReelId || reels.length === 0) return;
    const idx = reels.findIndex(r => r.videoId === activeReelId);
    if (idx >= 0) {
      setActiveIndex(idx);
      const scrollNow = () => {
        const container = scrollContainerRef.current;
        if (container && container.clientHeight > 0) {
          container.scrollTo({ top: idx * container.clientHeight, behavior: 'auto' });
        }
      };
      scrollNow();
      const raf = window.requestAnimationFrame(scrollNow);
      const timer = window.setTimeout(scrollNow, 120);

      const pending = peekPendingDeepLink('reel');
      if (pending && pending.id === activeReelId) {
        if (pending.commentId) {
          setCommentsReel(reels[idx]);
          setActivityTab('comments');
          setHighlightedCommentId(pending.commentId);
        } else {
          clearPendingDeepLink('reel', activeReelId);
          clearDeepLinkQueryParams();
        }
      }
      return () => {
        window.cancelAnimationFrame(raf);
        window.clearTimeout(timer);
      };
    }
  }, [activeReelId, reels.length, scrollContainerRef]);

  const currentActiveReelId = reels[activeIndex]?.videoId || null;

  useEffect(() => {
    if (!currentActiveReelId) return;
    const unsubComments = subscribeToVideoComments(currentActiveReelId);
    const unsubLikes = subscribeToVideoLikes(currentActiveReelId);
    return () => {
      unsubComments();
      unsubLikes();
    };
  }, [currentActiveReelId, subscribeToVideoComments, subscribeToVideoLikes]);

  useEffect(() => {
    if (!commentsReel || commentsReel.videoId === currentActiveReelId) return;
    const unsubComments = subscribeToVideoComments(commentsReel.videoId);
    const unsubLikes = subscribeToVideoLikes(commentsReel.videoId);
    return () => {
      unsubComments();
      unsubLikes();
    };
  }, [commentsReel, currentActiveReelId, subscribeToVideoComments, subscribeToVideoLikes]);

  const scrollToIndex = useCallback(
    (nextIdx: number) => {
      if (reels.length === 0) return;
      const clamped = Math.max(0, Math.min(reels.length - 1, nextIdx));
      setActiveIndex(clamped);
      const el = scrollContainerRef.current;
      if (el) {
        el.scrollTo({ top: clamped * el.clientHeight, behavior: 'smooth' });
      }
    },
    [reels.length, scrollContainerRef]
  );

  // Keyboard shortcuts: Escape closes, ArrowUp/ArrowDown navigate
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (e.key === 'Escape') {
        if (showStickerStudio) {
          setShowStickerStudio(false);
        } else if (shareReel) {
          setShareReel(null);
        } else if (commentsReel) {
          setCommentsReel(null);
        } else {
          handleClose();
        }
        return;
      }

      if (isTyping || commentsReel || shareReel || showStickerStudio) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        scrollToIndex(activeIndex + 1);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        scrollToIndex(activeIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeIndex,
    commentsReel,
    shareReel,
    showStickerStudio,
    handleClose,
    scrollToIndex,
  ]);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el || el.clientHeight === 0) return;
    const idx = Math.round(el.scrollTop / el.clientHeight);
    if (idx !== activeIndex && idx >= 0 && idx < reels.length) {
      setActiveIndex(idx);
    }
  };

  const liveCommentsReel = useMemo(() => {
    if (!commentsReel) return null;
    return reels.find(r => r.videoId === commentsReel.videoId) || commentsReel;
  }, [commentsReel, reels]);

  const activeComments = liveCommentsReel ? videoCommentsMap[liveCommentsReel.videoId] || [] : [];
  const activeLikes = liveCommentsReel ? videoLikesListMap[liveCommentsReel.videoId] || [] : [];
  const rootComments = activeComments.filter(c => !c.parentCommentId);
  const repliesByParent = useMemo(() => {
    const map: Record<string, MenderVideoComment[]> = {};
    activeComments.forEach(c => {
      if (c.parentCommentId) {
        if (!map[c.parentCommentId]) map[c.parentCommentId] = [];
        map[c.parentCommentId].push(c);
      }
    });
    return map;
  }, [activeComments]);

  const handleCopyCommentLink = async (reelId: string, commentId: string) => {
    const url = buildMenderDeepLinkUrl('reel', reelId, commentId);
    try {
      await navigator.clipboard?.writeText(url);
    } catch {
      // ignore clipboard errors
    }
    setCopiedCommentId(commentId);
    showToast('Ссылка на комментарий скопирована');
    window.setTimeout(() => {
      setCopiedCommentId(prev => (prev === commentId ? null : prev));
    }, 1800);
  };

  useEffect(() => {
    if (!liveCommentsReel || !highlightedCommentId) return;
    const pending = peekPendingDeepLink('reel');
    if (pending && pending.id !== liveCommentsReel.videoId) return;
    let attempts = 0;
    const tryScroll = () => {
      attempts += 1;
      const el = document.getElementById(`comment-${highlightedCommentId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        clearPendingDeepLink('reel', liveCommentsReel.videoId);
        clearDeepLinkQueryParams();
        window.setTimeout(() => {
          setHighlightedCommentId(prev => (prev === highlightedCommentId ? null : prev));
        }, 4000);
        return;
      }
      if (attempts < 10) {
        window.setTimeout(tryScroll, 220);
      }
    };
    window.setTimeout(tryScroll, 120);
  }, [liveCommentsReel?.videoId, activeComments.length, highlightedCommentId]);

  const commentAccess = getCommentAccessResult(
    liveCommentsReel,
    firebaseUser?.uid || null,
    accessContext
  );
  const mediaAccess = getCommentMediaAccessResult(
    liveCommentsReel,
    firebaseUser?.uid || null,
    accessContext
  );

  const handleSubmitComment = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!liveCommentsReel || !commentText.trim() || isSubmitting) return;
    setIsSubmitting(true);
    setCommentError(null);
    try {
      await addVideoComment(liveCommentsReel, commentText, replyTarget);
      setCommentText('');
      setReplyTarget(null);
    } catch (err: any) {
      setCommentError(err?.message || 'Не удалось отправить комментарий.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSendMedia = async (media: {
    mediaUrl?: string;
    mediaFile?: File | null;
    mediaType: 'gif' | 'sticker';
  }) => {
    if (!liveCommentsReel) return;
    if (!mediaAccess.allowed) {
      setCommentError(mediaAccess.reason || 'Отправка GIF и стикеров ограничена.');
      return;
    }
    setShowPicker(false);
    setCommentError(null);
    try {
      await addVideoComment(liveCommentsReel, commentText, replyTarget, media);
      setCommentText('');
      setReplyTarget(null);
    } catch (err: any) {
      setCommentError(err?.message || 'Не удалось отправить GIF/стикер.');
    }
  };

  const isRefreshingNow = isPullRefreshing || manualRefreshing;

  const content = (
    <div className="fixed inset-0 z-[90] h-[100dvh] w-screen bg-black flex items-center justify-center overflow-hidden">
      {/* Top Overlay Controls (always visible above fullscreen reel) */}
      <div className="fixed top-0 inset-x-0 z-[95] px-3 sm:px-5 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 flex items-center justify-between gap-2 pointer-events-none">
        <div className="flex items-center gap-2 pointer-events-auto">
          <div className="px-3 py-1.5 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white text-xs font-bold flex items-center gap-1.5">
            <Clapperboard className="w-3.5 h-3.5 text-[#3B9BFF]" />
            <span>Рилсы</span>
          </div>

          <button
            type="button"
            onClick={() => openUploadStudio(null, 'reel')}
            className="h-9 px-3 rounded-full bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer shadow-lg transition-colors"
            title="Создать рилс"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">Создать</span>
          </button>

          <button
            type="button"
            onClick={() => void handleManualRefreshClick()}
            disabled={isRefreshingNow}
            className="w-9 h-9 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/15 text-white flex items-center justify-center cursor-pointer transition-colors disabled:opacity-60"
            title="Обновить ленту рилсов"
            aria-label="Обновить ленту рилсов"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshingNow ? 'animate-spin' : ''}`} />
          </button>
        </div>

        <div className="flex items-center gap-2 pointer-events-auto">
          {reels.length > 0 && (
            <button
              type="button"
              onClick={() => setIsMuted(prev => !prev)}
              className="w-10 h-10 rounded-full bg-black/55 hover:bg-black/75 backdrop-blur-md border border-white/15 text-white flex items-center justify-center cursor-pointer transition-colors"
              title={isMuted ? 'Включить звук' : 'Выключить звук'}
              aria-label={isMuted ? 'Включить звук' : 'Выключить звук'}
            >
              {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
            </button>
          )}

          {/* Close button (крестик) */}
          <button
            type="button"
            onClick={handleClose}
            className="w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur-md border border-white/25 text-white flex items-center justify-center cursor-pointer shadow-lg transition-colors"
            title="Закрыть рилсы (Esc)"
            aria-label="Закрыть рилсы"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Pull-to-refresh Indicator Pill */}
      {showPullStatus && (
        <div
          className="fixed left-1/2 -translate-x-1/2 z-[96] px-4 py-2 rounded-full bg-white/95 text-[#19191A] text-xs font-bold shadow-2xl flex items-center gap-2 pointer-events-none transition-all duration-150"
          style={{
            top: `max(${Math.min(72, Math.max(16, pullDistance + 12))}px, calc(env(safe-area-inset-top) + 3.5rem))`,
          }}
        >
          {isPullRefreshing ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0077FF]" />
              <span>Обновляем ленту рилсов...</span>
            </>
          ) : pullJustUpdated ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#16A34A]" />
              <span>Лента обновлена</span>
            </>
          ) : pullDistance >= 52 ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 text-[#0077FF]" />
              <span>Отпустите, чтобы обновить</span>
            </>
          ) : (
            <>
              <ArrowDown className="w-3.5 h-3.5 text-[#0077FF]" />
              <span>Потяните, чтобы обновить</span>
            </>
          )}
        </div>
      )}

      {reels.length === 0 ? (
        <div className="px-6 text-center space-y-5 max-w-sm">
          <div className="w-20 h-20 rounded-3xl bg-white/10 border border-white/15 text-[#3B9BFF] flex items-center justify-center mx-auto">
            <Clapperboard className="w-10 h-10" />
          </div>
          <div className="space-y-2">
            <h2 className="text-lg font-bold text-white">Рилсов пока нет</h2>
            <p className="text-xs text-white/70 leading-relaxed">
              Создайте первый вертикальный рилс (9:16) с настройками приватности, комментариями, GIF и стикерами.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => openUploadStudio(null, 'reel')}
              className="px-5 py-2.5 rounded-xl bg-[#0077FF] hover:bg-[#0066EA] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Создать рилс</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/20 text-xs font-semibold text-white cursor-pointer"
            >
              Закрыть
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Fullscreen Vertical Snap Scroller */}
          <div
            {...bindPullToRefresh}
            onScroll={handleScroll}
            className="w-full h-[100dvh] sm:w-auto sm:aspect-[9/16] sm:max-w-[100vw] sm:min-w-[360px] overflow-y-scroll snap-y snap-mandatory bg-black overscroll-y-contain [&::-webkit-scrollbar]:hidden transition-transform duration-150"
            style={{
              scrollbarWidth: 'none',
              transform: pullDistance > 0 ? `translateY(${Math.min(72, pullDistance)}px)` : undefined,
            }}
          >
            {reels.map((reel, idx) => (
              <div key={reel.videoId} className="w-full h-[100dvh] snap-start snap-always shrink-0">
                <ReelSlide
                  reel={reel}
                  isActive={idx === activeIndex}
                  isMuted={isMuted}
                  liveLikesCount={
                    videoLikesListMap[reel.videoId]
                      ? videoLikesListMap[reel.videoId].length
                      : reel.likesCount || 0
                  }
                  liveCommentsCount={
                    videoCommentsMap[reel.videoId]
                      ? videoCommentsMap[reel.videoId].length
                      : reel.commentsCount || 0
                  }
                  onOpenComments={r => {
                    setActivityTab('comments');
                    setCommentsReel(r);
                    setReplyTarget(null);
                    setCommentError(null);
                    setShowPicker(false);
                  }}
                  onOpenLikes={r => {
                    setActivityTab('likes');
                    setCommentsReel(r);
                    setReplyTarget(null);
                    setCommentError(null);
                    setShowPicker(false);
                  }}
                  onOpenShare={r => setShareReel(r)}
                  onOpenPlaylistModal={onOpenPlaylistModal}
                  onToast={showToast}
                />
              </div>
            ))}
          </div>

          {/* Desktop Up/Down Navigation Controls */}
          <div className="hidden sm:flex fixed right-6 top-1/2 -translate-y-1/2 z-[94] flex-col gap-2.5">
            <button
              type="button"
              disabled={activeIndex <= 0}
              onClick={() => scrollToIndex(activeIndex - 1)}
              className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/75 disabled:opacity-30 border border-white/20 text-white flex items-center justify-center shadow-lg cursor-pointer backdrop-blur-md transition-colors"
              title="Предыдущий рилс (↑)"
              aria-label="Предыдущий рилс"
            >
              <ChevronUp className="w-5 h-5" />
            </button>
            <button
              type="button"
              disabled={activeIndex >= reels.length - 1}
              onClick={() => scrollToIndex(activeIndex + 1)}
              className="w-11 h-11 rounded-full bg-black/55 hover:bg-black/75 disabled:opacity-30 border border-white/20 text-white flex items-center justify-center shadow-lg cursor-pointer backdrop-blur-md transition-colors"
              title="Следующий рилс (↓)"
              aria-label="Следующий рилс"
            >
              <ChevronDown className="w-5 h-5" />
            </button>
          </div>
        </>
      )}

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-12 sm:bottom-8 left-1/2 -translate-x-1/2 z-[140] px-4 py-2 rounded-full bg-[#19191A]/95 border border-white/15 text-white text-xs font-semibold shadow-2xl">
          {toast}
        </div>
      )}

      {/* Comments Drawer / Bottom Sheet */}
      {liveCommentsReel && (
        <div
          className="fixed inset-0 z-[120] bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn"
          onClick={() => setCommentsReel(null)}
        >
          <div
            className="w-full max-w-md bg-white border border-[#E1E3E6] rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[82vh] animate-sheetUp"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-3 py-2.5 border-b border-[#E1E3E6] flex items-center justify-between gap-2">
              <div className="flex items-center gap-1 bg-[#F0F2F5] p-1 rounded-xl flex-1">
                <button
                  type="button"
                  onClick={() => setActivityTab('comments')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold tabular-nums cursor-pointer transition-colors flex items-center justify-center gap-1.5 ${
                    activityTab === 'comments'
                      ? 'bg-white text-[#19191A] shadow-xs'
                      : 'text-[#656565] hover:text-[#19191A]'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5 text-[#0077FF]" />
                  <span>Комментарии ({activeComments.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActivityTab('likes')}
                  className={`flex-1 py-1.5 px-2.5 rounded-lg text-xs font-bold tabular-nums cursor-pointer transition-colors flex items-center justify-center gap-1.5 ${
                    activityTab === 'likes'
                      ? 'bg-white text-[#19191A] shadow-xs'
                      : 'text-[#656565] hover:text-[#19191A]'
                  }`}
                >
                  <Heart className="w-3.5 h-3.5 text-[#E64646] fill-current" />
                  <span>Лайки ({activeLikes.length})</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setCommentsReel(null)}
                className="p-1.5 rounded-lg hover:bg-[#F0F2F5] text-[#818C99] cursor-pointer shrink-0"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
              {activityTab === 'likes' ? (
                <VideoLikesList
                  likes={activeLikes}
                  onSelectUser={uid => {
                    setCommentsReel(null);
                    openAuthorProfile(uid);
                  }}
                />
              ) : rootComments.length === 0 ? (
                <div className="py-8 text-center text-xs text-[#818C99]">
                  {commentAccess.allowed
                    ? 'Комментариев пока нет. Напишите первый!'
                    : commentAccess.reason}
                </div>
              ) : (
                rootComments.map(com => {
                  const replies = repliesByParent[com.commentId] || [];
                  const isComLiked = com.likedByUserIds?.includes(firebaseUser?.uid || '');
                  const canDelete =
                    firebaseUser?.uid === com.authorId ||
                    firebaseUser?.uid === liveCommentsReel.authorId;

                  return (
                    <div
                      key={com.commentId}
                      id={`comment-${com.commentId}`}
                      className={`space-y-2 rounded-xl transition-all ${
                        highlightedCommentId === com.commentId
                          ? 'ring-2 ring-[#0077FF]/40 bg-[#EBF3FF]/60 p-1.5 -mx-1.5'
                          : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <img
                          src={com.authorAvatar}
                          alt={com.authorName}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#19191A] truncate">
                              {com.authorName}
                            </span>
                            <span className="text-[10px] text-[#818C99] shrink-0">
                              {formatVideoDate(com.createdAt)}
                            </span>
                          </div>
                          {com.content && (
                            <p className="text-xs text-[#19191A] mt-0.5 whitespace-pre-wrap break-words">
                              {renderRichText(com.content)}
                            </p>
                          )}
                          {com.mediaUrl && com.mediaType && com.mediaType !== 'none' && (
                            <img
                              src={com.mediaUrl}
                              alt={com.mediaType}
                              className={`mt-1.5 rounded-xl object-contain ${
                                com.mediaType === 'sticker'
                                  ? 'max-h-28 w-auto'
                                  : 'max-h-44 max-w-full border border-[#E1E3E6]'
                              }`}
                            />
                          )}
                          <div className="mt-1 flex items-center gap-3 text-[11px] text-[#818C99]">
                            <button
                              type="button"
                              onClick={() => toggleLikeVideoComment(liveCommentsReel, com)}
                              className={`inline-flex items-center gap-1 cursor-pointer ${
                                isComLiked ? 'text-[#E64646] font-semibold' : 'hover:text-[#19191A]'
                              }`}
                            >
                              <Heart className={`w-3 h-3 ${isComLiked ? 'fill-current' : ''}`} />
                              <span>{com.likesCount || 0}</span>
                            </button>
                            {commentAccess.allowed && (
                              <button
                                type="button"
                                onClick={() => setReplyTarget(com)}
                                className="hover:text-[#0077FF] cursor-pointer"
                              >
                                Ответить
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCopyCommentLink(liveCommentsReel.videoId, com.commentId)}
                              className="inline-flex items-center gap-1 hover:text-[#0077FF] cursor-pointer"
                              title="Скопировать ссылку на комментарий"
                            >
                              {copiedCommentId === com.commentId ? (
                                <Check className="w-3 h-3 text-[#16A34A]" />
                              ) : (
                                <Link2 className="w-3 h-3" />
                              )}
                              <span>{copiedCommentId === com.commentId ? 'Скопировано' : 'Ссылка'}</span>
                            </button>
                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => deleteVideoComment(liveCommentsReel, com)}
                                className="hover:text-[#E64646] cursor-pointer ml-auto"
                                title="Удалить"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {replies.length > 0 && (
                        <div className="ml-9 pl-3 border-l-2 border-[#E1E3E6] space-y-2">
                          {replies.map(rep => (
                            <div
                              key={rep.commentId}
                              id={`comment-${rep.commentId}`}
                              className={`flex items-start gap-2 rounded-lg transition-all ${
                                highlightedCommentId === rep.commentId
                                  ? 'ring-2 ring-[#0077FF]/40 bg-[#EBF3FF]/60 p-1 -mx-1'
                                  : ''
                              }`}
                            >
                              <img
                                src={rep.authorAvatar}
                                alt={rep.authorName}
                                referrerPolicy="no-referrer"
                                className="w-6 h-6 rounded-full object-cover border border-[#E1E3E6] shrink-0"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="text-[11px] font-bold text-[#19191A]">
                                  {rep.authorName}{' '}
                                  <span className="font-normal text-[#818C99]">
                                    → {rep.replyToAuthorName}
                                  </span>
                                </div>
                                {rep.content && (
                                  <p className="text-xs text-[#19191A] mt-0.5 break-words">
                                    {renderRichText(rep.content)}
                                  </p>
                                )}
                                {rep.mediaUrl && rep.mediaType && rep.mediaType !== 'none' && (
                                  <img
                                    src={rep.mediaUrl}
                                    alt={rep.mediaType}
                                    className={`mt-1 rounded-lg object-contain ${
                                      rep.mediaType === 'sticker'
                                        ? 'max-h-24 w-auto'
                                        : 'max-h-36 max-w-full'
                                    }`}
                                  />
                                )}
                                <div className="mt-1 flex items-center gap-3 text-[10px] text-[#818C99]">
                                  <button
                                    type="button"
                                    onClick={() => handleCopyCommentLink(liveCommentsReel.videoId, rep.commentId)}
                                    className="inline-flex items-center gap-1 hover:text-[#0077FF] cursor-pointer"
                                    title="Скопировать ссылку на ответ"
                                  >
                                    {copiedCommentId === rep.commentId ? (
                                      <Check className="w-3 h-3 text-[#16A34A]" />
                                    ) : (
                                      <Link2 className="w-3 h-3" />
                                    )}
                                    <span>{copiedCommentId === rep.commentId ? 'Скопировано' : 'Ссылка'}</span>
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Composer */}
            {activityTab === 'comments' && (
            <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[#E1E3E6] bg-[#FAFBFC] rounded-b-2xl space-y-2 relative">
              {commentError && (
                <div className="text-[11px] text-[#E64646] font-medium px-2">{commentError}</div>
              )}

              {replyTarget && (
                <div className="flex items-center justify-between gap-2 px-2.5 py-1 rounded-lg bg-[#E5EBF1] text-[11px] text-[#0077FF]">
                  <span className="inline-flex items-center gap-1 truncate">
                    <CornerDownRight className="w-3 h-3 shrink-0" />
                    Ответ для {replyTarget.authorName}
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyTarget(null)}
                    className="cursor-pointer hover:text-[#E64646]"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )}

              {!commentAccess.allowed ? (
                <div className="p-2.5 rounded-xl bg-[#F0F2F5] text-center text-xs text-[#818C99] flex items-center justify-center gap-1.5">
                  <Lock className="w-3.5 h-3.5" />
                  <span>{commentAccess.reason}</span>
                </div>
              ) : (
                <form onSubmit={handleSubmitComment} className="flex items-center gap-2 relative">
                  <button
                    type="button"
                    onClick={() => setShowPicker(prev => !prev)}
                    className={`p-2 rounded-full transition-colors cursor-pointer shrink-0 ${
                      mediaAccess.allowed
                        ? 'bg-[#EDEFEF] hover:bg-[#E5EBF1] text-[#656565] hover:text-[#0077FF]'
                        : 'bg-[#EDEFEF]/60 text-[#818C99]'
                    }`}
                    title={
                      mediaAccess.allowed
                        ? 'Эмодзи, GIF и стикеры'
                        : mediaAccess.reason || 'GIF и стикеры ограничены'
                    }
                  >
                    <Smile className="w-4 h-4" />
                  </button>

                  {showPicker && (
                    <div className="absolute left-0 bottom-full mb-2 z-50">
                      <ChatEmojiPicker
                        userId={profile?.uid || 'default'}
                        onSelect={emoji => setCommentText(prev => `${prev}${emoji}`)}
                        onClose={() => setShowPicker(false)}
                        customStickers={customStickers}
                        onSelectSticker={
                          mediaAccess.allowed
                            ? st =>
                                void handleSendMedia({
                                  mediaUrl: st.imageUrl,
                                  mediaType: 'sticker',
                                })
                            : undefined
                        }
                        onSelectGif={
                          mediaAccess.allowed
                            ? gif =>
                                void handleSendMedia({
                                  mediaUrl: gif.file ? undefined : gif.url,
                                  mediaFile: gif.file || null,
                                  mediaType: 'gif',
                                })
                            : undefined
                        }
                        onOpenStickerStudio={
                          mediaAccess.allowed
                            ? () => {
                                setShowPicker(false);
                                setShowStickerStudio(true);
                              }
                            : undefined
                        }
                      />
                    </div>
                  )}

                  <input
                    type="text"
                    value={commentText}
                    onChange={e => setCommentText(e.target.value)}
                    placeholder="Написать комментарий..."
                    className="flex-1 px-3 py-2 rounded-full bg-white border border-[#E1E3E6] text-xs outline-none focus:border-[#0077FF]"
                  />

                  <button
                    type="submit"
                    disabled={!commentText.trim() || isSubmitting}
                    className="p-2 rounded-full bg-[#0077FF] hover:bg-[#0066EA] disabled:opacity-45 text-white cursor-pointer shrink-0"
                    aria-label="Отправить"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              )}
            </div>
            )}
          </div>
        </div>
      )}

      {showStickerStudio && (
        <StickerStudioModal
          onClose={() => setShowStickerStudio(false)}
          onStickerCreatedAndSend={st => {
            setShowStickerStudio(false);
            if (st?.imageUrl) {
              void handleSendMedia({ mediaUrl: st.imageUrl, mediaType: 'sticker' });
            }
          }}
        />
      )}

      {shareReel && (
        <ShareVideoModal video={shareReel} onClose={() => setShareReel(null)} />
      )}
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : content;
};
