import React, { useState, useEffect, useCallback } from 'react';
import { ChevronLeft, ChevronRight, LayoutGrid, GalleryHorizontal, Maximize2, Download, Check, Loader2 } from 'lucide-react';
import { Post, PostMediaItem } from '../../types';
import {
  getSyncCachedMediaUrl,
  resolvePlayableMediaUrl,
  cacheMediaUrlForOffline,
} from '../../utils/media';
import {
  toggleOfflineVideo,
  useUnifiedVideoSource,
} from '../../utils/unifiedMediaPlayback';
import { MediaLightbox, MediaLightboxItem } from '../common/MediaLightbox';

interface PostMediaViewerProps {
  post: Post;
}

const ResolvedMediaElement: React.FC<{
  item: PostMediaItem;
  mediaId?: string;
  className?: string;
  isGridThumb?: boolean;
  onImageClick?: (resolvedUrl: string) => void;
}> = ({ item, mediaId, className = '', isGridThumb = false, onImageClick }) => {
  const unified = useUnifiedVideoSource({
    id: item.type === 'video' ? mediaId : undefined,
    remoteUrl: item.url,
    kind: 'post',
  });
  const [resolvedImgUrl, setResolvedImgUrl] = useState<string>(() =>
    getSyncCachedMediaUrl(item.url)
  );
  const [savingOffline, setSavingOffline] = useState(false);

  useEffect(() => {
    if (item.type === 'video') return;
    let mounted = true;
    resolvePlayableMediaUrl(item.url).then(url => {
      if (mounted && url) setResolvedImgUrl(url);
    });
    if (
      item.url &&
      /^https?:\/\//i.test(item.url) &&
      (typeof navigator === 'undefined' || navigator.onLine)
    ) {
      cacheMediaUrlForOffline(item.url, undefined, 'image/jpeg').catch(() => {});
    }
    return () => {
      mounted = false;
    };
  }, [item.url, item.type]);

  const resolvedUrl = item.type === 'video' ? unified.url : resolvedImgUrl;

  if (item.type === 'video' && unified.sourceType === 'missing_local') {
    return (
      <div className={`bg-[#111318] text-white/80 flex flex-col items-center justify-center p-4 text-center gap-1.5 ${className}`}>
        <span className="text-xs font-semibold">Локальный файл недоступен на этом устройстве</span>
        <span className="text-[11px] text-white/60">Публикация сохранена и не удалена.</span>
      </div>
    );
  }

  if (!resolvedUrl) return null;

  const isPosterImageOnly =
    item.type === 'video' && resolvedUrl.startsWith('data:image/');

  if (item.type === 'video' && !isPosterImageOnly) {
    if (isGridThumb) {
      return (
        <video
          src={resolvedUrl}
          poster={unified.poster || undefined}
          className={className}
          muted
          playsInline
          preload="metadata"
        >
          <source src={resolvedUrl} type="video/mp4" />
        </video>
      );
    }
    const handleToggleOffline = async (e: React.MouseEvent) => {
      e.stopPropagation();
      if (savingOffline || !mediaId) return;
      setSavingOffline(true);
      await toggleOfflineVideo({
        id: mediaId,
        remoteUrl: item.url,
        kind: 'post',
        poster: unified.poster || undefined,
      });
      setSavingOffline(false);
    };
    return (
      <div className="relative w-full h-full">
        <video
          key={resolvedUrl}
          src={resolvedUrl}
          poster={unified.poster || undefined}
          controls
          playsInline
          preload="metadata"
          className={className}
        >
          <source src={resolvedUrl} type="video/mp4" />
          <source src={resolvedUrl} type="video/webm" />
        </video>
        {mediaId && (
          <button
            type="button"
            onClick={handleToggleOffline}
            title={
              unified.isSavedOffline
                ? 'Сохранено офлайн (нажмите, чтобы удалить)'
                : 'Сохранить видео для просмотра без интернета'
            }
            className={`absolute top-2 right-2 z-10 px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 backdrop-blur-xs cursor-pointer ${
              unified.isSavedOffline
                ? 'bg-emerald-600/90 text-white'
                : 'bg-black/60 hover:bg-black/80 text-white border border-white/15'
            }`}
          >
            {savingOffline ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : unified.isSavedOffline ? (
              <Check className="w-3 h-3" />
            ) : (
              <Download className="w-3 h-3" />
            )}
            <span>{unified.isSavedOffline ? 'Офлайн' : 'Кэш'}</span>
          </button>
        )}
      </div>
    );
  }

  return (
    <img
      src={resolvedUrl}
      alt="post media"
      onClick={
        onImageClick
          ? e => {
              e.stopPropagation();
              onImageClick(resolvedUrl);
            }
          : undefined
      }
      className={className}
    />
  );
};

export const PostMediaViewer: React.FC<PostMediaViewerProps> = ({ post }) => {
  const items: PostMediaItem[] =
    post.mediaItems && post.mediaItems.length > 0
      ? post.mediaItems.slice(0, 9)
      : post.mediaUrl && post.mediaType !== 'none'
      ? [{ url: post.mediaUrl, type: post.mediaType === 'video' ? 'video' : 'image' }]
      : [];

  const [currentIndex, setCurrentIndex] = useState(0);
  const [viewMode, setViewMode] = useState<'carousel' | 'grid'>(
    post.mediaLayout || 'carousel'
  );
  const [lightboxItems, setLightboxItems] = useState<MediaLightboxItem[] | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState(0);

  const openPhotoLightbox = useCallback(
    async (clickedIndex: number) => {
      const imageEntries = items
        .map((item, idx) => ({ item, idx }))
        .filter(({ item }) => item.type !== 'video');
      if (imageEntries.length === 0) return;

      const resolvedPairs = await Promise.all(
        imageEntries.map(async ({ item, idx }) => {
          const url =
            (await resolvePlayableMediaUrl(item.url).catch(() => '')) ||
            getSyncCachedMediaUrl(item.url) ||
            item.url;
          return { idx, url };
        })
      );

      const validPairs = resolvedPairs.filter(p => Boolean(p.url));
      if (validPairs.length === 0) return;

      const targetPos = validPairs.findIndex(p => p.idx === clickedIndex);
      setLightboxItems(
        validPairs.map((p, i) => ({
          url: p.url,
          alt: `Фото ${i + 1}`,
        }))
      );
      setLightboxIndex(targetPos >= 0 ? targetPos : 0);
    },
    [items]
  );

  if (items.length === 0) return null;

  // Одиночное фото или видео
  if (items.length === 1) {
    const single = items[0];
    return (
      <>
        <div className="relative w-full rounded-xl overflow-hidden bg-[#F5F6F8] border border-[#E1E3E6] group">
          <ResolvedMediaElement
            item={single}
            mediaId={`${post.postId}_0`}
            onImageClick={
              single.type === 'video' ? undefined : () => void openPhotoLightbox(0)
            }
            className={
              single.type === 'video'
                ? 'w-full max-h-96 object-contain bg-black'
                : 'w-full max-h-[520px] object-contain bg-[#F5F6F8] cursor-zoom-in'
            }
          />
          {single.type !== 'video' && (
            <button
              type="button"
              onClick={() => void openPhotoLightbox(0)}
              className="absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer"
              title="Открыть полностью"
              aria-label="Открыть фото полностью"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          )}
        </div>

        {lightboxItems && (
          <MediaLightbox
            items={lightboxItems}
            currentIndex={lightboxIndex}
            onChangeIndex={setLightboxIndex}
            onClose={() => setLightboxItems(null)}
          />
        )}
      </>
    );
  }

  const safeIndex = Math.min(currentIndex, items.length - 1);
  const activeItem = items[safeIndex];

  const handlePrev = () => {
    setCurrentIndex(prev => (prev <= 0 ? items.length - 1 : prev - 1));
  };

  const handleNext = () => {
    setCurrentIndex(prev => (prev >= items.length - 1 ? 0 : prev + 1));
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between text-[11px] text-[#818C99] px-0.5">
        <span>
          Вложения: <strong className="text-[#19191A]">{items.length}</strong>
        </span>
        <div className="flex items-center gap-1 bg-[#F0F2F5] p-0.5 rounded-lg border border-[#E1E3E6]">
          <button
            type="button"
            onClick={() => setViewMode('carousel')}
            className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
              viewMode === 'carousel'
                ? 'bg-white text-[#0077FF] font-semibold shadow-2xs'
                : 'text-[#818C99] hover:text-[#19191A]'
            }`}
            title="Листать влево и вправо (Карусель)"
          >
            <GalleryHorizontal className="w-3 h-3" />
            <span>Карусель</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('grid')}
            className={`px-2 py-1 rounded-md flex items-center gap-1 cursor-pointer transition-colors ${
              viewMode === 'grid'
                ? 'bg-white text-[#0077FF] font-semibold shadow-2xs'
                : 'text-[#818C99] hover:text-[#19191A]'
            }`}
            title="Показать сеткой (до 9 штук)"
          >
            <LayoutGrid className="w-3 h-3" />
            <span>Сетка</span>
          </button>
        </div>
      </div>

      {viewMode === 'carousel' ? (
        /* РЕЖИМ 1: КАРУСЕЛЬ (листать влево и вправо) */
        <div className="relative w-full rounded-xl overflow-hidden bg-[#F5F6F8] border border-[#E1E3E6] group">
          <div className="w-full h-80 sm:h-96 flex items-center justify-center bg-[#EDEFEF]">
            <ResolvedMediaElement
              item={activeItem}
              mediaId={`${post.postId}_${safeIndex}`}
              onImageClick={
                activeItem.type === 'video'
                  ? undefined
                  : () => void openPhotoLightbox(safeIndex)
              }
              className={
                activeItem.type === 'video'
                  ? 'w-full h-full object-contain bg-black'
                  : 'w-full h-full object-contain bg-[#EDEFEF] cursor-zoom-in'
              }
            />
          </div>

          {activeItem.type !== 'video' && (
            <button
              type="button"
              onClick={() => void openPhotoLightbox(safeIndex)}
              className="absolute top-3 left-3 w-8 h-8 rounded-full bg-black/55 hover:bg-black/75 text-white flex items-center justify-center cursor-pointer transition-colors"
              title="Открыть полностью"
              aria-label="Открыть фото полностью"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          )}

          {/* Счётчик слайда */}
          <div className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-black/65 backdrop-blur-xs text-[11px] font-medium text-white">
            {safeIndex + 1} / {items.length}
          </div>

          {/* Кнопка ВЛЕВО */}
          <button
            type="button"
            onClick={handlePrev}
            className="absolute left-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 hover:bg-white text-[#19191A] flex items-center justify-center shadow-md border border-[#E1E3E6] cursor-pointer transition-all"
            title="Листать влево"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>

          {/* Кнопка ВПРАВО */}
          <button
            type="button"
            onClick={handleNext}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 hover:bg-white text-[#19191A] flex items-center justify-center shadow-md border border-[#E1E3E6] cursor-pointer transition-all"
            title="Листать вправо"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          {/* Индикаторы-точки внизу */}
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-black/55 backdrop-blur-xs">
            {items.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setCurrentIndex(idx)}
                className={`h-2 rounded-full transition-all cursor-pointer ${
                  idx === safeIndex ? 'w-5 bg-[#0077FF]' : 'w-2 bg-white/55 hover:bg-white'
                }`}
                title={`Перейти к ${idx + 1}`}
              />
            ))}
          </div>
        </div>
      ) : (
        /* РЕЖИМ 2: СЕТКА (максимально 9 штук) */
        <div
          className={`grid gap-1.5 rounded-xl overflow-hidden ${
            items.length === 2 || items.length === 4 ? 'grid-cols-2' : 'grid-cols-3'
          }`}
        >
          {items.slice(0, 9).map((item, idx) => (
            <div
              key={idx}
              onClick={() => {
                if (item.type === 'video') {
                  setCurrentIndex(idx);
                  setViewMode('carousel');
                } else {
                  void openPhotoLightbox(idx);
                }
              }}
              className="relative aspect-square bg-[#F5F6F8] border border-[#E1E3E6] rounded-lg overflow-hidden cursor-pointer group"
              title={
                item.type === 'video'
                  ? 'Нажмите, чтобы открыть видео'
                  : 'Нажмите, чтобы открыть фото полностью'
              }
            >
              <ResolvedMediaElement
                item={item}
                isGridThumb
                className="w-full h-full object-cover group-hover:scale-105 transition-transform"
              />
              <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/60 text-[10px] font-medium text-white">
                {idx + 1}
              </span>
            </div>
          ))}
        </div>
      )}

      {lightboxItems && (
        <MediaLightbox
          items={lightboxItems}
          currentIndex={lightboxIndex}
          onChangeIndex={setLightboxIndex}
          onClose={() => setLightboxItems(null)}
        />
      )}
    </div>
  );
};
